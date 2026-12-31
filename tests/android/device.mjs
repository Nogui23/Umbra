// Helpers for the checks on an Android emulator or device: adb, and the devtools of Umbra's WebView (only the debug
// build allows them) to run code in the page of the real app.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OUT = join(ROOT, 'tests', 'android', 'out');
export const PKG = 'io.github.nogui23.umbra';
const PORT = 9339;

function findAdb() {
    const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
    const homes = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
        process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
        process.env.HOME && join(process.env.HOME, 'Android', 'Sdk')].filter(Boolean);
    for (const h of homes) {
        const p = join(h, 'platform-tools', exe);
        if (existsSync(p)) return p;
    }
    return 'adb';
}

const ADB = findAdb();
export const adb = (...args) => execFileSync(ADB, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const adbRaw = (...args) => execFileSync(ADB, args, { maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Stops with exit code 2 when there is no device. */
export function requireDevice() {
    const devices = adb('devices').split('\n').slice(1).filter(l => /\tdevice$/.test(l));
    if (devices.length === 0) {
        console.error('No hay ningún dispositivo ni emulador Android conectado (adb devices).');
        process.exit(2);
    }
    return devices.map(l => l.split('\t')[0]);
}

export function isEmulator() {
    return adb('shell', 'getprop', 'ro.kernel.qemu') === '1' || /^emulator-/.test(adb('get-serialno'));
}

export function defaultApk() {
    const dir = join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'debug');
    const apk = existsSync(dir) && readdirSync(dir).find(f => f.endsWith('-debug.apk'));
    return apk ? join(dir, apk) : null;
}

export function install(apk = defaultApk()) {
    if (!apk) return;
    console.log(`Instalando ${apk}`);
    adb('install', '-r', apk);
}

export function launch() {
    adb('shell', 'am', 'force-stop', PKG);
    adb('shell', 'am', 'start', '-n', `${PKG}/.MainActivity`);
}

export function screenshot(name) {
    try { writeFileSync(join(OUT, `${name}.png`), adbRaw('exec-out', 'screencap', '-p')); } catch { /* no screenshot */ }
}

/**
 * Runs an expression in Umbra's page and returns its value (a promise is awaited). Exceptions come back as an
 * error with the page's message only, never the expression (it may carry a password).
 */
export async function evaluate(expression, timeoutMs = 120000) {
    const res = await fetch(`http://127.0.0.1:${PORT}/json`);
    const page = (await res.json()).find(p => p.type === 'page' && /appassets/.test(p.url));
    if (!page) throw new Error('la página de Umbra no aparece en devtools');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('devtools no responde')); });
    try {
        return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`la página no contesta en ${timeoutMs / 1000} s`)), timeoutMs);
            ws.onmessage = m => {
                const r = JSON.parse(m.data);
                if (r.id !== 1) return;
                clearTimeout(timer);
                const ex = r.result && r.result.exceptionDetails;
                if (ex) reject(new Error((ex.exception && ex.exception.description || ex.text || 'error').split('\n')[0]));
                else resolve(r.result.result.value);
            };
            ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
        });
    } finally {
        ws.close();
    }
}

/** Waits until the page of the app has started (devtools reachable and a screen shown). */
export async function connectDevtools() {
    for (let i = 0; i < 40; i++) {
        const sock = (adb('shell', 'cat', '/proc/net/unix').match(/webview_devtools_remote_\d+/) || [])[0];
        if (sock) {
            adb('forward', `tcp:${PORT}`, `localabstract:${sock}`);
            try {
                if (await evaluate('!!(window.U && U.ui && document.querySelector("#layers .page"))', 5000)) return;
            } catch { /* still starting */ }
        }
        await sleep(750);
    }
    throw new Error('Umbra no ha arrancado (¿es la versión debug?)');
}

export function disconnectDevtools() {
    try { adb('forward', '--remove', `tcp:${PORT}`); } catch { /* already gone */ }
}
