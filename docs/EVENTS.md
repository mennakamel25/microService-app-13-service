# NileMart – asynchronous events (RabbitMQ)

All events go through **one durable topic exchange: `nilemart.events`**. The routing key is the event type.
Every service declares the exchange and its own queues/bindings on startup (`assertExchange`/`declare` are
idempotent), so **no manual RabbitMQ setup is needed** apart from a vhost/user.

Messages are JSON, `persistent` (delivery mode 2), `content_type: application/json`.

## Envelope

```json
{
  "eventId": "6f0a3c1e-…",          // UUID, also set as AMQP message_id
  "type": "order.paid",             // == routing key
  "occurredAt": "2026-11-21T10:15:00.000Z",
  "source": "order-service",
  "data": { … }                     // event specific
}
```

## Event catalogue

| Routing key | Producer | Consumers (queue) | `data` |
|---|---|---|---|
| `order.paid` | order-service | shipping-service (`shipping-service.order-paid`), notification-service (`notification-service.events`) | full order: `id, userId, userEmail, status, items[], subtotal, shipping, tax, total, currency, shippingMethod, shippingAddress, paymentTransactionId, createdAt` |
| `order.cancelled` | order-service | notification-service | same as above, `status: "CANCELLED"` |
| `shipment.created` | shipping-service | order-service (`order-service.shipment-events`), notification-service | `orderId, userId, userEmail, carrier, trackingNumber` |

## Queues and bindings

| Queue (durable) | Bound with | Owner |
|---|---|---|
| `shipping-service.order-paid` | `order.paid` | shipping-service |
| `order-service.shipment-events` | `shipment.created` | order-service |
| `notification-service.events` | `order.*`, `shipment.*` | notification-service |

Each queue is shared by all replicas of its service → RabbitMQ load-balances messages between replicas (competing consumers).
Consumers use manual acks and a prefetch of 10.

## Delivery guarantees (read this before scaling)

- **At-least-once**. A message can be delivered twice (e.g. a pod is killed after processing but before the ack).
  Consumers are written to be idempotent: shipping-service has a unique index on `orderId`, order-service only moves
  `PAID → SHIPPED`. notification-service is *not* idempotent – a redelivery shows a duplicate notification.
- **No dead-letter queues yet.** Malformed messages are rejected without requeue and are lost.
  shipping-service requeues on transient errors (e.g. MongoDB down).
- **No outbox.** order-service publishes after committing to PostgreSQL; if RabbitMQ is unavailable at that moment the
  event is logged (`event NOT published`) and lost – the order stays `PAID` and never gets a shipment.
