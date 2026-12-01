require "sinatra/base"
require "json"
require "time"
require "logger"
require_relative "lib/quote"

# shipping-service HTTP API. The Mongo store and RabbitMQ consumer are wired in config.ru.
class ShippingApp < Sinatra::Base
  set :logging, false
  set :show_exceptions, false
  set :raise_errors, false
  set :host_authorization, { permitted_hosts: [] } # allow any Host header (we sit behind a gateway/K8s Service)

  class << self
    attr_accessor :store, :consumer, :logger
  end

  # Simulated delivery progress, based on how old the shipment is.
  STAGES = [[0, "LABEL_CREATED"], [60, "PICKED_UP"], [180, "IN_TRANSIT"], [600, "DELIVERED"]].freeze

  before do
    content_type :json
    @started = Time.now
  end

  after do
    next if %w[/healthz /readyz].include?(request.path_info)

    self.class.logger&.info({ method: request.request_method, path: request.path_info, status: response.status,
                              duration_ms: ((Time.now - @started) * 1000).round,
                              request_id: request.env["HTTP_X_REQUEST_ID"] }.to_json)
  end

  helpers do
    def user_id
      id = request.env["HTTP_X_USER_ID"]
      halt 401, { error: "missing X-User-Id" }.to_json if id.nil? || id.empty?
      id
    end

    def present(doc)
      speed = Float(ENV.fetch("TRACKING_SPEED", "1"))
      age = (Time.now.utc - doc[:createdAt]) * speed
      status = STAGES.select { |sec, _| age >= sec }.last[1]
      {
        orderId: doc[:orderId], carrier: doc[:carrier], trackingNumber: doc[:trackingNumber],
        method: doc[:method], status: status, createdAt: doc[:createdAt].iso8601
      }
    end
  end

  get "/healthz" do
    { status: "ok" }.to_json
  end

  get "/readyz" do
    self.class.store.ping
    { status: "ready", consumer: self.class.consumer&.status || "disabled" }.to_json
  rescue StandardError => e
    halt 503, { status: "not ready", error: e.message }.to_json
  end

  get "/shipping/quote" do
    Quote.calculate(method: params.fetch("method", "standard"), items: params.fetch("items", 1),
                    subtotal: params.fetch("subtotal", 0)).to_json
  rescue ArgumentError => e
    halt 400, { error: e.message }.to_json
  end

  get "/shipping/shipments" do
    { items: self.class.store.for_user(user_id).map { |d| present(d) } }.to_json
  end

  get "/shipping/shipments/:order_id" do
    doc = self.class.store.find(params[:order_id])
    halt 404, { error: "shipment not found" }.to_json if doc.nil? || doc[:userId] != user_id
    present(doc).to_json
  end

  error do
    e = env["sinatra.error"]
    self.class.logger&.error({ msg: "unhandled error", error: e&.message }.to_json)
    { error: "internal error" }.to_json
  end

  not_found do
    { error: "not found" }.to_json
  end
end
