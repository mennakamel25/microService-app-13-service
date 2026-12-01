# shipping-service

Shipping quotes and shipment tracking. **Ruby 3.3, Sinatra 4, Puma 6, MongoDB (mongo gem), RabbitMQ (bunny)**.

## Run locally

```bash
bundle install
bundle exec rake test                          # unit tests, no DB needed
export MONGODB_URL=mongodb://localhost:27017/shipping RABBITMQ_URL=amqp://guest:guest@localhost:5672
bundle exec puma -C config/puma.rb
```

`bundle install` compiles native extensions (`bson`, `nio4r`, `puma`) → the build stage needs `build-essential` (gcc/make). The runtime stage does not.
For production installs use `bundle config set without test` (or `BUNDLE_WITHOUT=test`).

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8086` | Read by `config/puma.rb`. |
| `MONGODB_URL` | `mongodb://localhost:27017/shipping` | Database name is taken from the URL path. Secret if it has credentials. |
| `RABBITMQ_URL` | `amqp://guest:guest@localhost:5672` | |
| `ENABLE_CONSUMER` | `true` | Set `false` to run an HTTP-only instance (no event consumer). |
| `FREE_SHIPPING_THRESHOLD` | `2000` | Standard shipping is free above this subtotal (EGP). |
| `TRACKING_SPEED` | `1` | Speeds up the simulated delivery stages (e.g. `10`). |
| `PUMA_THREADS` | `5` | |
| `RACK_ENV` | `production` | |

## What it does

- **HTTP**: price quotes and shipment lookup.
- **Background consumer** (thread inside the same process): consumes `order.paid` from queue
  `shipping-service.order-paid`, stores a shipment in MongoDB (idempotent per order) and publishes `shipment.created`.
  ⚠ Puma must stay in single mode (no `workers`), otherwise each worker starts its own consumer.
- Shipment status is simulated from its age: `LABEL_CREATED` → `PICKED_UP` (1 min) → `IN_TRANSIT` (3 min) → `DELIVERED` (10 min).

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/shipping/quote?method=standard\|express&items=N&subtotal=X` | public |
| GET | `/shipping/shipments` | user's shipments (`X-User-Id`) |
| GET | `/shipping/shipments/{orderId}` | `404` if not the user's |

## Operations

`GET /healthz`, `GET /readyz` (MongoDB ping; also reports consumer status). No metrics endpoint yet. JSON logs to stdout.
