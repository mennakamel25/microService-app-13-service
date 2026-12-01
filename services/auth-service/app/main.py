"""auth-service: customer accounts and JWT issuing for NileMart."""
import json
import logging
import os
import re
import sys
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from prometheus_client import Counter, Histogram, make_asgi_app
from psycopg.errors import UniqueViolation
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, Field

from .security import hash_password, issue_token, verify_password

logging.basicConfig(stream=sys.stdout, level=os.getenv("LOG_LEVEL", "INFO").upper(),
                    format='{"time":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","msg":%(message)s}')
log = logging.getLogger("auth-service")


def _require_env(name: str) -> str:
    value = os.getenv(name)
    if not value:
        log.critical(json.dumps(f"{name} is required"))
        sys.exit(1)
    return value


DATABASE_URL = _require_env("DATABASE_URL")
JWT_SECRET = _require_env("JWT_SECRET")
JWT_TTL_MINUTES = int(os.getenv("JWT_TTL_MINUTES", "60"))
DB_CONNECT_RETRIES = int(os.getenv("DB_CONNECT_RETRIES", "10"))

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

REQUESTS = Counter("auth_http_requests_total", "HTTP requests", ["method", "path", "status"])
LATENCY = Histogram("auth_http_request_duration_seconds", "HTTP request latency", ["path"])
LOGINS = Counter("auth_logins_total", "Login attempts", ["result"])
REGISTRATIONS = Counter("auth_registrations_total", "Successful registrations")

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'customer',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
"""

pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=int(os.getenv("DB_POOL_SIZE", "5")),
                      open=False, kwargs={"row_factory": dict_row})


def ensure_schema() -> None:
    for attempt in range(1, DB_CONNECT_RETRIES + 1):
        try:
            with pool.connection(timeout=5) as conn:
                conn.execute(SCHEMA)
            log.info(json.dumps("database schema ready"))
            return
        except Exception as exc:  # noqa: BLE001 - we want to retry on anything
            log.warning(json.dumps(f"database not ready (attempt {attempt}/{DB_CONNECT_RETRIES}): {exc}"))
            time.sleep(3)
    log.critical(json.dumps("could not reach the database, giving up"))
    sys.exit(1)


@asynccontextmanager
async def lifespan(_: FastAPI):
    pool.open(wait=False)
    ensure_schema()
    yield
    pool.close()


app = FastAPI(title="NileMart auth-service", version="1.0.0", lifespan=lifespan)
app.mount("/metrics", make_asgi_app())


@app.middleware("http")
async def access_log(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    elapsed = time.perf_counter() - start
    path = request.scope.get("route").path if request.scope.get("route") else request.url.path
    if not path.startswith("/metrics"):
        REQUESTS.labels(request.method, path, response.status_code).inc()
        LATENCY.labels(path).observe(elapsed)
        log.info(json.dumps({"method": request.method, "path": request.url.path, "status": response.status_code,
                             "duration_ms": round(elapsed * 1000, 1),
                             "request_id": request.headers.get("x-request-id")}))
    return response


class RegisterIn(BaseModel):
    email: str
    password: str = Field(min_length=8)
    name: str = Field(min_length=1, max_length=100)


class LoginIn(BaseModel):
    email: str
    password: str


def public_user(row: dict) -> dict:
    return {"id": row["id"], "email": row["email"], "name": row["name"], "role": row["role"],
            "createdAt": row["created_at"].isoformat()}


@app.get("/healthz")
def healthz():
    return {"status": "ok"}


@app.get("/readyz")
def readyz():
    try:
        with pool.connection(timeout=2) as conn:
            conn.execute("SELECT 1")
        return {"status": "ready"}
    except Exception as exc:  # noqa: BLE001
        return JSONResponse(status_code=503, content={"status": "not ready", "error": str(exc)})


@app.post("/auth/register", status_code=201)
def register(body: RegisterIn):
    email = body.email.strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="invalid email")
    user_id = str(uuid.uuid4())
    try:
        with pool.connection() as conn:
            row = conn.execute(
                "INSERT INTO users (id, email, name, password_hash) VALUES (%s, %s, %s, %s) RETURNING *",
                (user_id, email, body.name.strip(), hash_password(body.password)),
            ).fetchone()
    except UniqueViolation:
        raise HTTPException(status_code=409, detail="email already registered")
    REGISTRATIONS.inc()
    return {"token": issue_token(row, JWT_SECRET, JWT_TTL_MINUTES), "user": public_user(row)}


@app.post("/auth/login")
def login(body: LoginIn):
    with pool.connection() as conn:
        row = conn.execute("SELECT * FROM users WHERE email = %s", (body.email.strip().lower(),)).fetchone()
    if not row or not verify_password(body.password, row["password_hash"]):
        LOGINS.labels("failure").inc()
        raise HTTPException(status_code=401, detail="invalid email or password")
    LOGINS.labels("success").inc()
    return {"token": issue_token(row, JWT_SECRET, JWT_TTL_MINUTES), "user": public_user(row)}


@app.get("/auth/me")
def me(x_user_id: str | None = Header(default=None)):
    # The api-gateway validates the JWT and passes the user id in X-User-Id.
    if not x_user_id:
        raise HTTPException(status_code=401, detail="missing X-User-Id")
    with pool.connection() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = %s", (x_user_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="user not found")
    return public_user(row)
