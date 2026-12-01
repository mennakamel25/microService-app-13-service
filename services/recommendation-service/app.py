"""recommendation-service: "you may also like" suggestions built from the catalogue."""
import json
import logging
import os
import sys
import threading
import time

import requests
from flask import Flask, g, jsonify, request

from ranking import recommend

CATALOG_URL = os.getenv("CATALOG_SERVICE_URL", "http://catalog-service:8081").rstrip("/")
CACHE_TTL = int(os.getenv("CACHE_TTL_SECONDS", "60"))
DEFAULT_LIMIT = int(os.getenv("DEFAULT_LIMIT", "4"))
HTTP_TIMEOUT = float(os.getenv("HTTP_TIMEOUT_SECONDS", "3"))

logging.basicConfig(stream=sys.stdout, level=logging.INFO, format="%(message)s")
log = logging.getLogger("recommendation-service")

app = Flask(__name__)

_cache = {"at": 0.0, "products": []}
_lock = threading.Lock()


def catalog_products():
    """All products, cached in memory for CACHE_TTL seconds (per gunicorn worker)."""
    with _lock:
        if time.time() - _cache["at"] < CACHE_TTL and _cache["products"]:
            return _cache["products"]
    resp = requests.get(f"{CATALOG_URL}/products", params={"size": 100}, timeout=HTTP_TIMEOUT,
                        headers={"X-Request-Id": request.headers.get("X-Request-Id", "")})
    resp.raise_for_status()
    products = resp.json()["items"]
    with _lock:
        _cache.update(at=time.time(), products=products)
    return products


@app.before_request
def _start_timer():
    g.start = time.perf_counter()


@app.after_request
def _access_log(response):
    if request.path not in ("/healthz", "/readyz"):
        log.info(json.dumps({"level": "info", "method": request.method, "path": request.path,
                             "status": response.status_code,
                             "duration_ms": round((time.perf_counter() - g.start) * 1000, 1),
                             "request_id": request.headers.get("X-Request-Id")}))
    return response


@app.get("/healthz")
def healthz():
    return {"status": "ok"}


@app.get("/readyz")
def readyz():
    return {"status": "ready"}


@app.get("/recommendations")
def recommendations():
    try:
        product_id = request.args.get("productId", type=int)
        limit = min(request.args.get("limit", DEFAULT_LIMIT, type=int), 20)
        exclude = [int(x) for x in request.args.get("exclude", "").split(",") if x.strip()]
    except ValueError:
        return jsonify(error="invalid query parameters"), 400

    try:
        products = catalog_products()
    except requests.RequestException as exc:
        log.warning(json.dumps({"level": "warn", "msg": "catalog unavailable", "error": str(exc)}))
        # Degrade gracefully: the product page still renders without suggestions.
        return jsonify(productId=product_id, items=[], degraded=True)

    items = recommend(products, product_id=product_id, exclude=exclude, limit=limit)
    return jsonify(productId=product_id, items=items, degraded=False)


if __name__ == "__main__":  # local development only - use gunicorn in real deployments
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "8089")), debug=True)
