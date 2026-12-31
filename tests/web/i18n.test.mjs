// Every text of the interface has its English version (Android / Fire TV and Samsung TV), with the same {0}-style
// placeholders. A missing one would appear in Spanish in English.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { WWW, TIZEN } from './harness.mjs';

const APPS = [
    { name: 'Android / Fire TV', dir: join(WWW, 'js'), tables: ['i18n.js', 'i18n-android.js'] },
    { name: 'Samsung TV', dir: join(TIZEN, 'js'), tables: ['i18n.js', 'i18n-media.js'] },
];

function tableOf(app) {
    const context = vm.createContext({ document: { documentElement: {} } });
    context.window = context;
    vm.runInContext('var U = window.U = {};', context);
    for (const f of app.tables) vm.runInContext(readFileSync(join(app.dir, f), 'utf8'), context, { filename: f });
    return context.U.L._table;
}

// A whole literal: T('…') / L.t('…') / U.L.t('…'), closed or followed by arguments.
const USE = /(?:^|[^\w.])(?:T|L\.t|U\.L\.t)\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*[,)]/g;

function usedTexts(app) {
    const used = new Map();
    for (const f of readdirSync(app.dir).filter(n => n.endsWith('.js') && !n.startsWith('i18n'))) {
        const code = readFileSync(join(app.dir, f), 'utf8');
        for (const m of code.matchAll(USE)) {
            const raw = m[1] !== undefined ? m[1] : m[2];
            const text = vm.runInNewContext(JSON.stringify(raw).replace(/\\\\/g, '\\')); // unescape \' \n …
            if (!used.has(text)) used.set(text, f);
        }
    }
    return used;
}

const marks = s => [...new Set([...String(s).matchAll(/\{(\d+)(?::[^}]*)?\}/g)].map(m => m[1]))].sort().join(',');

for (const app of APPS) {
    test(`${app.name}: todos los textos tienen su traducción al inglés`, () => {
        const table = tableOf(app);
        const used = usedTexts(app);
        assert.ok(used.size > 100, 'no se han encontrado los textos de la interfaz');
        const missing = [...used].filter(([text]) => !Object.prototype.hasOwnProperty.call(table, text))
            .map(([text, file]) => `  ${file}: «${text}»`);
        assert.equal(missing.length, 0, `Faltan traducciones en ${app.tables.join(' / ')}:\n${missing.join('\n')}`);
    });

    test(`${app.name}: el inglés conserva los huecos {n} y no está vacío`, () => {
        const table = tableOf(app);
        const wrong = Object.entries(table).filter(([es, en]) => !String(en).trim() || marks(es) !== marks(en))
            .map(([es, en]) => `  «${es}» → «${en}»`);
        assert.equal(wrong.length, 0, `Traducciones vacías o con huecos distintos:\n${wrong.join('\n')}`);
    });
}
