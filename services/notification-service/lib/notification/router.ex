defmodule Notification.Router do
  use Plug.Router
  require Logger

  plug :log_request
  plug :match
  plug :dispatch

  get "/healthz" do
    json(conn, 200, %{status: "ok"})
  end

  get "/readyz" do
    rabbit = if Notification.Consumer.connected?(), do: "connected", else: "disconnected"

    case Notification.Store.ping() do
      {:ok, "PONG"} -> json(conn, 200, %{status: "ready", rabbitmq: rabbit})
      error -> json(conn, 503, %{status: "not ready", error: inspect(error)})
    end
  end

  get "/notifications" do
    case get_req_header(conn, "x-user-id") do
      [user_id | _] when user_id != "" ->
        case Notification.Store.list(user_id) do
          {:ok, items} -> json(conn, 200, %{items: items})
          error -> json(conn, 503, %{error: inspect(error)})
        end

      _ ->
        json(conn, 401, %{error: "missing X-User-Id"})
    end
  end

  match _ do
    json(conn, 404, %{error: "not found"})
  end

  defp json(conn, status, body) do
    conn
    |> put_resp_content_type("application/json")
    |> send_resp(status, Jason.encode!(body))
  end

  defp log_request(conn, _opts) do
    start = System.monotonic_time(:millisecond)

    register_before_send(conn, fn conn ->
      if conn.request_path not in ["/healthz", "/readyz"] do
        Logger.info(
          "#{conn.method} #{conn.request_path} #{conn.status} #{System.monotonic_time(:millisecond) - start}ms"
        )
      end

      conn
    end)
  end
end
