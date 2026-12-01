# catalog-service

Products and categories. **Java 21, Spring Boot 3.5, Spring Data JPA, PostgreSQL, Maven**.

## Build & run

```bash
mvn -B package                 # runs tests (H2 in-memory, no DB needed) and builds target/catalog-service.jar
java -jar target/catalog-service.jar
```

Needs JDK 21 to build, JRE 21 to run. The jar is a self-contained Spring Boot fat jar (~55 MB).
Startup takes ~10–20 s (JVM + Hibernate), so give the readiness probe enough initial delay.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8081` | |
| `DB_URL` | `jdbc:postgresql://localhost:5432/catalog` | **JDBC** URL format (not `postgresql://`). |
| `DB_USERNAME` | `catalog` | |
| `DB_PASSWORD` | `catalog` | Secret. |
| `DB_POOL_SIZE` | `10` | Hikari pool size per instance. |
| `SEED_DATA` | `true` | Inserts 12 demo products on first start if the table is empty. |
| `JAVA_TOOL_OPTIONS` | – | Standard JVM env var, e.g. `-XX:MaxRAMPercentage=75`. |

Any Spring property can also be overridden via env (`SPRING_…`, `MANAGEMENT_…`).

## Database

Hibernate creates/updates the `products` table automatically (`ddl-auto: update`). The DB user needs `CREATE` on the schema.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/products?category=&q=&page=0&size=20` | `{items, page, size, total}` |
| GET | `/products/{id}` | 404 if unknown |
| GET | `/products/sku/{sku}` | |
| GET | `/categories` | `[{name, count}]` |

Product JSON: `{id, sku, name, description, category, price, currency, image, active}`.

## Operations (⚠ different paths from the other services)

| Purpose | Path |
|---|---|
| Liveness | `/actuator/health/liveness` |
| Readiness (includes DB check) | `/actuator/health/readiness` |
| Overall health | `/actuator/health` |
| Prometheus metrics | `/actuator/prometheus` |

Logs: one JSON-ish line per log event to stdout. Graceful shutdown is enabled (20 s).
