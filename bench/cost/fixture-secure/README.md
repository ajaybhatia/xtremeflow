# orderdesk

A small order API. `createServer(db)` in `src/server.js` returns a Node HTTP server.
Customers sign in with a bearer token. Admins can see every customer.

- `GET /api/users/:id/profile`
- `GET /api/users/:id/orders`
