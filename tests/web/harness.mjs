// Loads the real interface of the Android / Fire TV app (index.html and its scripts, in order) in jsdom, with a fake
// UmbraNative in place of the app. The window size, the pixel ratio and what the system bars or the camera cutout
// hide are set per test, as a phone, a tablet or a TV would give them.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const WWW = join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'www');
export const TIZEN = join(ROOT, 'tizen');

export const sharedCases = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'shared-cases.json'), 'utf8'));

/** The scripts of an index.html, in the order the page loads them. */
export function scriptsOf(dir) {
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    return [...html.matchAll(/<script\s+src="([^"]+)"/g)].map(m => join(dir, m[1]));
}

/**
 * screen: { width, height } in page pixels, dpr, safe: { left, top, right, bottom } in page pixels, native: false
 * for a desktop browser (no UmbraNative), tv: true for what the app says on a TV. Resolves with { window, U, errors, native, setScreen }.
 */
export async function loadApp({ width = 960, height = 540, dpr = 2, safe = {}, native = true, tv = false } = {}) {
    const html = readFileSync(join(WWW, 'index.html'), 'utf8').replace(/<script\b[^>]*><\/script>/g, '');
    const errors = [];
    const logs = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('jsdomError', e => errors.push(e.message || String(e)));
    virtualConsole.on('error', (...a) => errors.push(a.join(' ')));

    const screen = { width, height, dpr, safe: { left: 0, top: 0, right: 0, bottom: 0, ...safe } };
    const calls = [];

    const dom = new JSDOM(html, {
        url: 'https://appassets.androidplatform.net/www/index.html',
        runScripts: 'outside-only',
        pretendToBeVisual: true,
        virtualConsole,
        beforeParse(window) {
            Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => screen.width });
            Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => screen.height });
            Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => screen.dpr });
            if (!native) return;
            // What MainActivity / Bridge.kt give the page. Methods left out behave as on a device without them.
            window.UmbraNative = {
                info: () => JSON.stringify({ version: '9.9.9', sdk: 34, model: 'Prueba', fireTv: false, tv, abi: 'x86_64' }),
                ready: () => { calls.push('ready'); },
                settings: () => {},
                log: m => { logs.push(m); },
                safeArea: () => JSON.stringify({
                    // The app measures in screen pixels.
                    width: Math.round(screen.width * screen.dpr), height: Math.round(screen.height * screen.dpr),
                    left: Math.round(screen.safe.left * screen.dpr), top: Math.round(screen.safe.top * screen.dpr),
                    right: Math.round(screen.safe.right * screen.dpr), bottom: Math.round(screen.safe.bottom * screen.dpr),
                }),
                showKeyboard: () => {}, hideKeyboard: () => {}, keepScreenOn: () => {},
            };
        },
    });
    const { window } = dom;
    window.addEventListener('error', e => errors.push(e.message));

    for (const file of scriptsOf(WWW)) {
        try {
            window.eval(readFileSync(file, 'utf8') + '\n//# sourceURL=' + file);
        } catch (e) {
            errors.push(`${file}: ${e && e.stack || e}`);
        }
    }
    await settle(window);

    return {
        window,
        U: window.U,
        errors,
        logs,
        calls,
        /** Changes the screen as rotating, a bar appearing or split screen would, and tells the page. */
        setScreen(next) {
            Object.assign(screen, next, { safe: { ...screen.safe, ...(next.safe || {}) } });
        },
        close() { window.close(); },
    };
}

/** Lets timers and promises of the page run. */
export function settle(window, ms = 30) {
    return new Promise(resolve => window.setTimeout(resolve, ms));
}

/** { x, y, scale, right, bottom } of #root from its transform and the size of the layout (only phones set one). */
export function rootBox(window) {
    const { style } = window.document.getElementById('root');
    const t = style.transform || '';
    const w = parseFloat(style.width) || 1920, h = parseFloat(style.height) || 1080;
    const tr = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(t);
    const sc = /scale\(([-\d.]+)\)/.exec(t);
    const x = tr ? +tr[1] : 0, y = tr ? +tr[2] : 0, scale = sc ? +sc[1] : 1;
    return { x, y, scale, right: x + w * scale, bottom: y + h * scale };
}
