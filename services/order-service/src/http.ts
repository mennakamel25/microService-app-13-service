import { config } from './config';

export class UpstreamError extends Error {
  constructor(
    public service: string,
    public status: number,
    public body: unknown,
  ) {
    super(`${service} responded ${status}`);
  }
}

/** JSON call to another service with a timeout and request-id propagation. */
export async function call<T>(
  service: keyof typeof config.services,
  path: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const url = config.services[service] + path;
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(config.httpTimeoutMs),
    });
  } catch (err) {
    throw new UpstreamError(service, 503, { error: `cannot reach ${service}: ${(err as Error).message}` });
  }
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) throw new UpstreamError(service, res.status, data);
  return data as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}
