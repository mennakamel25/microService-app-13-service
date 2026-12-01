require "minitest/autorun"
require_relative "../lib/quote"

class QuoteTest < Minitest::Test
  def test_standard_price
    q = Quote.calculate(method: "standard", items: 3, subtotal: 100)
    assert_equal 70.0, q[:cost]
    assert_equal 5, q[:etaDays]
  end

  def test_express_price
    assert_equal 120.0, Quote.calculate(method: "express", items: 1)[:cost]
  end

  def test_free_standard_shipping_over_threshold
    assert_equal 0.0, Quote.calculate(method: "standard", items: 2, subtotal: 5000)[:cost]
  end

  def test_unknown_method
    assert_raises(ArgumentError) { Quote.calculate(method: "camel", items: 1) }
  end
end
