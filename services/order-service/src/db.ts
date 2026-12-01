import { Pool } from 'pg';
import { config } from './config';

export const pool = new Pool({ connectionString: config.databaseUrl, max: Number(process.env.DB_POOL_SIZE ?? 10) });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  id               UUID PRIMARY KEY,
  user_id          TEXT NOT NULL,
  user_email       TEXT,
  status           TEXT NOT NULL,
  items            JSONB NOT NULL,
  subtotal         NUMERIC(12,2) NOT NULL,
  shipping         NUMERIC(12,2) NOT NULL,
  tax              NUMERIC(12,2) NOT NULL,
  total            NUMERIC(12,2) NOT NULL,
  currency         TEXT NOT NULL,
  shipping_method  TEXT NOT NULL,
  shipping_address JSONB NOT NULL,
  payment_tx       TEXT,
  tracking_number  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders (created_at);
`;

export async function migrate(retries = Number(process.env.DB_CONNECT_RETRIES ?? 10)): Promise<void> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query(SCHEMA);
      console.log(JSON.stringify({ level: 'info', msg: 'database schema ready' }));
      return;
    } catch (err) {
      console.warn(JSON.stringify({ level: 'warn', msg: `database not ready (${attempt}/${retries})`, error: String(err) }));
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error('could not reach the database');
}

export interface OrderRow {
  id: string;
  user_id: string;
  user_email: string | null;
  status: string;
  items: unknown;
  subtotal: string;
  shipping: string;
  tax: string;
  total: string;
  currency: string;
  shipping_method: string;
  shipping_address: unknown;
  payment_tx: string | null;
  tracking_number: string | null;
  created_at: Date;
  updated_at: Date;
}

export function toApi(o: OrderRow) {
  return {
    id: o.id,
    userId: o.user_id,
    status: o.status,
    items: o.items,
    subtotal: Number(o.subtotal),
    shipping: Number(o.shipping),
    tax: Number(o.tax),
    total: Number(o.total),
    currency: o.currency,
    shippingMethod: o.shipping_method,
    shippingAddress: o.shipping_address,
    paymentTransactionId: o.payment_tx,
    trackingNumber: o.tracking_number,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
  };
}
