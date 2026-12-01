$stdout.sync = true
require "logger"
require_relative "app"
require_relative "lib/store"
require_relative "lib/consumer"

logger = Logger.new($stdout)
logger.formatter = proc { |sev, time, _prog, msg| %({"time":"#{time.utc.iso8601}","level":"#{sev}","msg":#{msg}}\n) }

ShippingApp.logger = logger
ShippingApp.store = Store.new

if ENV.fetch("ENABLE_CONSUMER", "true") == "true"
  ShippingApp.consumer = Consumer.new(ShippingApp.store, logger)
  ShippingApp.consumer.start
end

logger.info({ msg: "shipping-service booted" }.to_json)
run ShippingApp
