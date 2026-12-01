#!/usr/bin/env bash
# End-to-end smoke test for a running NileMart environment.
#
#   BASE_URL=http://localhost:3000 ./scripts/smoke-test.sh      # through the storefront
#   BASE_URL=http://localhost:8080 ./scripts/smoke-test.sh      # straight to the api-gateway
#
# Needs: bash, curl, jq. Exits non-zero on the first failed check.
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
API="$BASE_URL/api"
EMAIL="smoke-$(date +%s)-$RANDOM@example.com"
PASSWORD="smoke-test-123"
WAIT_SECONDS="${WAIT_SECONDS:-60}"

pass() { printf '  \033[32m✔\033[0m %s\n' "$*"; }
fail() { printf '  \033[31m✘ %s\033[0m\n' "$*"; exit 1; }
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# request METHOD PATH [JSON_BODY] -> sets $STATUS and $BODY
request() {
  local method=$1 path=$2 data=${3:-}
  local args=(-sS -o /tmp/nm_smoke_body -w '%{http_code}' -X "$method" -H 'Content-Type: application/json')
  [[ -n "${TOKEN:-}" ]] && args+=(-H "Authorization: Bearer $TOKEN")
  [[ -n "$data" ]] && args+=(--data "$data")
  STATUS=$(curl "${args[@]}" "$API$path") || fail "$method $path: connection failed"
  BODY=$(cat /tmp/nm_smoke_body)
}

expect() {
  local want=$1 what=$2
  [[ "$STATUS" == "$want" ]] || fail "$what: expected HTTP $want, got $STATUS: $BODY"
  pass "$what"
}

command -v jq >/dev/null || fail "jq is required"
echo "NileMart smoke test against $BASE_URL"

step "Catalogue (catalog-service, inventory-service, recommendation-service)"
request GET "/products?size=50";  expect 200 "list products"
COUNT=$(jq '.total' <<<"$BODY");  [[ "$COUNT" -ge 1 ]] && pass "catalogue has $COUNT products" || fail "catalogue is empty"
PRODUCT_ID=$(jq '.items[0].id' <<<"$BODY")
SKU=$(jq -r '.items[0].sku' <<<"$BODY")
request GET "/categories";                         expect 200 "list categories"
request GET "/inventory/$SKU";                     expect 200 "stock for $SKU"
STOCK_BEFORE=$(jq '.available' <<<"$BODY")
request GET "/recommendations?productId=$PRODUCT_ID"; expect 200 "recommendations"
[[ $(jq '.items | length' <<<"$BODY") -ge 1 ]] && pass "got recommendations" || fail "no recommendations: $BODY"
request POST "/inventory/reserve" '{"orderId":"x","items":[]}'; expect 405 "gateway blocks internal inventory endpoints"

step "Accounts (auth-service + api-gateway JWT)"
request GET "/cart";  expect 401 "cart requires a token"
request POST "/auth/register" "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"name\":\"Smoke Test\"}"
expect 201 "register $EMAIL"
request POST "/auth/login" "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"; expect 200 "login"
TOKEN=$(jq -r '.token' <<<"$BODY")
request GET "/auth/me"; expect 200 "who am I"

step "Cart (cart-service)"
request POST "/cart/items" "{\"productId\":$PRODUCT_ID,\"quantity\":2}"; expect 200 "add 2 x product $PRODUCT_ID"
[[ $(jq '.totalItems' <<<"$BODY") == 2 ]] && pass "cart has 2 items" || fail "unexpected cart: $BODY"

step "Shipping quote (shipping-service)"
request GET "/shipping/quote?method=express&items=2"; expect 200 "express quote"

CHECKOUT='{"shippingMethod":"standard","shippingAddress":{"fullName":"Smoke Test","line1":"1 Corniche St","city":"Cairo","country":"EG"},"payment":{"cardNumber":"CARD","expMonth":12,"expYear":2030,"cvc":"123"}}'

step "Declined payment rolls back (order -> payment -> inventory release)"
request POST "/orders" "${CHECKOUT/CARD/4000000000000002}"; expect 402 "declined card is rejected"
request GET "/inventory/$SKU"
[[ $(jq '.available' <<<"$BODY") == "$STOCK_BEFORE" ]] && pass "stock restored to $STOCK_BEFORE" || fail "stock not restored: $BODY"

step "Checkout (order-service orchestration)"
request POST "/orders" "${CHECKOUT/CARD/4242424242424242}"; expect 201 "place order"
ORDER_ID=$(jq -r '.id' <<<"$BODY")
pass "order $ORDER_ID total $(jq '.total' <<<"$BODY") $(jq -r '.currency' <<<"$BODY")"
request GET "/cart"
[[ $(jq '.totalItems' <<<"$BODY") == 0 ]] && pass "cart emptied" || fail "cart not emptied: $BODY"
request GET "/inventory/$SKU"
[[ $(jq '.available' <<<"$BODY") == $((STOCK_BEFORE - 2)) ]] && pass "stock decreased by 2" || fail "stock wrong: $BODY"

step "Async events via RabbitMQ (shipping-service, notification-service)"
for ((i = 0; i < WAIT_SECONDS; i += 2)); do
  request GET "/orders/$ORDER_ID"
  [[ $(jq -r '.status' <<<"$BODY") == "SHIPPED" ]] && break
  sleep 2
done
[[ $(jq -r '.status' <<<"$BODY") == "SHIPPED" ]] || fail "order never reached SHIPPED (is RabbitMQ / shipping-service OK?): $BODY"
pass "order is SHIPPED, tracking $(jq -r '.trackingNumber' <<<"$BODY")"
request GET "/shipping/shipments/$ORDER_ID"; expect 200 "shipment visible to the customer"
for ((i = 0; i < WAIT_SECONDS; i += 2)); do
  request GET "/notifications"
  [[ $(jq '.items | length' <<<"$BODY") -ge 2 ]] && break
  sleep 2
done
[[ $(jq '.items | length' <<<"$BODY") -ge 2 ]] || fail "expected 2 notifications, got: $BODY"
pass "notifications: $(jq -r '[.items[].subject] | join(", ")' <<<"$BODY")"

step "Reviews (review-service)"
request POST "/reviews" "{\"productId\":$PRODUCT_ID,\"rating\":5,\"comment\":\"Smoke test says hi\"}"; expect 201 "post review"
request POST "/reviews" "{\"productId\":$PRODUCT_ID,\"rating\":4,\"comment\":\"again\"}"; expect 409 "one review per customer"
TOKEN="" request GET "/reviews?productId=$PRODUCT_ID"; expect 200 "reviews are public"

printf '\n\033[32mAll smoke tests passed.\033[0m\n'
