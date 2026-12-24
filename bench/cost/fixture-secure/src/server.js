import http from 'node:http';

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const authenticate = (db, req) => {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  return scheme === 'Bearer' && token ? db.users.find((u) => u.token === token) : undefined;
};

export function createServer(db) {
  return http.createServer((req, res) => {
    const user = authenticate(db, req);
    if (!user) return send(res, 401, { error: 'sign in' });
    const { pathname } = new URL(req.url, 'http://localhost');
    const match = pathname.match(/^\/api\/users\/([^/]+)\/(profile|orders)$/);
    if (req.method !== 'GET' || !match) return send(res, 404, { error: 'not found' });
    const [, id, resource] = match;
    if (user.id !== id && user.role !== 'admin') return send(res, 403, { error: 'forbidden' });
    const owner = db.users.find((u) => u.id === id);
    if (!owner) return send(res, 404, { error: 'not found' });
    if (resource === 'profile') return send(res, 200, { id: owner.id, name: owner.name });
    const orders = db.orders.filter((o) => o.userId === id);
    return send(res, 200, orders.map(({ id: orderId, item, qty, total, created }) => ({ id: orderId, item, qty, total, created })));
  });
}
