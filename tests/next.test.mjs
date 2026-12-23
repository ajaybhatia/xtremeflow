// When `xf next` says that this is a good moment for a fresh context.

import assert from 'node:assert/strict';
import test from 'node:test';
import { accept, launched } from './helpers.mjs';

const FRESH = /^a good moment to start a fresh context, unless this one is new: first post the evidence and hand-off notes, and record where to pick up \(xf set --next\)$/m;

test('next offers a fresh context between two tickets, and only there', () => {
  const r = launched();
  assert.doesNotMatch(r.ok('next'), FRESH, 'nothing accepted yet');

  accept(r, 'T-1');
  assert.match(r.ok('next'), FRESH);
  assert.doesNotMatch(r.ok('next', '--json'), /fresh context/);

  r.ok('ticket', 'set', 'T-2', 'in-progress');
  assert.doesNotMatch(r.ok('next'), FRESH, 'a ticket is in progress');
  r.ok('ticket', 'set', 'T-2', 'in-review');
  assert.doesNotMatch(r.ok('next'), FRESH, 'a ticket is in review');

  // What someone builds elsewhere is not in this context.
  r.ok('ticket', 'edit', 'T-2', '--held', 'Sam');
  assert.match(r.ok('next'), FRESH);
});

test('next offers no fresh context when nothing can start', () => {
  const r = launched();
  accept(r, 'T-1');
  r.ok('ticket', 'edit', 'T-2', '--held', 'Sam', '+', 'ticket', 'edit', 'T-3', '--held', 'Sam');
  assert.doesNotMatch(r.ok('next'), FRESH);
});

test('next offers no fresh context while a gate is open, while paused, or after the last ticket', () => {
  const r = launched();
  accept(r, 'T-1');
  r.ok('gate', 'open', 'quality', '--blocks', 'T-2', '--question', 'Go on?');
  assert.doesNotMatch(r.ok('next'), FRESH, 'a gate is open');
  r.ok('gate', 'resolve', 'G-02', '--approved', '--by', 'maintainer', '--note', 'yes');

  r.ok('set-status', 'paused', '--next', 'later');
  assert.doesNotMatch(r.ok('next'), FRESH, 'paused');
  r.ok('set-status', 'delivering');

  accept(r, 'T-2');
  assert.match(r.ok('next'), FRESH);
  accept(r, 'T-3');
  assert.doesNotMatch(r.ok('next'), FRESH, 'no work remains');
});
