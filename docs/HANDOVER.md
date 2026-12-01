# NileMart – Backend Handover to DevOps

| | |
|---|---|
| **From** | NileMart backend team |
| **To** | DevOps / Platform engineering |
| **Release** | `1.0.0` (first release – everything is `1.0.0`) |
| **Date** | 2026-11-21 |
| **Status** | Code complete, tested on developer laptops. **No containers, CI/CD or deployment exist yet – that is what we need from you.** |

---

## 1. TL;DR

NileMart is an online shop for Egyptian products. It is split into **13 deployable components written in 11 languages**
(each squad picked its own stack 🙃), backed by **PostgreSQL, MySQL, MongoDB, Redis and RabbitMQ**.

- Customers use the **storefront** (web). Every API call goes through the **api-gateway**.
- Checkout is orchestrated synchronously by **order-service**; everything after payment (shipping, notifications) happens
  asynchronously through **RabbitMQ**.
- Every service is configured **only through environment variables** (12-factor), logs to **stdout/stderr**, and has
  health endpoints. None of them write to local disk.
- `scripts/smoke-test.sh` verifies a whole environment end to end in ~20 seconds.

Each service folder has its own `README.md` with exact build commands, env vars and API. This document is the big picture.

---

## 2. What the shop does (business flow)

1. Customer browses products (catalogue, stock, reviews, recommendations) – no login needed.
2. Customer registers / logs in → gets a JWT.
3. Adds products to the cart.
4. Checks out: the order is priced from the catalogue, stock is reserved, the card is charged, the order is saved as `PAID`.
5. `order.paid` event → **shipping-service** creates a shipment → `shipment.created` event → **order-service** marks the order `SHIPPED`.
6. **notification-service** sends an e-mail (currently only logged) and stores an in-app notification for each event.
7. Customer can cancel a `PAID` order (refund + stock released). Reviews can be written for any product.
8. Every morning **report-job** sends yesterday's sales summary to a chat webhook.

---

## 3. Architecture

```mermaid
flowchart LR
    U((Customer<br/>browser)) --> SF[storefront<br/>Node.js]
    SF -- /api/* --> GW[api-gateway<br/>Go]

    GW --> AUTH[auth-service<br/>Python FastAPI]
    GW --> CAT[catalog-service<br/>Java Spring Boot]
    GW --> INV[inventory-service<br/>Rust]
    GW --> CART[cart-service<br/>C# .NET]
    GW --> ORD[order-service<br/>TypeScript]
    GW --> SHIP[shipping-service<br/>Ruby]
    GW --> REV[review-service<br/>PHP]
    GW --> RECO[recommendation-service<br/>Python Flask]
    GW --> NOTIF[notification-service<br/>Elixir]

    ORD --> CART
    ORD --> CAT
    ORD --> INV
    ORD --> PAY[payment-service<br/>Kotlin]
    ORD --> SHIP
    REV --> CAT
    RECO --> CAT
    JOB[report-job<br/>Go - daily batch] --> ORD

    AUTH --- PG1[(PostgreSQL<br/>db: auth)]
    CAT --- PG2[(PostgreSQL<br/>db: catalog)]
    ORD --- PG3[(PostgreSQL<br/>db: orders)]
    REV --- MY[(MySQL<br/>db: reviews)]
    SHIP --- MG[(MongoDB<br/>db: shipping)]
    INV --- RD[(Redis)]
    CART --- RD
    NOTIF --- RD

    ORD <-. events .-> MQ{{RabbitMQ<br/>exchange nilemart.events}}
    SHIP <-. events .-> MQ
    NOTIF <-. events .-> MQ
```

Solid lines = synchronous HTTP/JSON. Dotted = RabbitMQ. There is **no service-to-service authentication**:
internal services trust the `X-User-Id` header set by the gateway, so they must not be reachable from outside the
cluster/network except through the gateway (see §13).

---

## 4. Service inventory

| # | Service | Language / runtime | Framework | Port | Data store | Public via gateway? |
|---|---|---|---|---|---|---|
| 1 | [storefront](../services/storefront) | JavaScript, Node.js 22 | Express 5 | 3000 | – | it *is* the website |
| 2 | [api-gateway](../services/api-gateway) | Go 1.23+ | stdlib `net/http` | 8080 | – | it *is* the API |
| 3 | [auth-service](../services/auth-service) | Python 3.12 | FastAPI + Uvicorn | 8000 | PostgreSQL `auth` | yes `/api/auth` |
| 4 | [catalog-service](../services/catalog-service) | Java 21 | Spring Boot 3.5 (Maven) | 8081 | PostgreSQL `catalog` | yes, read-only |
| 5 | [inventory-service](../services/inventory-service) | Rust ≥ 1.88 | axum 0.8 | 8082 | Redis | yes, read-only |
| 6 | [cart-service](../services/cart-service) | C#, .NET 10 | ASP.NET Core minimal API | 8083 | Redis | yes |
| 7 | [order-service](../services/order-service) | TypeScript, Node.js 22 | Express 5 | 8084 | PostgreSQL `orders` + RabbitMQ | yes |
| 8 | [payment-service](../services/payment-service) | Kotlin 2.1, Java 21 | Ktor 3 (Gradle) | 8085 | – (stateless) | **no – internal** |
| 9 | [shipping-service](../services/shipping-service) | Ruby 3.3 | Sinatra 4 + Puma | 8086 | MongoDB `shipping` + RabbitMQ | yes |
| 10 | [notification-service](../services/notification-service) | Elixir 1.18 / OTP 27 | Plug + Cowboy | 8087 | Redis + RabbitMQ | yes |
| 11 | [review-service](../services/review-service) | PHP 8.3 | none (plain PHP + PDO) | 8088* | MySQL `reviews` | yes |
| 12 | [recommendation-service](../services/recommendation-service) | Python 3.12 | Flask 3 + Gunicorn | 8089 | – (calls catalog) | yes, read-only |
| 13 | [report-job](../services/report-job) | Go 1.23+ | stdlib | – | – | no – batch job |

\* review-service is served by Apache/nginx+php-fpm; whatever port the web server listens on. The gateway default expects 8088.

All service URLs in env-var defaults use the hostnames above (`http://catalog-service:8081`, …), so if the
service/DNS names match these, **almost nothing needs to be configured**.

---

## 5. Backing services needed

| Component | Version tested | Used by | Notes |
|---|---|---|---|
| PostgreSQL | 16 | auth, catalog, order | **Three separate databases** (`auth`, `catalog`, `orders`), ideally three separate users. One server is fine for dev; services never read each other's DB. Each service creates its own tables on startup. |
| MySQL | 8.4 | review | Database `reviews`. Schema auto-applied (see review-service README). |
| MongoDB | 7 | shipping | Database `shipping`, collection + indexes created automatically. Standalone is fine for dev. |
| Redis | 7 | inventory, cart, notification | Can be one instance (different key prefixes). ⚠ **inventory stock lives only in Redis – enable persistence (AOF) and back it up.** Carts/notifications are disposable. No Redis Cluster (multi-key Lua). |
| RabbitMQ | 3.13 | order, shipping, notification | One vhost. Exchange/queues are declared by the services. Management UI is handy for debugging. |

---

## 6. Who talks to whom (needed for NetworkPolicies / security groups)

| From | To | Protocol | Why |
|---|---|---|---|
| Internet / Ingress | storefront :3000 | HTTP | website + `/api` proxy |
| Internet / Ingress (optional) | api-gateway :8080 | HTTP | if you route `/api` directly to the gateway |
| storefront | api-gateway | HTTP | `/api/*` proxy |
| api-gateway | auth, catalog, inventory, cart, order, shipping, review, recommendation, notification | HTTP | routing |
| order-service | cart, catalog, inventory, payment, shipping | HTTP | checkout |
| order-service | PostgreSQL, RabbitMQ | TCP 5432, 5672 | |
| review-service | catalog-service | HTTP | product exists? |
| recommendation-service | catalog-service | HTTP | product list |
| report-job | order-service | HTTP | `/internal/stats` |
| auth / catalog | PostgreSQL | 5432 | |
| review | MySQL | 3306 | |
| shipping | MongoDB, RabbitMQ | 27017, 5672 | |
| inventory, cart | Redis | 6379 | |
| notification | Redis, RabbitMQ | 6379, 5672 | |

**Nothing else should be allowed.** In particular payment-service accepts calls only from order-service, and
inventory `reserve/release` + order `/internal/*` must never be reachable from outside.

---

## 7. Configuration & secrets

Every variable is documented in each service's README. The cross-cutting ones:

| Value | Where | Secret? |
|---|---|---|
| `JWT_SECRET` | api-gateway **and** auth-service – **must be identical** | yes |
| PostgreSQL credentials | auth (`DATABASE_URL`), order (`DATABASE_URL`), catalog (`DB_URL` + `DB_USERNAME` + `DB_PASSWORD`) | yes |
| MySQL credentials | review (`DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`) | yes |
| MongoDB URL | shipping (`MONGODB_URL`) | yes if it has credentials |
| Redis | inventory + notification (`REDIS_URL`, `redis://` format), cart (`REDIS_CONNECTION`, **StackExchange format** `host:6379,password=…`) | yes if password |
| RabbitMQ URL | order, shipping, notification (`RABBITMQ_URL`, `amqp://user:pass@host:5672/vhost`) | yes |
| `REPORT_WEBHOOK_URL` | report-job | yes |

⚠ The connection-string formats differ per language (JDBC URL for Java, StackExchange format for .NET, URLs elsewhere).
Please don't "normalise" them – the code expects exactly what's documented.

Non-secret tuning knobs worth exposing per environment: `TAX_RATE`, `FREE_SHIPPING_THRESHOLD`,
`PROCESSING_DELAY_MS` / `FAILURE_RATE` (payment – great for testing timeouts and retries), `SEED_DATA`, `TRACKING_SPEED`, `APP_ENV`.

---

## 8. Build matrix

| Service | Build toolchain | Build / test commands | Artifact | Runtime needs |
|---|---|---|---|---|
| storefront | Node 22 + npm | `npm ci --omit=dev` | source + `node_modules` | Node 22 |
| api-gateway | Go 1.23+ | `go test ./... && CGO_ENABLED=0 go build` | static binary | nothing (scratch OK) |
| auth-service | Python 3.12 + pip | `pip install -r requirements-dev.txt && pytest` | source | Python 3.12 + `requirements.txt` |
| catalog-service | JDK 21 + Maven 3.9 | `mvn -B package` (runs tests) | `target/catalog-service.jar` | JRE 21 |
| inventory-service | Rust ≥ 1.88 + cargo | `cargo build --release` | `target/release/inventory-service` (glibc) | glibc |
| cart-service | .NET 10 SDK | `dotnet publish -c Release -o out` | `out/` | ASP.NET Core 10 runtime |
| order-service | Node 22 + npm | `npm ci && npm test && npm run build` | `dist/` + prod `node_modules` | Node 22 |
| payment-service | JDK 21 (Gradle wrapper) | `./gradlew test buildFatJar` | `build/libs/payment-service.jar` | JRE 21 |
| shipping-service | Ruby 3.3 + bundler + gcc/make | `bundle install && bundle exec rake test` | source + gems | Ruby 3.3 |
| notification-service | Elixir 1.18 / OTP 27 | `mix deps.get && mix test && MIX_ENV=prod mix release` | `_build/prod/rel/notification` | same OS/libc/OpenSSL as build |
| review-service | – (no build) | `php -l` for linting | source | PHP 8.3 + `pdo_mysql` + web server |
| recommendation-service | Python 3.12 + pip | `pip install -r requirements-dev.txt && pytest` | source | Python 3.12 |
| report-job | Go 1.23+ | `go test ./... && CGO_ENABLED=0 go build` | static binary | nothing |

Lock files are committed (`package-lock.json`, `Cargo.lock`, `Gemfile.lock`, `mix.lock`, pinned `requirements.txt`, Gradle wrapper) – please build from them so builds are reproducible.

---

## 9. Startup order & failure behaviour

There is no hard startup order – but this is how each service behaves when a dependency is missing:

| Service | Dependency missing at boot | Dependency lost at runtime |
|---|---|---|
| auth-service, order-service | retries DB every 3 s × 10, then **exits 1** (expect restarts) | requests fail with 500, `/readyz` → 503 |
| catalog-service | Spring fails to start → **exits** | Hikari reconnects, readiness → DOWN |
| inventory-service | waits for Redis forever (not listening yet) | 503 on requests, `/readyz` → 503 |
| cart-service, notification-service | starts anyway, reconnects in background | `/readyz` → 503 |
| order/shipping/notification → RabbitMQ | start anyway, reconnect every 3 s | reconnect automatically |
| review-service | connects per request | 500 on requests, `/readyz` → 503 |
| recommendation-service | – | degrades: empty recommendations |
| api-gateway, storefront | no dependency checks | 502/504 for the affected route |

So: bring up the data stores first if you can, but everything converges on its own after restarts.

---

## 10. Health checks

| Service | Liveness | Readiness | Startup time (laptop) |
|---|---|---|---|
| storefront | `/healthz` | `/readyz` | < 1 s |
| api-gateway | `/healthz` | `/readyz` | < 1 s |
| auth-service | `/healthz` | `/readyz` (DB) | 2–3 s |
| catalog-service | `/actuator/health/liveness` | `/actuator/health/readiness` (DB) | **10–20 s** (JVM) |
| inventory-service | `/healthz` | `/readyz` (Redis) | < 1 s (after Redis is up) |
| cart-service | `/healthz` | `/readyz` (Redis) | 1–2 s |
| order-service | `/healthz` | `/readyz` (DB) | 1–2 s |
| payment-service | `/healthz` | `/readyz` | 2–4 s (JVM) |
| shipping-service | `/healthz` | `/readyz` (MongoDB) | 1–2 s |
| notification-service | `/healthz` | `/readyz` (Redis) | 1–2 s |
| review-service | `/healthz` | `/readyz` (MySQL) | < 1 s |
| recommendation-service | `/healthz` | `/readyz` | < 1 s |
| report-job | – (batch, exit code) | – | – |

Please **don't** point liveness at the readiness endpoints – a DB blip should take a pod out of rotation, not restart it.

---

## 11. Observability

**Logs** – all services log to stdout (review-service access log goes to stderr). Mostly one JSON object per line with
`level`, `method`, `path`, `status`, `duration_ms`, `request_id`. Exceptions: notification-service logs plain text, catalog/payment
use a JSON-like logback pattern (messages with quotes can break the JSON).

**Tracing (poor man's)** – the gateway creates `X-Request-Id`; order-service, review-service and recommendation-service forward it
on downstream calls, and most services log it. Grep one id across services to follow a request. No OpenTelemetry yet.

**Metrics** – Prometheus text format:

| Service | Endpoint | Interesting series |
|---|---|---|
| api-gateway | `/metrics` | `gateway_requests_total{route,method,status}`, `gateway_request_duration_seconds` |
| auth-service | `/metrics` | `auth_logins_total{result}`, `auth_registrations_total`, `auth_http_request_duration_seconds` |
| catalog-service | `/actuator/prometheus` | JVM, Hikari, `http_server_requests_seconds` |
| order-service | `/metrics` | `orders_created_total`, `orders_failed_total{reason}`, `order_rabbitmq_connected` |
| payment-service | `/metrics` | `payments_approved_total`, `payments_declined_total`, `payments_refunded_total` |
| others | – | not instrumented yet |

RabbitMQ queue depth (from RabbitMQ itself) is the best signal that a consumer is stuck.

---

## 12. Test data

- **Products**: 12 demo products (SKUs `NM-1001` … `NM-1012`, 4 categories, prices in EGP) are seeded by catalog-service; inventory-service
  seeds 25 units of each SKU. Turn off with `SEED_DATA=false` (both services).
- **Cards**: `4242424242424242` approved, `4000000000000002` declined, `4000000000009995` insufficient funds.
- **Users**: none – register through the UI or the API.
- Prices: VAT 14 % on goods; standard shipping 50 EGP + 10/extra item (free above 2000 EGP), express 120 EGP + 20/extra item.

---

## 13. Verifying an environment

```bash
BASE_URL=https://<your-environment> ./scripts/smoke-test.sh
```

Needs `bash`, `curl`, `jq`. It checks catalogue, auth, cart, a **declined** checkout (stock must be rolled back),
a successful checkout, the RabbitMQ chain (`PAID → SHIPPED`, 2 notifications), reviews, and that the gateway blocks
internal endpoints. Exit code ≠ 0 on the first failure – suitable as a post-deploy CI step.

Manual check: open the storefront, register, buy something with the test card, watch the order turn **SHIPPED** on
the *Orders* page and two messages appear in *Inbox*.

---

## 14. Known issues / tech debt (please read)

1. **No service-to-service auth.** Internal services trust `X-User-Id`. Anyone who can reach a service directly can impersonate a user → network isolation is mandatory (see §6). mTLS/service mesh would be welcome.
2. **No outbox pattern** – if RabbitMQ is down while an order is placed, the `order.paid` event is lost (logged as `event NOT published`).
3. **No dead-letter queues** – malformed events are dropped.
4. **notification-service** stores notifications in Redis but **does not send real e-mails yet**; it is not idempotent on redelivery.
5. **Schema migrations run on startup** inside each service (auth, order, catalog via Hibernate `ddl-auto: update`, review via `AUTO_MIGRATE`). With many replicas starting at once they race (they're idempotent, but it's not pretty). We'd like to move to a dedicated migration step eventually.
6. **shipping-service** runs its RabbitMQ consumer in the web process – Puma must stay single-process; scale with replicas, not Puma workers.
7. **recommendation-service** caches per Gunicorn worker, so cache hit rate drops as workers grow.
8. Prices are `numeric` in PostgreSQL but `double` in payment-service – fine for a demo, not for real money.
9. Metrics are missing on 7 services; log formats are not 100 % consistent.
10. payment-service is a fake. Never put real card numbers into any environment.

---

## 15. What we need from DevOps

Roughly in the order we'd like it. Each item has the acceptance criteria we'll check.

### 15.1 Containerise every service
- One image per component (13), built from the repo with multi-stage builds where there is a compile step.
- Images run as **non-root**, contain no build toolchains or test deps, and are as small as reasonable.
- No secrets baked into images; everything configured via env.
- ✅ *Done when:* every image builds in CI from a clean checkout and starts with only env vars.

### 15.2 Local environment for developers
- One command to start the whole stack (13 components + 5 data stores) on a laptop.
- ✅ *Done when:* `scripts/smoke-test.sh` passes against it and the storefront works in a browser.

### 15.3 Kubernetes + Helm
- Helm chart(s) for the platform. Your call: one generic chart reused by all services, one chart per service, an umbrella chart, or a mix – please write down why.
- Deployments for the services, a **CronJob** for report-job (06:00 Africa/Cairo), Services, Ingress (`/` → storefront; optionally `/api` → gateway), ConfigMaps/Secrets, probes from §10, resource requests/limits, PodDisruptionBudgets for anything with >1 replica.
- Data stores: operators or community charts for dev/staging; tell us what you recommend for prod (managed vs in-cluster).
- NetworkPolicies implementing §6.
- Separate values for `dev`, `staging`, `prod`.
- ✅ *Done when:* `helm install` on a fresh cluster gives a working shop and the smoke test passes.

### 15.4 CI
- Per-service pipelines that only run when that service's folder changes (it's a monorepo).
- Lint/test (commands in §8) → build image → scan image → push to registry.
- ✅ *Done when:* a PR touching only `services/cart-service` builds/tests only cart-service.

### 15.5 Releases & versioning
- A versioning scheme for images and charts (we suggest SemVer per service + git SHA tags) and a way to know *which version of every service* is in each environment.
- Promotion dev → staging → prod without rebuilding images.
- Rollback procedure (and a rehearsal of it).
- ✅ *Done when:* we can release a new cart-service version to staging without touching the other 12, and roll it back.

### 15.6 Operations
- Centralised logs, Prometheus scraping for the services that expose metrics, dashboards + alerts for: 5xx rate at the gateway, checkout failures (`orders_failed_total`), RabbitMQ queue depth, Redis memory, DB connections.
- HPA for at least api-gateway, catalog-service and order-service (use `PROCESSING_DELAY_MS` on payment-service to generate load scenarios).
- Backups for PostgreSQL, MySQL, MongoDB and the inventory Redis + a tested restore.
- ✅ *Done when:* we get alerted when payment-service is set to `FAILURE_RATE=0.5`.

---

## 16. Contacts & FAQ

| Area | Owner squad |
|---|---|
| storefront, order-service | Checkout squad (JS/TS) |
| api-gateway, report-job | Platform squad (Go) |
| auth-service, recommendation-service | Identity & Discovery squad (Python) |
| catalog-service, payment-service | Catalogue & Payments squad (JVM) |
| inventory-service | Warehouse squad (Rust) |
| cart-service | Cart squad (.NET) |
| shipping-service | Logistics squad (Ruby) |
| notification-service | Messaging squad (Elixir) |
| review-service | Community squad (PHP) |

**Can services share one PostgreSQL server?** Yes, but keep one database + user per service.
**Can we rename services/hostnames?** Yes – just set the `*_SERVICE_URL` variables accordingly.
**Do services need persistent volumes?** No. Only the data stores do.
**Can every service run multiple replicas?** Yes, all are stateless. See §14 for the caveats (migrations on startup, notification duplicates).
