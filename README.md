# NileMart 🌊

An e-commerce platform made of **13 microservices in 11 languages**, backed by PostgreSQL, MySQL, MongoDB, Redis and RabbitMQ.

| Service | Language | Port |
|---|---|---|
| [storefront](services/storefront) | JavaScript (Node.js) | 3000 |
| [api-gateway](services/api-gateway) | Go | 8080 |
| [auth-service](services/auth-service) | Python (FastAPI) | 8000 |
| [catalog-service](services/catalog-service) | Java (Spring Boot) | 8081 |
| [inventory-service](services/inventory-service) | Rust (axum) | 8082 |
| [cart-service](services/cart-service) | C# (.NET) | 8083 |
| [order-service](services/order-service) | TypeScript (Node.js) | 8084 |
| [payment-service](services/payment-service) | Kotlin (Ktor) | 8085 |
| [shipping-service](services/shipping-service) | Ruby (Sinatra) | 8086 |
| [notification-service](services/notification-service) | Elixir | 8087 |
| [review-service](services/review-service) | PHP | 8088 |
| [recommendation-service](services/recommendation-service) | Python (Flask) | 8089 |
| [report-job](services/report-job) | Go (batch job) | – |

## Start here

- **[docs/HANDOVER.md](docs/HANDOVER.md)** – architecture, build matrix, configuration, health checks, known issues and what we need from DevOps.
- [docs/EVENTS.md](docs/EVENTS.md) – RabbitMQ event contracts.
- `services/<name>/README.md` – how to build, run and configure each service.
- [scripts/smoke-test.sh](scripts/smoke-test.sh) – end-to-end test for any running environment.

```text
nilemart/
├── docs/            handover + event contracts
├── scripts/         smoke-test.sh
└── services/        one folder per deployable component
```

There are intentionally **no Dockerfiles, compose files, Helm charts or pipelines** in this repository yet.
