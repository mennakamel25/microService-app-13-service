//! inventory-service: stock levels per SKU, stored in Redis.
//!
//! Stock lives in `stock:<SKU>` keys. A checkout reserves stock for an order
//! atomically (Lua script) and records what it took in `reservation:<orderId>`
//! so the reservation can be released if payment fails or the order is cancelled.

use std::{collections::HashMap, env, time::Instant};

use axum::{
    extract::{Path, Query, Request, State},
    http::StatusCode,
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use redis::{aio::ConnectionManager, AsyncCommands, Script};
use serde::Deserialize;
use serde_json::json;

const RESERVE_LUA: &str = r#"
-- KEYS[1] = reservation key, KEYS[2..n] = stock keys, ARGV[i] = quantity for KEYS[i+1]
if redis.call('EXISTS', KEYS[1]) == 1 then return {1, ''} end
for i = 2, #KEYS do
  local current = tonumber(redis.call('GET', KEYS[i]) or '-1')
  if current < tonumber(ARGV[i - 1]) then return {0, KEYS[i]} end
end
for i = 2, #KEYS do
  redis.call('DECRBY', KEYS[i], ARGV[i - 1])
  redis.call('HSET', KEYS[1], KEYS[i], ARGV[i - 1])
end
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[#ARGV]))
return {1, ''}
"#;

const RELEASE_LUA: &str = r#"
local items = redis.call('HGETALL', KEYS[1])
if #items == 0 then return 0 end
for i = 1, #items, 2 do redis.call('INCRBY', items[i], items[i + 1]) end
redis.call('DEL', KEYS[1])
return 1
"#;

#[derive(Clone)]
struct AppState {
    redis: ConnectionManager,
    reservation_ttl: u64,
}

#[derive(Deserialize)]
struct Item {
    sku: String,
    quantity: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReserveRequest {
    order_id: String,
    items: Vec<Item>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseRequest {
    order_id: String,
}

#[derive(Deserialize)]
struct SetStock {
    available: i64,
}

#[derive(Deserialize)]
struct ListQuery {
    skus: Option<String>,
}

struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

impl From<redis::RedisError> for ApiError {
    fn from(e: redis::RedisError) -> Self {
        eprintln!(r#"{{"level":"error","msg":"redis error","error":"{}"}}"#, e);
        ApiError(StatusCode::SERVICE_UNAVAILABLE, "inventory store unavailable".into())
    }
}

fn stock_key(sku: &str) -> String {
    format!("stock:{sku}")
}

async fn healthz() -> Json<serde_json::Value> {
    Json(json!({ "status": "ok" }))
}

async fn readyz(State(st): State<AppState>) -> Response {
    let mut conn = st.redis.clone();
    match redis::cmd("PING").query_async::<String>(&mut conn).await {
        Ok(_) => Json(json!({ "status": "ready" })).into_response(),
        Err(e) => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "status": "not ready", "error": e.to_string() })))
            .into_response(),
    }
}

async fn get_one(State(st): State<AppState>, Path(sku): Path<String>) -> Result<Response, ApiError> {
    let mut conn = st.redis.clone();
    let value: Option<i64> = conn.get(stock_key(&sku)).await?;
    match value {
        Some(available) => Ok(Json(json!({ "sku": sku, "available": available })).into_response()),
        None => Err(ApiError(StatusCode::NOT_FOUND, format!("unknown sku {sku}"))),
    }
}

async fn get_many(State(st): State<AppState>, Query(q): Query<ListQuery>) -> Result<Response, ApiError> {
    let skus: Vec<String> = q
        .skus
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if skus.is_empty() {
        return Err(ApiError(StatusCode::BAD_REQUEST, "query parameter skus is required".into()));
    }
    let mut conn = st.redis.clone();
    let keys: Vec<String> = skus.iter().map(|s| stock_key(s)).collect();
    let values: Vec<Option<i64>> = conn.mget(&keys).await?;
    let items: Vec<_> = skus
        .iter()
        .zip(values)
        .map(|(sku, v)| json!({ "sku": sku, "available": v.unwrap_or(0), "known": v.is_some() }))
        .collect();
    Ok(Json(json!({ "items": items })).into_response())
}

async fn set_stock(
    State(st): State<AppState>,
    Path(sku): Path<String>,
    Json(body): Json<SetStock>,
) -> Result<Response, ApiError> {
    if body.available < 0 {
        return Err(ApiError(StatusCode::BAD_REQUEST, "available must be >= 0".into()));
    }
    let mut conn = st.redis.clone();
    let _: () = conn.set(stock_key(&sku), body.available).await?;
    Ok(Json(json!({ "sku": sku, "available": body.available })).into_response())
}

async fn reserve(State(st): State<AppState>, Json(req): Json<ReserveRequest>) -> Result<Response, ApiError> {
    if req.order_id.is_empty() || req.items.is_empty() {
        return Err(ApiError(StatusCode::BAD_REQUEST, "orderId and items are required".into()));
    }
    // Merge duplicate SKUs so the script sees one key per SKU.
    let mut merged: HashMap<String, i64> = HashMap::new();
    for item in &req.items {
        if item.quantity <= 0 {
            return Err(ApiError(StatusCode::BAD_REQUEST, "quantity must be > 0".into()));
        }
        *merged.entry(item.sku.clone()).or_default() += item.quantity;
    }
    let script = Script::new(RESERVE_LUA);
    let mut inv = script.key(format!("reservation:{}", req.order_id));
    for (sku, qty) in &merged {
        inv.key(stock_key(sku)).arg(*qty);
    }
    inv.arg(st.reservation_ttl);
    let mut conn = st.redis.clone();
    let (ok, failed_key): (i64, String) = inv.invoke_async(&mut conn).await?;
    if ok == 1 {
        Ok(Json(json!({ "orderId": req.order_id, "reserved": true })).into_response())
    } else {
        let sku = failed_key.trim_start_matches("stock:").to_string();
        Err(ApiError(StatusCode::CONFLICT, format!("insufficient stock for {sku}")))
    }
}

async fn release(State(st): State<AppState>, Json(req): Json<ReleaseRequest>) -> Result<Response, ApiError> {
    let mut conn = st.redis.clone();
    let released: i64 = Script::new(RELEASE_LUA)
        .key(format!("reservation:{}", req.order_id))
        .invoke_async(&mut conn)
        .await?;
    Ok(Json(json!({ "orderId": req.order_id, "released": released == 1 })).into_response())
}

async fn access_log(req: Request, next: Next) -> Response {
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let request_id = req
        .headers()
        .get("x-request-id")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let start = Instant::now();
    let res = next.run(req).await;
    if path != "/healthz" && path != "/readyz" {
        println!(
            r#"{{"level":"info","method":"{}","path":"{}","status":{},"duration_ms":{},"request_id":"{}"}}"#,
            method,
            path,
            res.status().as_u16(),
            start.elapsed().as_millis(),
            request_id
        );
    }
    res
}

async fn seed(conn: &mut ConnectionManager) -> redis::RedisResult<()> {
    let skus = env::var("SEED_SKUS").unwrap_or_else(|_| {
        (1001..=1012).map(|n| format!("NM-{n}")).collect::<Vec<_>>().join(",")
    });
    let stock: i64 = env::var("SEED_STOCK").ok().and_then(|v| v.parse().ok()).unwrap_or(25);
    let mut created = 0;
    for sku in skus.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        let added: bool = conn.set_nx(stock_key(sku), stock).await?;
        if added {
            created += 1;
        }
    }
    println!(r#"{{"level":"info","msg":"seed complete","new_skus":{created}}}"#);
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async { tokio::signal::ctrl_c().await.ok() };
    let term = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("install SIGTERM handler")
            .recv()
            .await
    };
    tokio::select! { _ = ctrl_c => {}, _ = term => {} }
    println!(r#"{{"level":"info","msg":"shutting down"}}"#);
}

#[tokio::main]
async fn main() {
    let redis_url = env::var("REDIS_URL").unwrap_or_else(|_| "redis://localhost:6379".into());
    let port = env::var("PORT").unwrap_or_else(|_| "8082".into());
    let reservation_ttl: u64 = env::var("RESERVATION_TTL_SECONDS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(7 * 24 * 3600);

    let client = redis::Client::open(redis_url).expect("invalid REDIS_URL");
    let mut conn = loop {
        match ConnectionManager::new(client.clone()).await {
            Ok(c) => break c,
            Err(e) => {
                eprintln!(r#"{{"level":"warn","msg":"waiting for redis","error":"{e}"}}"#);
                tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            }
        }
    };
    if env::var("SEED_DATA").map(|v| v != "false").unwrap_or(true) {
        seed(&mut conn).await.expect("seeding stock failed");
    }

    let state = AppState { redis: conn, reservation_ttl };
    let app = Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/inventory", get(get_many))
        .route("/inventory/reserve", post(reserve))
        .route("/inventory/release", post(release))
        .route("/inventory/{sku}", get(get_one).put(set_stock))
        .layer(middleware::from_fn(access_log))
        .with_state(state);

    let addr = format!("0.0.0.0:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("bind failed");
    println!(r#"{{"level":"info","msg":"inventory-service listening","addr":"{addr}"}}"#);
    axum::serve(listener, app).with_graceful_shutdown(shutdown_signal()).await.unwrap();
}
