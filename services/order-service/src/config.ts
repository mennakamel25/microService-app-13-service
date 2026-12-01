function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(JSON.stringify({ level: 'fatal', msg: `${name} is required` }));
    process.exit(1);
  }
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 8084),
  databaseUrl: required('DATABASE_URL'),
  rabbitmqUrl: process.env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5672',
  services: {
    cart: process.env.CART_SERVICE_URL ?? 'http://cart-service:8083',
    catalog: process.env.CATALOG_SERVICE_URL ?? 'http://catalog-service:8081',
    inventory: process.env.INVENTORY_SERVICE_URL ?? 'http://inventory-service:8082',
    payment: process.env.PAYMENT_SERVICE_URL ?? 'http://payment-service:8085',
    shipping: process.env.SHIPPING_SERVICE_URL ?? 'http://shipping-service:8086',
  },
  httpTimeoutMs: Number(process.env.HTTP_TIMEOUT_MS ?? 5000),
  taxRate: Number(process.env.TAX_RATE ?? 0.14),
  currency: process.env.CURRENCY ?? 'EGP',
};
