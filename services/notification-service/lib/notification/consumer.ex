defmodule Notification.Consumer do
  @moduledoc """
  Consumes order.* and shipment.* events from the `nilemart.events` topic exchange,
  "sends" an email (logged - no SMTP integration yet) and stores an in-app notification.
  Reconnects automatically if RabbitMQ goes away.
  """
  use GenServer
  require Logger

  @exchange "nilemart.events"
  @queue "notification-service.events"
  @bindings ["order.*", "shipment.*"]
  @retry_ms 3_000

  def start_link(_), do: GenServer.start_link(__MODULE__, nil, name: __MODULE__)

  def connected?, do: GenServer.call(__MODULE__, :connected?)

  @impl true
  def init(_) do
    send(self(), :connect)
    {:ok, %{chan: nil}}
  end

  @impl true
  def handle_call(:connected?, _from, state), do: {:reply, state.chan != nil, state}

  @impl true
  def handle_info(:connect, state) do
    url = Application.fetch_env!(:notification, :rabbitmq_url)

    with {:ok, conn} <- AMQP.Connection.open(url),
         {:ok, chan} <- AMQP.Channel.open(conn),
         :ok <- AMQP.Exchange.declare(chan, @exchange, :topic, durable: true),
         {:ok, _} <- AMQP.Queue.declare(chan, @queue, durable: true),
         :ok <- bind_all(chan),
         :ok <- AMQP.Basic.qos(chan, prefetch_count: 10),
         {:ok, _tag} <- AMQP.Basic.consume(chan, @queue) do
      Process.monitor(conn.pid)
      Logger.info("connected to rabbitmq, consuming #{@queue}")
      {:noreply, %{state | chan: chan}}
    else
      error ->
        Logger.warning("rabbitmq not reachable (#{inspect(error)}), retrying")
        Process.send_after(self(), :connect, @retry_ms)
        {:noreply, %{state | chan: nil}}
    end
  end

  def handle_info({:DOWN, _, :process, _pid, reason}, state) do
    Logger.warning("rabbitmq connection lost: #{inspect(reason)}")
    Process.send_after(self(), :connect, @retry_ms)
    {:noreply, %{state | chan: nil}}
  end

  def handle_info({:basic_consume_ok, _}, state), do: {:noreply, state}
  def handle_info({:basic_cancel, _}, state), do: {:stop, :normal, state}
  def handle_info({:basic_cancel_ok, _}, state), do: {:noreply, state}

  def handle_info({:basic_deliver, payload, %{delivery_tag: tag}}, %{chan: chan} = state) do
    case process(payload) do
      :ok ->
        AMQP.Basic.ack(chan, tag)

      {:error, reason} ->
        Logger.error("dropping event: #{inspect(reason)}")
        AMQP.Basic.reject(chan, tag, requeue: false)
    end

    {:noreply, state}
  end

  defp bind_all(chan) do
    Enum.reduce_while(@bindings, :ok, fn key, :ok ->
      case AMQP.Queue.bind(chan, @queue, @exchange, routing_key: key) do
        :ok -> {:cont, :ok}
        err -> {:halt, err}
      end
    end)
  end

  @doc false
  def process(payload) do
    with {:ok, event} <- Jason.decode(payload),
         %{"data" => data} <- event,
         user_id when is_binary(user_id) <- data["userId"],
         {subject, body} <- Notification.Templates.render(event) do
      email = data["userEmail"] || "unknown"
      Logger.info("EMAIL to=#{email} subject=#{inspect(subject)}")

      notification = %{
        id: event["eventId"],
        type: event["type"],
        subject: subject,
        body: body,
        channel: "email",
        to: email,
        createdAt: DateTime.utc_now() |> DateTime.to_iso8601()
      }

      case Notification.Store.add(user_id, notification) do
        {:ok, _} -> :ok
        error -> {:error, error}
      end
    else
      nil -> {:error, :unknown_event_type}
      other -> {:error, other}
    end
  end
end
