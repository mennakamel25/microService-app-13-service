# Single process, multi-threaded. Do NOT switch to clustered mode (workers > 0)
# without moving the RabbitMQ consumer out of the web process - every worker
# would start its own consumer.
port ENV.fetch("PORT", "8086")
threads_count = Integer(ENV.fetch("PUMA_THREADS", "5"))
threads threads_count, threads_count
environment ENV.fetch("RACK_ENV", "production")
