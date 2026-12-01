require "mongo"
require "securerandom"

# MongoDB persistence for shipments (collection: shipments).
class Store
  def initialize(url = ENV.fetch("MONGODB_URL", "mongodb://localhost:27017/shipping"))
    Mongo::Logger.logger.level = Logger::WARN
    @client = Mongo::Client.new(url, server_selection_timeout: 3, connect_timeout: 3)
    @ensured = false
  end

  def shipments
    @client[:shipments]
  end

  def ensure_indexes
    return if @ensured
    shipments.indexes.create_one({ orderId: 1 }, unique: true)
    shipments.indexes.create_one({ userId: 1, createdAt: -1 })
    @ensured = true
  end

  def ping
    @client.database.command(ping: 1)
    true
  end

  # Idempotent: a redelivered order.paid event returns the existing shipment.
  def create_for_order(order)
    ensure_indexes
    existing = find(order["id"])
    return [existing, false] if existing

    doc = {
      orderId: order["id"],
      userId: order["userId"],
      userEmail: order["userEmail"],
      method: order["shippingMethod"],
      address: order["shippingAddress"],
      carrier: "NileExpress",
      trackingNumber: "NX#{SecureRandom.alphanumeric(10).upcase}",
      createdAt: Time.now.utc
    }
    shipments.insert_one(doc)
    [doc, true]
  rescue Mongo::Error::OperationFailure => e
    raise unless e.code == 11_000 # duplicate key from a concurrent redelivery

    [find(order["id"]), false]
  end

  def find(order_id)
    shipments.find(orderId: order_id).first
  end

  def for_user(user_id)
    shipments.find(userId: user_id).sort(createdAt: -1).limit(50).to_a
  end
end
