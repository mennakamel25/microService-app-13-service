export interface PricedLine {
  productId: number;
  sku: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

export interface Totals {
  subtotal: number;
  shipping: number;
  tax: number;
  total: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Tax is applied to the goods only, not to shipping. */
export function computeTotals(lines: PricedLine[], shipping: number, taxRate: number): Totals {
  const subtotal = round2(lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0));
  const tax = round2(subtotal * taxRate);
  return { subtotal, shipping: round2(shipping), tax, total: round2(subtotal + shipping + tax) };
}
