# cart-service

Shopping cart per customer. **C# / .NET 10 (ASP.NET Core minimal API), StackExchange.Redis**.

## Build & run

```bash
dotnet publish -c Release -o out
REDIS_CONNECTION=localhost:6379 dotnet out/CartService.dll
```

Build needs the .NET 10 **SDK**; running needs only the **ASP.NET Core 10 runtime** (`mcr.microsoft.com/dotnet/aspnet:10.0`).

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8083` | |
| `REDIS_CONNECTION` | `localhost:6379` | ⚠ StackExchange.Redis format: `host:port,password=xxx,ssl=false` – **not** a `redis://` URL like the other services. |
| `CART_TTL_HOURS` | `72` | Carts expire after this long without changes. |
| `MAX_QTY_PER_ITEM` | `10` | |

If Redis is down at boot the service still starts and reconnects in the background; `/readyz` reports 503 until Redis answers.

## Data model (Redis)

`cart:<userId>` → hash `productId → quantity` (with TTL). Can share the Redis instance with inventory-service (different key prefixes), but losing it only loses carts.

## API (all need `X-User-Id`, which the gateway sets)

| Method | Path | Body |
|---|---|---|
| GET | `/cart` | → `{userId, items:[{productId, quantity}], totalItems}` |
| POST | `/cart/items` | `{productId, quantity}` (adds to existing quantity) |
| PUT | `/cart/items/{productId}` | `{quantity}` (0 removes) |
| DELETE | `/cart/items/{productId}` | |
| DELETE | `/cart` | empties the cart (used by order-service after checkout) |

## Operations

`GET /healthz`, `GET /readyz` (Redis PING). No metrics endpoint yet. Logs are JSON (ASP.NET Core JSON console logger) to stdout.
