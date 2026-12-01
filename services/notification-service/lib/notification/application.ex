defmodule Notification.Application do
  @moduledoc false
  use Application
  require Logger

  @impl true
  def start(_type, _args) do
    port = Application.fetch_env!(:notification, :port)
    redis_url = Application.fetch_env!(:notification, :redis_url)

    children = [
      {Redix, {redis_url, [name: :redix, sync_connect: false]}},
      Notification.Consumer,
      {Plug.Cowboy, scheme: :http, plug: Notification.Router, options: [port: port]}
    ]

    Logger.info("notification-service listening on port #{port}")
    Supervisor.start_link(children, strategy: :one_for_one, name: Notification.Supervisor)
  end
end
