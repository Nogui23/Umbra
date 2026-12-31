// Old Fire TV sticks and Samsung TVs (Tizen 5) run the interface in Chromium 63: the scripts must stay within
// ES2017 (no optional chaining, no object spread, no named regex groups, no catch without binding…).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'acorn';
import { ROOT, WWW, TIZEN } from './harness.mjs';

const DIRS = [join(WWW, 'js'), join(TIZEN, 'js')];

for (const dir of DIRS) {
    for (const name of readdirSync(dir).filter(n => n.endsWith('.js'))) {
        const file = join(dir, name);
        test(`ES2017 (Chromium 63): ${relative(ROOT, file).replace(/\\/g, '/')}`, () => {
            const code = readFileSync(file, 'utf8');
            try {
                parse(code, { ecmaVersion: 2017, sourceType: 'script', locations: true });
            } catch (e) {
                const line = e.loc ? code.split('\n')[e.loc.line - 1].trim() : '';
                assert.fail(`${e.message}\n    ${line}\n  Las teles antiguas no entienden esta sintaxis: escríbelo en ES2017.`);
            }
        });
    }
}
