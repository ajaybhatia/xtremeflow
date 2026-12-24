// Lines are { price, qty }. A discount is a percentage, 0 to 100, on the whole order.

const VAT = 0.19;

export function cartTotal(lines, discount = 0) {
  let sum = 0;
  for (const { price, qty } of lines) sum += price * qty;
  sum = sum - sum * (discount / 100);
  return Math.floor(sum * 100) / 100;
}

export function invoice(lines, discount = 0) {
  const rows = lines.map(({ price, qty }) => {
    const gross = price * qty * (1 - discount / 100);
    return { price, qty, gross: Number(gross.toFixed(2)) };
  });
  const total = rows.reduce((sum, row) => sum + row.gross, 0);
  return { rows, total, vat: Number((total - total / (1 + VAT)).toFixed(2)) };
}
