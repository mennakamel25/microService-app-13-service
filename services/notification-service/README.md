# notification-service

Turns domain events into customer notifications. **Elixir 1.18 / Erlang OTP 27, Plug + Cowboy, AMQP, Redix (Redis)**.

## Build & run

```bash
mix deps.get
mix test
mix run --no-halt                         # dev

# production: build an OTP release
MIX_ENV=prod mix deps.get --only prod
MIX_ENV=prod mix release                  # -> _build/prod/rel/notification
_build/prod/rel/notification/bin/notification start
```

A release bundles the Erlang runtime (ERTS), so the runtime image does not need Elixir installed – but it **must use the
same OS/libc family and OpenSSL version as the build image** (e.g. build on `elixir:1.18-otp-27-slim`, run on the matching `debian` slim).
Configuration is read at boot from env vars (`config/runtime.exs`), so the same release works in every environment.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8087` | |
| `RABBITMQ_URL` | `amqp://guest:guest@localhost:5672` | Reconnects every 3 s if unavailable. |
| `REDIS_URL` | `redis://localhost:6379` | |
| `MAX_NOTIFICATIONS_PER_USER` | `50` | |
| `RELEASE_COOKIE` | random | Only matters if you cluster Erlang nodes (we don't). |

## What it does

Consumes queue `notification-service.events` bound to `order.*` and `shipment.*` on exchange `nilemart.events`.
For each event it logs an "EMAIL to=… subject=…" line (**real SMTP is not implemented yet**) and stores an in-app
notification in Redis list `notifications:<userId>` (latest 50).

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/notifications` | needs `X-User-Id` → `{items:[{id,type,subject,body,channel,to,createdAt}]}` |

## Operations

`GET /healthz`, `GET /readyz` (Redis PING; reports RabbitMQ status). No metrics endpoint. Logs are **plain text**, not JSON.
