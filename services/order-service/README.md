# order-service

Checkout orchestration and order history. **TypeScript on Node.js 22, Express 5, PostgreSQL (pg), RabbitMQ (amqplib)**.

## Build & run

```bash
npm ci
npm test                 # compiles and runs unit tests
npm run build            # TypeScript -> dist/
DATABASE_URL=postgresql://orders:orders@localhost:5432/orders npm start
```

Runtime only needs `dist/`, `node_modules` (production deps: `npm ci --omit=dev`) and `package.json`.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8084` | |
| `DATABASE_URL` | — (**required**) | `postgresql://user:pass@host:5432/orders`. Secret. |
| `RABBITMQ_URL` | `amqp://guest:guest@localhost:5672` | Secret (contains credentials). |
| `CART_SERVICE_URL` | `http://cart-service:8083` | |
| `CATALOG_SERVICE_URL` | `http://catalog-service:8081` | |
| `INVENTORY_SERVICE_URL` | `http://inventory-service:8082` | |
| `PAYMENT_SERVICE_URL` | `http://payment-service:8085` | |
| `SHIPPING_SERVICE_URL` | `http://shipping-service:8086` | |
| `HTTP_TIMEOUT_MS` | `5000` | Per downstream call. |
| `TAX_RATE` | `0.14` | Egyptian VAT. |
| `CURRENCY` | `EGP` | |
| `DB_POOL_SIZE` | `10` | |
| `DB_CONNECT_RETRIES` | `10` | Every 3 s on boot, then exits 1. |

## Checkout flow (`POST /orders`)

1. `GET cart-service /cart`
2. `GET catalog-service /products/{id}` for each line (prices always come from the catalogue)
3. `GET shipping-service /shipping/quote`
4. `POST inventory-service /inventory/reserve` → `409` if out of stock
5. `POST payment-service /payments/charge` → on failure, `POST /inventory/release` and return `402`
6. `INSERT` into PostgreSQL with status `PAID`
7. `DELETE cart-service /cart`, publish `order.paid` to RabbitMQ

It also **consumes** `shipment.created` and moves the order to `SHIPPED` with the tracking number.

## API (all need `X-User-Id`; `X-User-Email` is used for notifications)

| Method | Path | Notes |
|---|---|---|
| POST | `/orders` | `{shippingAddress:{fullName,line1,city,country,phone}, shippingMethod:"standard"\|"express", payment:{cardNumber,expMonth,expYear,cvc}}` |
| GET | `/orders` | latest 50 orders of the user |
| GET | `/orders/{id}` | |
| POST | `/orders/{id}/cancel` | only while `PAID`: refunds, releases stock, publishes `order.cancelled` |
| GET | `/internal/stats?since=ISO-8601` | for report-job only; not exposed by the gateway |

## Messaging

Exchange `nilemart.events` (topic, durable). Publishes `order.paid`, `order.cancelled`.
Consumes queue `order-service.shipment-events` bound to `shipment.created`. See `docs/EVENTS.md`.

## Operations

`GET /healthz`, `GET /readyz` (checks PostgreSQL only; RabbitMQ status is reported but does not fail readiness),
`GET /metrics` (`orders_created_total`, `orders_failed_total{reason}`, `order_rabbitmq_connected`). JSON logs. Handles SIGTERM.
