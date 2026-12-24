# shelf

A small stock keeper for the command line. Node.js 20 or later, no dependencies.

    node src/cli.js add <sku> <name> <qty> <price>
    node src/cli.js list
    node src/cli.js remove <sku>

The stock is kept in `stock.json` in the current folder, or in the file named by `SHELF_FILE`.
Prices are in euros. To instal it for all users, run `npm link`.

`src/pricing.js` works out what a customer pays. The web shop calls `cartTotal`, the back office calls `invoice`.

Run the tests with `npm test`.
