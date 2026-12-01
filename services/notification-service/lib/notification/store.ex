defmodule Notification.Store do
  @moduledoc "Keeps the latest notifications per user in a Redis list: notifications:<userId>."

  def key(user_id), do: "notifications:" <> user_id

  def add(user_id, notification) do
    max = Application.fetch_env!(:notification, :max_per_user)
    json = Jason.encode!(notification)

    Redix.pipeline(:redix, [
      ["LPUSH", key(user_id), json],
      ["LTRIM", key(user_id), "0", Integer.to_string(max - 1)]
    ])
  end

  def list(user_id) do
    case Redix.command(:redix, ["LRANGE", key(user_id), "0", "-1"]) do
      {:ok, items} -> {:ok, Enum.map(items, &Jason.decode!/1)}
      error -> error
    end
  end

  def ping, do: Redix.command(:redix, ["PING"])
end
