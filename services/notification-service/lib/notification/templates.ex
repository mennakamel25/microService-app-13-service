defmodule Notification.Templates do
  @moduledoc "Turns domain events into customer-facing messages."

  def render(%{"type" => "order.paid", "data" => d}) do
    {"Order confirmed",
     "Thanks! Your order #{short(d["id"])} for #{d["total"]} #{d["currency"]} has been paid."}
  end

  def render(%{"type" => "order.cancelled", "data" => d}) do
    {"Order cancelled",
     "Your order #{short(d["id"])} was cancelled and #{d["total"]} #{d["currency"]} will be refunded."}
  end

  def render(%{"type" => "shipment.created", "data" => d}) do
    {"Your order is on its way",
     "Order #{short(d["orderId"])} shipped with #{d["carrier"]}. Tracking number: #{d["trackingNumber"]}."}
  end

  def render(_), do: nil

  defp short(nil), do: "?"
  defp short(id), do: id |> to_string() |> String.slice(0, 8)
end
