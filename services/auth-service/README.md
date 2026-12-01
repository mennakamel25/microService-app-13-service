# auth-service

Customer accounts and login. **Python 3.12, FastAPI, Uvicorn, PostgreSQL (psycopg 3)**.
Issues HS256 JWTs that the api-gateway verifies.

## Run locally

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
pytest                                   # unit tests, no DB needed
export DATABASE_URL=postgresql://auth:auth@localhost:5432/auth JWT_SECRET=dev-secret
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Production command: `uvicorn app.main:app --host 0.0.0.0 --port 8000` (add `--workers N` or run more replicas; the service is stateless).

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | — (**required**) | `postgresql://user:pass@host:5432/auth`. Secret. |
| `JWT_SECRET` | — (**required**) | Shared with api-gateway. Secret. |
| `JWT_TTL_MINUTES` | `60` | Token lifetime. |
| `DB_POOL_SIZE` | `5` | Max DB connections **per process**. |
| `DB_CONNECT_RETRIES` | `10` | On boot it retries every 3 s, then exits with code 1. |
| `LOG_LEVEL` | `INFO` | |

The listen port is set on the uvicorn command line (`--port`), not by env var.

## Database

Creates its table (`users`) on startup if missing – no separate migration step. Needs a PostgreSQL 14+ database and a user that can `CREATE TABLE` in it.

## API (behind the gateway at `/api/auth/...`)

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/auth/register` | `{email, password (min 8), name}` | `201 {token, user}`, `409` email taken |
| POST | `/auth/login` | `{email, password}` | `200 {token, user}`, `401` |
| GET | `/auth/me` | – (needs `X-User-Id`) | `200 user` |

## Operations

`GET /healthz` liveness, `GET /readyz` (checks PostgreSQL), `GET /metrics` Prometheus (`auth_logins_total`, `auth_http_requests_total`, …). Interactive API docs at `/docs`.
