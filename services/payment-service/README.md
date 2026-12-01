# payment-service

Fake card processor (no real money, no card storage). **Kotlin 2.1 on the JVM (Java 21), Ktor 3 (Netty), Gradle 8.14 (wrapper included)**.

Internal only – called by order-service, **never exposed through the gateway**.

## Build & run

```bash
./gradlew test                 # unit + HTTP tests
./gradlew buildFatJar          # -> build/libs/payment-service.jar
java -jar build/libs/payment-service.jar
```

Needs JDK 21 to build (Gradle toolchain is pinned to 21), JRE 21 to run.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8085` | |
| `PROCESSING_DELAY_MS` | `300` | Artificial latency per call – raise it to test timeouts / HPA. |
| `FAILURE_RATE` | `0.0` | 0.0–1.0 – random declines, handy for chaos testing. |
| `MAX_AMOUNT` | `250000` | Larger charges are declined. |
| `LOG_LEVEL` | `INFO` | |

## Test cards

| Number | Result |
|---|---|
| `4242424242424242` | approved |
| `4000000000000002` | declined (`card_declined`) |
| `4000000000009995` | declined (`insufficient_funds`) |
| anything failing the Luhn check | declined (`invalid_number`) |

## API

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/payments/charge` | `{orderId, amount, currency, card:{cardNumber, expMonth, expYear, cvc}}` | `200 {transactionId, status:"approved", last4,…}` or `402 {error, code}` |
| POST | `/payments/refund` | `{transactionId, amount}` | `200 {refundId, status:"refunded"}` |

## Operations

`GET /healthz`, `GET /readyz`, `GET /metrics` (`payments_approved_total`, `payments_declined_total`, `payments_refunded_total`). Stateless.
