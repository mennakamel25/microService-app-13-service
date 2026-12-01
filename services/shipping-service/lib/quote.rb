# Shipping price rules. Pure Ruby so it can be unit tested without Mongo/RabbitMQ.
module Quote
  METHODS = {
    "standard" => { base: 50.0, per_item: 10.0, eta_days: 5 },
    "express"  => { base: 120.0, per_item: 20.0, eta_days: 2 }
  }.freeze

  def self.free_threshold
    Float(ENV.fetch("FREE_SHIPPING_THRESHOLD", "2000"))
  end

  # Returns a hash or raises ArgumentError for an unknown method.
  def self.calculate(method:, items:, subtotal: 0.0)
    rule = METHODS[method] or raise ArgumentError, "unknown shipping method #{method}"
    items = [items.to_i, 1].max
    cost = rule[:base] + rule[:per_item] * (items - 1)
    cost = 0.0 if method == "standard" && subtotal.to_f >= free_threshold
    { method: method, cost: cost.round(2), currency: "EGP", etaDays: rule[:eta_days], items: items }
  end
end
