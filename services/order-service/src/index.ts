import express, { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { config } from './config';
import { migrate, OrderRow, pool, toApi } from './db';
import * as events from './events';
import { call, UpstreamError } from './http';
import { computeTotals, PricedLine } from './pricing';

const app = express();
app.use(express.json());

// ---- metrics (Prometheus text format, hand-rolled) -------------------------
const counters = new Map<string, number>();
const inc = (name: string, labels = '') => counters.set(`${name}${labels}`, (counters.get(`${name}${labels}`) ?? 0) + 1);

app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    if (req.path === '/healthz' || req.path === '/readyz' || req.path === '/metrics') return;
    inc('order_http_requests_total', `{method="${req.method}",status="${res.statusCode}"}`);
    console.log(JSON.stringify({
      level: 'info', method: req.method, path: req.originalUrl, status: res.statusCode,
      duration_ms: Date.now() - start, request_id: req.header('x-request-id') ?? null,
    }));
  });
  next();
});

// ---- helpers ---------------------------------------------------------------
type AsyncHandler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

function userOf(req: Request, res: Response): string | null {
  const id = req.header('x-user-id');
  if (!id) {
    res.status(401).json({ error: 'missing X-User-Id' });
    return null;
  }
  return id;
}

const fwd = (req: Request, userId: string) => ({
  'X-User-Id': userId,
  'X-Request-Id': req.header('x-request-id') ?? randomUUID(),
});

interface CartResponse { items: { productId: number; quantity: number }[] }
interface Product { id: number; sku: string; name: string; price: number; currency: string; active: boolean }
interface Quote { cost: number; etaDays: number }
interface Charge { transactionId: string; status: string }

// ---- probes ----------------------------------------------------------------
app.get('/healthz', (_req, res) => { res.json({ status: 'ok' }); });

app.get('/readyz', wrap(async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ready', rabbitmq: events.isConnected() ? 'connected' : 'disconnected' });
  } catch (err) {
    res.status(503).json({ status: 'not ready', error: String(err) });
  }
}));

app.get('/metrics', (_req, res) => {
  const lines = ['# TYPE order_http_requests_total counter', '# TYPE orders_created_total counter', '# TYPE orders_failed_total counter'];
  for (const [k, v] of counters) lines.push(`${k} ${v}`);
  lines.push(`order_rabbitmq_connected ${events.isConnected() ? 1 : 0}`);
  res.type('text/plain').send(lines.join('\n') + '\n');
});

// ---- checkout --------------------------------------------------------------
app.post('/orders', wrap(async (req, res) => {
  const userId = userOf(req, res);
  if (!userId) return;
  const { shippingAddress, shippingMethod = 'standard', payment } = req.body ?? {};
  if (!shippingAddress?.fullName || !shippingAddress?.line1 || !shippingAddress?.city) {
    return res.status(400).json({ error: 'shippingAddress.fullName, line1 and city are required' });
  }
  if (!payment?.cardNumber) return res.status(400).json({ error: 'payment.cardNumber is required' });

  const headers = fwd(req, userId);
  const orderId = randomUUID();

  // 1. cart
  const cart = await call<CartResponse>('cart', '/cart', { headers });
  if (!cart.items.length) return res.status(400).json({ error: 'cart is empty' });

  // 2. prices come from the catalogue, never from the client
  const lines: PricedLine[] = await Promise.all(cart.items.map(async (item) => {
    const p = await call<Product>('catalog', `/products/${item.productId}`, { headers });
    return { productId: p.id, sku: p.sku, name: p.name, unitPrice: Number(p.price), quantity: item.quantity };
  }));
  const subtotalForQuote = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const itemCount = lines.reduce((s, l) => s + l.quantity, 0);

  // 3. shipping quote
  const quote = await call<Quote>('shipping',
    `/shipping/quote?method=${encodeURIComponent(shippingMethod)}&items=${itemCount}&subtotal=${subtotalForQuote}`, { headers });
  const totals = computeTotals(lines, quote.cost, config.taxRate);

  // 4. reserve stock
  try {
    await call('inventory', '/inventory/reserve', {
      method: 'POST', headers,
      body: { orderId, items: lines.map((l) => ({ sku: l.sku, quantity: l.quantity })) },
    });
  } catch (err) {
    inc('orders_failed_total', '{reason="out_of_stock"}');
    throw err;
  }

  // 5. charge the card; give the stock back if it fails
  let charge: Charge;
  try {
    charge = await call<Charge>('payment', '/payments/charge', {
      method: 'POST', headers,
      body: { orderId, amount: totals.total, currency: config.currency, card: payment },
    });
  } catch (err) {
    inc('orders_failed_total', '{reason="payment"}');
    await call('inventory', '/inventory/release', { method: 'POST', headers, body: { orderId } })
      .catch((e) => console.error(JSON.stringify({ level: 'error', msg: 'release failed', orderId, error: String(e) })));
    throw err;
  }

  // 6. persist
  const { rows } = await pool.query<OrderRow>(
    `INSERT INTO orders (id, user_id, user_email, status, items, subtotal, shipping, tax, total, currency,
                         shipping_method, shipping_address, payment_tx)
     VALUES ($1,$2,$3,'PAID',$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [orderId, userId, req.header('x-user-email') ?? null, JSON.stringify(lines), totals.subtotal, totals.shipping,
      totals.tax, totals.total, config.currency, shippingMethod, JSON.stringify(shippingAddress), charge.transactionId],
  );
  const order = toApi(rows[0]);

  // 7. empty the cart (best effort) and announce the order
  await call('cart', '/cart', { method: 'DELETE', headers })
    .catch((e) => console.error(JSON.stringify({ level: 'error', msg: 'failed to clear cart', orderId, error: String(e) })));
  events.publish('order.paid', { ...order, userEmail: req.header('x-user-email') ?? null });
  inc('orders_created_total');

  res.status(201).json(order);
}));

app.get('/orders', wrap(async (req, res) => {
  const userId = userOf(req, res);
  if (!userId) return;
  const { rows } = await pool.query<OrderRow>(
    'SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [userId]);
  res.json({ items: rows.map(toApi) });
}));

app.get('/orders/:id', wrap(async (req, res) => {
  const userId = userOf(req, res);
  if (!userId) return;
  const { rows } = await pool.query<OrderRow>('SELECT * FROM orders WHERE id::text = $1 AND user_id = $2',
    [req.params.id, userId]);
  if (!rows.length) return res.status(404).json({ error: 'order not found' });
  res.json(toApi(rows[0]));
}));

app.post('/orders/:id/cancel', wrap(async (req, res) => {
  const userId = userOf(req, res);
  if (!userId) return;
  const { rows } = await pool.query<OrderRow>('SELECT * FROM orders WHERE id::text = $1 AND user_id = $2',
    [req.params.id, userId]);
  if (!rows.length) return res.status(404).json({ error: 'order not found' });
  const order = rows[0];
  if (order.status !== 'PAID') return res.status(409).json({ error: `cannot cancel an order in status ${order.status}` });

  const headers = fwd(req, userId);
  await call('payment', '/payments/refund', {
    method: 'POST', headers, body: { transactionId: order.payment_tx, amount: Number(order.total) },
  });
  await call('inventory', '/inventory/release', { method: 'POST', headers, body: { orderId: order.id } });
  const updated = await pool.query<OrderRow>(
    `UPDATE orders SET status = 'CANCELLED', updated_at = now() WHERE id = $1 RETURNING *`, [order.id]);
  const result = toApi(updated.rows[0]);
  events.publish('order.cancelled', { ...result, userEmail: order.user_email });
  res.json(result);
}));

// Internal endpoint for report-job. NOT routed by the api-gateway.
app.get('/internal/stats', wrap(async (req, res) => {
  const since = req.query.since ? new Date(String(req.query.since)) : new Date(Date.now() - 24 * 3600 * 1000);
  if (Number.isNaN(since.getTime())) return res.status(400).json({ error: 'invalid since' });
  const totals = await pool.query(
    `SELECT count(*) FILTER (WHERE status <> 'CANCELLED')::int AS orders,
            count(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
            coalesce(sum(total) FILTER (WHERE status <> 'CANCELLED'), 0)::float AS revenue
       FROM orders WHERE created_at >= $1`, [since]);
  const top = await pool.query(
    `SELECT (line->>'productId')::int AS "productId", line->>'name' AS name, sum((line->>'quantity')::int)::int AS quantity
       FROM orders, jsonb_array_elements(items) AS line
      WHERE created_at >= $1 AND status <> 'CANCELLED'
      GROUP BY 1, 2 ORDER BY quantity DESC LIMIT 5`, [since]);
  res.json({ since: since.toISOString(), currency: config.currency, ...totals.rows[0], topProducts: top.rows });
}));

// ---- error handling --------------------------------------------------------
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof UpstreamError) {
    // Pass business errors (out of stock, card declined) through with their status.
    const status = [400, 402, 404, 409, 422].includes(err.status) ? err.status : 502;
    console.warn(JSON.stringify({ level: 'warn', msg: err.message, service: err.service, body: err.body,
      request_id: req.header('x-request-id') ?? null }));
    return res.status(status).json({ error: `${err.service} failed`, details: err.body });
  }
  console.error(JSON.stringify({ level: 'error', msg: 'unhandled error', error: String(err) }));
  res.status(500).json({ error: 'internal error' });
});

// ---- event consumer: shipment.created -> mark order SHIPPED ----------------
events.onShipmentCreated(async (data) => {
  await pool.query(
    `UPDATE orders SET status = 'SHIPPED', tracking_number = $2, updated_at = now() WHERE id::text = $1 AND status = 'PAID'`,
    [data.orderId, data.trackingNumber]);
});

async function main() {
  await migrate();
  void events.connect();
  const server = app.listen(config.port, () =>
    console.log(JSON.stringify({ level: 'info', msg: 'order-service listening', port: config.port })));

  const shutdown = () => {
    console.log(JSON.stringify({ level: 'info', msg: 'shutting down' }));
    server.close(async () => {
      await events.close();
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 15000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error(JSON.stringify({ level: 'fatal', msg: String(err) }));
  process.exit(1);
});
