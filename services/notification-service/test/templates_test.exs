defmodule Notification.TemplatesTest do
  use ExUnit.Case, async: true
  alias Notification.Templates

  test "renders order.paid" do
    {subject, body} =
      Templates.render(%{"type" => "order.paid", "data" => %{"id" => "abcdef123456", "total" => 99, "currency" => "EGP"}})

    assert subject == "Order confirmed"
    assert body =~ "abcdef12"
    assert body =~ "99 EGP"
  end

  test "renders shipment.created" do
    {_, body} =
      Templates.render(%{"type" => "shipment.created", "data" => %{"orderId" => "o1", "carrier" => "NileExpress", "trackingNumber" => "NX1"}})

    assert body =~ "NX1"
  end

  test "ignores unknown events" do
    assert Templates.render(%{"type" => "user.deleted", "data" => %{}}) == nil
  end
end
