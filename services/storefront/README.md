# storefront

The customer web shop. **Node.js 22, Express 5**, plus a framework-free single-page app in `public/` (no build step).

The Node server does two things:

1. Serves the static SPA (`public/index.html`, `app.js`, `styles.css`).
2. Proxies every `/api/*` request to the api-gateway, so the browser only talks to one origin (no CORS needed).

## Run locally

```bash
npm ci
GATEWAY_URL=http://localhost:8080 npm start          # http://localhost:3000
```

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `3000` | |
| `GATEWAY_URL` | `http://api-gateway:8080` | Where `/api/*` is forwarded. |
| `APP_ENV` | `development` | Shown as a banner on non-production environments (served at `/config.json`). |

## Notes

- If an Ingress / load balancer routes `/api` straight to the api-gateway, the storefront proxy is simply not used – both setups work.
- The JWT is stored in the browser's `localStorage` and sent as `Authorization: Bearer`.
- `GET /healthz`, `GET /readyz`. JSON access log to stdout.
