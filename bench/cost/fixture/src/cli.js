#!/usr/bin/env node
import { add, load, remove, save } from './store.js';

const [command, ...args] = process.argv.slice(2);

const commands = {
  add([sku, name, qty, price]) {
    save(add(load(), { sku, name, qty: Number(qty), price: Number(price) }));
    console.log(`added ${sku}`);
  },
  list() {
    for (const { sku, name, qty, price } of load()) console.log(`${sku}\t${name}\t${qty}\t${price.toFixed(2)}`);
  },
  remove([sku]) {
    save(remove(load(), sku));
    console.log(`removed ${sku}`);
  },
};

try {
  if (!commands[command]) throw new Error(`usage: shelf <${Object.keys(commands).join('|')}>`);
  commands[command](args);
} catch (error) {
  console.error(`shelf: ${error.message}`);
  process.exitCode = 1;
}
