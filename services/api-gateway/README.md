# api-gateway

Single public entry point for every backend API. Written in **Go 1.23+ (standard library only, no external modules)**.

What it does:

1. Accepts `/api/*` requests, strips the `/api` prefix and picks the upstream service by path prefix.
2. Validates the customer's JWT (`Authorization: Bearer …`, HS256, signed by auth-service with the shared `JWT_SECRET`).
3. Removes any `X-User-*` headers sent by the client and sets trusted ones from the token:
   `X-User-Id`, `X-User-Email`, `X-User-Role`.
4. Adds/propagates `X-Request-Id`, handles CORS, exposes Prometheus metrics.

## Route table

| Public path | Upstream | Access |
|---|---|---|
| `/api/auth/me` | auth-service | token required |
| `/api/auth/*` | auth-service | public |
| `/api/products*`, `/api/categories` | catalog-service | public, GET only |
| `/api/inventory/*` | inventory-service | public, GET only (reserve/release are internal) |
| `/api/cart*` | cart-service | token required |
| `/api/orders*` | order-service | token required |
| `/api/shipping/quote` | shipping-service | public, GET only |
| `/api/shipping/shipments*` | shipping-service | token required |
| `/api/reviews*` | review-service | GET public, writes need a token |
| `/api/recommendations` | recommendation-service | public, GET only |
| `/api/notifications` | notification-service | token required |

payment-service and order-service's `/internal/*` endpoints are deliberately **not** routed.

## Build & run

```bash
go test ./...
CGO_ENABLED=0 go build -o api-gateway .
JWT_SECRET=dev-secret ./api-gateway
```

The binary is fully static (no libc needed), so it runs on `scratch`/`distroless` base images.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8080` | |
| `JWT_SECRET` | — (**required**) | Must be identical to auth-service's `JWT_SECRET`. Secret. |
| `AUTH_SERVICE_URL` | `http://auth-service:8000` | |
| `CATALOG_SERVICE_URL` | `http://catalog-service:8081` | |
| `INVENTORY_SERVICE_URL` | `http://inventory-service:8082` | |
| `CART_SERVICE_URL` | `http://cart-service:8083` | |
| `ORDER_SERVICE_URL` | `http://order-service:8084` | |
| `SHIPPING_SERVICE_URL` | `http://shipping-service:8086` | |
| `NOTIFICATION_SERVICE_URL` | `http://notification-service:8087` | |
| `REVIEW_SERVICE_URL` | `http://review-service:8088` | |
| `RECOMMENDATION_SERVICE_URL` | `http://recommendation-service:8089` | |
| `UPSTREAM_TIMEOUT_MS` | `10000` | Time to wait for upstream response headers. Checkout can take a few seconds. |
| `CORS_ALLOWED_ORIGINS` | `*` | Comma separated. Only matters if the API is called from another origin. |

## Operations

- `GET /healthz` – liveness, `GET /readyz` – readiness (no dependency checks), `GET /metrics` – Prometheus.
- JSON logs to stdout, one line per request, including `request_id`.
- Handles `SIGTERM` gracefully (15 s drain).
- Errors: `502` upstream unreachable, `504` upstream timeout, `401` bad/missing token, `405` write on a read-only route.
