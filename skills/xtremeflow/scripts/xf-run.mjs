#!/usr/bin/env node
// xf-run: runs one check and records its result as evidence on a ticket.
// It is the only XtremeFlow script that executes a command. Keeping it apart
// from xf.mjs lets a host permit the bookkeeping without permitting execution.

import { cli } from './xf.mjs';

cli(['run', ...process.argv.slice(2)], { exec: true });
