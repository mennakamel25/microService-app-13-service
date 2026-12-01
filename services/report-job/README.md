# report-job

Daily sales report. **Go 1.23+, standard library only**. A **run-to-completion batch job**, not a server –
it has no port and no health endpoints. Intended to run once a day (e.g. 06:00 Africa/Cairo).

It calls `order-service GET /internal/stats`, prints the report to stdout and, if configured, POSTs it to a webhook
(`{"text": "...", "stats": {...}}` – works with Slack/Teams/Discord-style incoming webhooks).

## Build & run

```bash
go test ./...
CGO_ENABLED=0 go build -o report-job .
ORDER_SERVICE_URL=http://localhost:8084 ./report-job
```

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `ORDER_SERVICE_URL` | `http://order-service:8084` | Needs network access to order-service (internal endpoint). |
| `REPORT_WINDOW_HOURS` | `24` | |
| `REPORT_WEBHOOK_URL` | – | Optional. Secret. |
| `HTTP_TIMEOUT_SECONDS` | `10` | |

## Exit codes

| Code | Meaning |
|---|---|
| 0 | success |
| 1 | bad configuration |
| 2 | order-service unreachable / error |
| 3 | webhook failed |

Running it twice is harmless (read-only, idempotent apart from the webhook message).
