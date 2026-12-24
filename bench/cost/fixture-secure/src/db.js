export const createDb = () => ({
  users: [
    { id: '1', name: 'Ada', role: 'customer', token: 'tok-ada', passwordHash: 'x1' },
    { id: '2', name: 'Grace', role: 'customer', token: 'tok-grace', passwordHash: 'x2' },
    { id: '9', name: 'Root', role: 'admin', token: 'tok-root', passwordHash: 'x9' },
  ],
  orders: [
    { id: 'o1', userId: '1', item: 'Keyboard', qty: 1, total: 49.5, created: '2026-01-04', cost: 20, internalNote: 'slow payer' },
    { id: 'o2', userId: '2', item: 'Monitor', qty: 2, total: 398, created: '2026-02-11', cost: 250, internalNote: '' },
  ],
});
