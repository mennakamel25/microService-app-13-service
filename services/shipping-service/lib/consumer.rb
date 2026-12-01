require "bunny"
require "json"
require "time"
require "securerandom"

# Listens for order.paid, creates a shipment and publishes shipment.created.
class Consumer
  EXCHANGE = "nilemart.events".freeze
  QUEUE = "shipping-service.order-paid".freeze

  attr_reader :status

  def initialize(store, logger, url = ENV.fetch("RABBITMQ_URL", "amqp://guest:guest@localhost:5672"))
    @store = store
    @logger = logger
    @url = url
    @status = "starting"
  end

  def start
    Thread.new do
      loop do
        run
        break
      rescue StandardError => e
        @status = "disconnected"
        @logger.warn({ msg: "rabbitmq unavailable, retrying in 3s", error: e.message }.to_json)
        sleep 3
      end
    end
  end

  private

  def run
    conn = Bunny.new(@url, automatically_recover: true, logger: Logger.new(IO::NULL))
    conn.start
    ch = conn.create_channel
    ch.prefetch(10)
    exchange = ch.topic(EXCHANGE, durable: true)
    queue = ch.queue(QUEUE, durable: true)
    queue.bind(exchange, routing_key: "order.paid")
    @status = "connected"
    @logger.info({ msg: "consuming", queue: QUEUE }.to_json)

    queue.subscribe(manual_ack: true) do |delivery, _props, body|
      handle(exchange, ch, delivery, body)
    end
  end

  def handle(exchange, ch, delivery, body)
    event = JSON.parse(body)
    order = event.fetch("data")
    shipment, created = @store.create_for_order(order)
    if created
      publish(exchange, shipment)
      @logger.info({ msg: "shipment created", orderId: order["id"], tracking: shipment[:trackingNumber] }.to_json)
    end
    ch.ack(delivery.delivery_tag)
  rescue JSON::ParserError, KeyError => e
    @logger.error({ msg: "dropping malformed event", error: e.message }.to_json)
    ch.reject(delivery.delivery_tag, false)
  rescue StandardError => e
    @logger.error({ msg: "failed to handle event, requeueing", error: e.message }.to_json)
    sleep 1
    ch.reject(delivery.delivery_tag, true)
  end

  def publish(exchange, shipment)
    event = {
      eventId: SecureRandom.uuid,
      type: "shipment.created",
      occurredAt: Time.now.utc.iso8601,
      source: "shipping-service",
      data: {
        orderId: shipment[:orderId],
        userId: shipment[:userId],
        userEmail: shipment[:userEmail],
        carrier: shipment[:carrier],
        trackingNumber: shipment[:trackingNumber]
      }
    }
    exchange.publish(event.to_json, routing_key: "shipment.created", persistent: true,
                                    content_type: "application/json", message_id: event[:eventId])
  end
end
