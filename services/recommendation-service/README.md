# recommendation-service

"You may also like" suggestions. **Python 3.12, Flask 3, Gunicorn**. Stateless; reads products from catalog-service.

## Run locally

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
pytest
CATALOG_SERVICE_URL=http://localhost:8081 python app.py              # Flask dev server - development only
CATALOG_SERVICE_URL=http://localhost:8081 gunicorn -c gunicorn.conf.py app:app   # production
```

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8089` | Read by `gunicorn.conf.py`. |
| `CATALOG_SERVICE_URL` | `http://catalog-service:8081` | |
| `CACHE_TTL_SECONDS` | `60` | Product list is cached in memory per Gunicorn worker. |
| `DEFAULT_LIMIT` | `4` | |
| `HTTP_TIMEOUT_SECONDS` | `3` | |
| `GUNICORN_WORKERS` | `2` | Processes. |
| `GUNICORN_THREADS` | `4` | Threads per process. |

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/recommendations?productId=N&limit=4&exclude=1,2` | → `{productId, items:[product…], degraded}` |

If catalog-service is down it returns `200` with an empty list and `degraded: true` (the product page still works).

## Operations

`GET /healthz`, `GET /readyz` (no dependency checks). No metrics endpoint. JSON access log to stdout.
