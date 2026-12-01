// storefront: serves the single-page app and forwards /api/* to the api-gateway,
// so the browser only ever talks to one origin.
const express = require('express');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const GATEWAY_URL = new URL(process.env.GATEWAY_URL || 'http://api-gateway:8080');
const APP_ENV = process.env.APP_ENV || 'development';

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    if (req.path === '/healthz' || req.path === '/readyz') return;
    console.log(JSON.stringify({ level: 'info', method: req.method, path: req.originalUrl,
      status: res.statusCode, duration_ms: Date.now() - start }));
  });
  next();
});

app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
app.get('/readyz', (_req, res) => res.json({ status: 'ready' }));

// Runtime config for the browser (lets the same build show the environment name).
app.get('/config.json', (_req, res) => res.json({ environment: APP_ENV }));

// Streaming reverse proxy for the API.
app.use('/api', (req, res) => {
  const client = GATEWAY_URL.protocol === 'https:' ? https : http;
  const upstream = client.request({
    protocol: GATEWAY_URL.protocol,
    hostname: GATEWAY_URL.hostname,
    port: GATEWAY_URL.port,
    method: req.method,
    path: '/api' + req.url,
    headers: { ...req.headers, host: GATEWAY_URL.host, 'x-forwarded-for': req.socket.remoteAddress },
    timeout: 15000,
  }, (upRes) => {
    res.writeHead(upRes.statusCode || 502, upRes.headers);
    upRes.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy(new Error('gateway timeout')));
  upstream.on('error', (err) => {
    console.error(JSON.stringify({ level: 'error', msg: 'gateway unreachable', error: err.message }));
    if (!res.headersSent) res.status(502).json({ error: 'api gateway unreachable' });
    else res.end();
  });
  req.pipe(upstream);
});

app.use(express.static(path.join(__dirname, 'public'), { maxAge: '5m' }));
// SPA fallback
app.use((_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const server = app.listen(PORT, () =>
  console.log(JSON.stringify({ level: 'info', msg: 'storefront listening', port: PORT, gateway: GATEWAY_URL.origin })));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(JSON.stringify({ level: 'info', msg: 'shutting down' }));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  });
}
