import amqp, { Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import { randomUUID } from 'node:crypto';
import { config } from './config';

export const EXCHANGE = 'nilemart.events';
const QUEUE = 'order-service.shipment-events';

let connection: ChannelModel | null = null;
let channel: Channel | null = null;
let shipmentHandler: ((data: any) => Promise<void>) | null = null;

export const isConnected = () => channel !== null;

export function onShipmentCreated(handler: (data: any) => Promise<void>) {
  shipmentHandler = handler;
}

/** Connects (and keeps reconnecting) to RabbitMQ in the background. */
export async function connect(): Promise<void> {
  try {
    connection = await amqp.connect(config.rabbitmqUrl);
    connection.on('close', () => {
      console.warn(JSON.stringify({ level: 'warn', msg: 'rabbitmq connection closed, reconnecting' }));
      channel = null;
      connection = null;
      setTimeout(connect, 3000);
    });
    connection.on('error', (err) => console.error(JSON.stringify({ level: 'error', msg: 'rabbitmq error', error: String(err) })));

    const ch = await connection.createChannel();
    await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
    await ch.assertQueue(QUEUE, { durable: true });
    await ch.bindQueue(QUEUE, EXCHANGE, 'shipment.created');
    await ch.prefetch(10);
    await ch.consume(QUEUE, (msg) => handle(ch, msg));
    channel = ch;
    console.log(JSON.stringify({ level: 'info', msg: 'connected to rabbitmq' }));
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'rabbitmq not reachable, retrying in 3s', error: String(err) }));
    setTimeout(connect, 3000);
  }
}

async function handle(ch: Channel, msg: ConsumeMessage | null) {
  if (!msg) return;
  try {
    const event = JSON.parse(msg.content.toString());
    if (shipmentHandler) await shipmentHandler(event.data);
    ch.ack(msg);
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'failed to handle event', error: String(err) }));
    ch.nack(msg, false, false); // drop poison messages instead of looping forever
  }
}

/**
 * Publishes a domain event. If RabbitMQ is down the event is logged and lost
 * (see "Known issues" in the handover doc - no outbox yet).
 */
export function publish(type: string, data: unknown): boolean {
  const event = { eventId: randomUUID(), type, occurredAt: new Date().toISOString(), source: 'order-service', data };
  if (!channel) {
    console.error(JSON.stringify({ level: 'error', msg: 'event NOT published, rabbitmq unavailable', type }));
    return false;
  }
  channel.publish(EXCHANGE, type, Buffer.from(JSON.stringify(event)), {
    contentType: 'application/json',
    persistent: true,
    messageId: event.eventId,
  });
  return true;
}

export async function close() {
  if (connection) {
    connection.removeAllListeners('close');
    await connection.close().catch(() => undefined);
  }
}
