import Config

config :logger, :default_formatter, format: "$date $time [$level] $message\n"

# The amqp/rabbit_common libraries are very chatty at info level.
config :logger,
  handle_otp_reports: false,
  handle_sasl_reports: false
