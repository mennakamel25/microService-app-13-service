# inventory-service

Stock level per SKU. **Rust (edition 2021, rustc ≥ 1.88), axum 0.8, tokio, Redis**.

## Build & run

```bash
cargo build --release                       # binary: target/release/inventory-service
REDIS_URL=redis://localhost:6379 ./target/release/inventory-service
```

The release build takes a few minutes the first time (LTO enabled). The binary links dynamically against glibc,
so run it on a glibc-based image (e.g. `debian:*-slim`, `gcr.io/distroless/cc`) whose glibc is **the same or newer**
than the one it was built with – a binary built on Debian 13 (`rust:1-slim`) will not start on Debian 12
(`GLIBC_2.xx not found`). For Alpine/`scratch` you would need the `x86_64-unknown-linux-musl` target.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8082` | |
| `REDIS_URL` | `redis://localhost:6379` | Standard Redis URL, e.g. `redis://:password@host:6379/0`. |
| `SEED_DATA` | `true` | On start, sets stock for any SKU that does not exist yet (`SETNX`, never overwrites). |
| `SEED_SKUS` | `NM-1001`…`NM-1012` | Comma separated. Must match the catalogue SKUs. |
| `SEED_STOCK` | `25` | Initial stock per seeded SKU. |
| `RESERVATION_TTL_SECONDS` | `604800` (7 days) | How long a reservation record is kept. |

It waits (retrying every 3 s) until Redis is reachable before it starts listening.

## Data model (Redis)

- `stock:<SKU>` → integer available quantity
- `reservation:<orderId>` → hash `stock:<SKU> → qty`, used to give stock back

Reserve/release are Lua scripts, so they are atomic. **Redis data is the source of truth for stock – it must be persistent (AOF/RDB) and backed up.** It uses multi-key scripts, so it does not work with Redis Cluster as-is (single primary or Sentinel is fine).

## API

| Method | Path | Who calls it | Notes |
|---|---|---|---|
| GET | `/inventory/{sku}` | storefront (via gateway) | `{sku, available}` |
| GET | `/inventory?skus=A,B` | anyone | bulk lookup |
| PUT | `/inventory/{sku}` | ops/admin only | `{available}` sets stock (restock) |
| POST | `/inventory/reserve` | order-service | `{orderId, items:[{sku, quantity}]}` → `200` or `409` insufficient stock. Idempotent per orderId. |
| POST | `/inventory/release` | order-service | `{orderId}` → gives the reserved stock back. Idempotent. |

## Operations

`GET /healthz`, `GET /readyz` (Redis PING). No metrics endpoint yet. JSON access log to stdout. Handles SIGTERM.
