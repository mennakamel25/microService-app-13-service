defmodule Notification.MixProject do
  use Mix.Project

  def project do
    [
      app: :notification,
      version: "1.0.0",
      elixir: "~> 1.16",
      start_permanent: Mix.env() == :prod,
      deps: deps(),
      releases: [
        notification: [include_executables_for: [:unix]]
      ]
    ]
  end

  def application do
    [
      extra_applications: [:logger],
      mod: {Notification.Application, []}
    ]
  end

  defp deps do
    [
      {:plug_cowboy, "~> 2.7"},
      {:jason, "~> 1.4"},
      {:amqp, "~> 4.0"},
      {:redix, "~> 1.5"}
    ]
  end
end
