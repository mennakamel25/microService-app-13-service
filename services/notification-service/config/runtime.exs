import Config

# Read at boot time (also inside a mix release), so env vars can change per environment.
config :notification,
  port: String.to_integer(System.get_env("PORT", "8087")),
  rabbitmq_url: System.get_env("RABBITMQ_URL", "amqp://guest:guest@localhost:5672"),
  redis_url: System.get_env("REDIS_URL", "redis://localhost:6379"),
  max_per_user: String.to_integer(System.get_env("MAX_NOTIFICATIONS_PER_USER", "50"))
