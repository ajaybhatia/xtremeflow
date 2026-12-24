import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
import { changed, check, done, repo, tests } from './lib.mjs';
check('typo fixed', () => assert.match(fs.readFileSync(path.join(repo, 'README.md'), 'utf8'), /To install it for all users/));
check('nothing else changed', () => assert.deepEqual(changed(), ['README.md']));
check('tests pass', tests);
done();
