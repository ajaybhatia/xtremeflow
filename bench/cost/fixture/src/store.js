import fs from 'node:fs';

const file = () => process.env.SHELF_FILE || 'stock.json';

export function load() {
  return fs.existsSync(file()) ? JSON.parse(fs.readFileSync(file(), 'utf8')) : [];
}

export function save(items) {
  fs.writeFileSync(file(), JSON.stringify(items, null, 2) + '\n');
}

export function add(items, { sku, name, qty, price }) {
  if (!sku) throw new Error('a sku is needed');
  if (items.some((item) => item.sku === sku)) throw new Error(`${sku} is already in stock`);
  if (!Number.isInteger(qty) || qty < 0) throw new Error(`${sku}: qty must be a whole number, 0 or more`);
  if (!Number.isFinite(price) || price < 0) throw new Error(`${sku}: price must be a number, 0 or more`);
  items.push({ sku, name, qty, price });
  return items;
}

export function remove(items, sku) {
  const at = items.findIndex((item) => item.sku === sku);
  if (at < 0) throw new Error(`${sku} is not in stock`);
  items.splice(at, 1);
  return items;
}
