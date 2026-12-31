#!/usr/bin/env node
// Checks the Android app on a real emulator or device (the debug build: only it lets the page be inspected).
// For each screen (phone 20:9 and 16:9, tablet 16:10, TV 1080p) it changes the size of the display, opens Umbra,
// and checks through the WebView's devtools that the page started, that the interface lies inside the visible part
// of the screen (bars and cutout reported by the app) and fills it: on both axes on phones, where the texts must also be
// readable and the controls big enough for a finger; on one axis on tablets and TVs, which keep the 1920×1080 layout. A screenshot of each is kept.
//
//   node tests/android/device-layout.mjs [path/to/Umbra-x.y.z-debug.apk]
//
// Needs adb (ANDROID_HOME, ANDROID_SDK_ROOT or the default SDK folder) and one device connected. Node 22 or later.
import { mkdirSync } from 'node:fs';
import { OUT, adb, sleep, requireDevice, install, launch, screenshot, evaluate, connectDevtools, disconnectDevtools } from './device.mjs';

const SCREENS = [
    { name: 'movil-20x9', size: '1080x2400', density: 420, phone: true },
    { name: 'movil-s21', size: '1080x2400', density: 450, phone: true },
    { name: 'movil-16x9', size: '1080x1920', density: 420, phone: true },
    { name: 'tablet-16x10', size: '1600x2560', density: 320 },
    { name: 'tv-1080p', size: '1920x1080', density: 320 },
];

const MEASURE = `(() => {
    const a = JSON.parse(UmbraNative.safeArea() || '{}');
    const dpr = window.devicePixelRatio || 1;
    const r = document.getElementById('root').getBoundingClientRect();
    return { w: innerWidth, h: innerHeight, dpr, area: a, scale: U.ui.scale,
             box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
             phone: U.ui.phone, layout: [U.ui.width, U.ui.height],
             small: [...document.querySelectorAll('#layers *')].filter(e => e.offsetParent && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())
                 && parseFloat(getComputedStyle(e).fontSize) * U.ui.scale < 11.9).map(e => e.className || e.tagName),
             narrow: [...document.querySelectorAll('#layers .f')].filter(e => e.offsetParent && Math.min(e.offsetWidth, e.offsetHeight) * U.ui.scale < 43.9)
                 .map(e => e.className),
             page: (document.querySelector('#layers .page') || {}).className || '' };
})()`;

// The sign-in form, with each kind of list: on a phone it must fit without scrolling.
const FORMS = `(() => [...document.querySelectorAll('.login .pill')].map((p, i) => {
    document.querySelectorAll('.login .pill')[i].click();
    const card = document.querySelector('.login-card');
    return { name: document.querySelectorAll('.login .pill')[i].textContent, over: card.scrollHeight - card.clientHeight };
}))()`;

function check(m, s) {
    const problems = [];
    const a = m.area, d = m.dpr;
    const w = Math.min(m.w, a.width / d), h = Math.min(m.h, a.height / d);
    const safe = { left: a.left / d, top: a.top / d, right: w - a.right / d, bottom: h - a.bottom / d };
    const e = 1.5;
    if (!m.page) problems.push('no se ve ninguna pantalla');
    if (m.box.left < safe.left - e) problems.push(`se sale por la izquierda (${m.box.left.toFixed(1)} < ${safe.left.toFixed(1)})`);
    if (m.box.top < safe.top - e) problems.push(`se sale por arriba (${m.box.top.toFixed(1)} < ${safe.top.toFixed(1)})`);
    if (m.box.right > safe.right + e) problems.push(`se sale por la derecha (${m.box.right.toFixed(1)} > ${safe.right.toFixed(1)})`);
    if (m.box.bottom > safe.bottom + e) problems.push(`se sale por abajo (${m.box.bottom.toFixed(1)} > ${safe.bottom.toFixed(1)})`);
    const fillsW = Math.abs((m.box.right - m.box.left) - (safe.right - safe.left)) <= 2 * e;
    const fillsH = Math.abs((m.box.bottom - m.box.top) - (safe.bottom - safe.top)) <= 2 * e;
    if (!fillsW && !fillsH) problems.push('no aprovecha la pantalla en ningún eje');
    if (m.phone !== !!s.phone) problems.push(s.phone ? 'no usa el diseño de móvil' : 'usa el diseño de móvil');
    if (s.phone) {
        if (!fillsW || !fillsH) problems.push('deja franjas sin usar');
        if (m.small.length) problems.push(`textos de menos de 12 px: ${m.small.join(', ')}`);
        if (m.narrow.length) problems.push(`controles de menos de 44 px: ${m.narrow.join(', ')}`);
    } else if (m.layout.join('x') !== '1920x1080') {
        problems.push(`diseño de ${m.layout.join('×')} en vez de 1920×1080`);
    }
    return problems;
}

async function main() {
    requireDevice();
    install(process.argv[2]);
    mkdirSync(OUT, { recursive: true });

    const failures = [];
    try {
        for (const s of SCREENS) {
            adb('shell', 'wm', 'size', s.size);
            adb('shell', 'wm', 'density', String(s.density));
            await sleep(1500);
            launch();
            let problems;
            try {
                await connectDevtools();
                // The app is locked to landscape: wait until the window has turned and stays the same (bars hide).
                let m = null, last = '';
                for (let i = 0; i < 30; i++) {
                    await sleep(500);
                    const now = await evaluate(MEASURE);
                    const key = JSON.stringify([now.w, now.h, now.area, now.box]);
                    if (now.w > now.h && key === last) { m = now; break; }
                    last = key;
                    m = now;
                }
                problems = check(m, s);
                if (s.phone) {
                    const forms = await evaluate(FORMS);
                    if (forms.length < 5) problems.push('no se ve el formulario para añadir contenido');
                    for (const f of forms.filter(x => x.over > 1)) problems.push(`«${f.name}» no cabe: sobran ${f.over} px`);
                }
                if (!(m.w > m.h)) problems.push(`la app no está en horizontal (${m.w}×${m.h})`);
                console.log(`${problems.length ? '✖' : '✔'} ${s.name}: página ${m.w}×${m.h} (×${m.dpr}), escala ${m.scale.toFixed(3)}, ` +
                    `zona oculta ${JSON.stringify({ l: m.area.left, t: m.area.top, r: m.area.right, b: m.area.bottom })}`);
            } catch (e) {
                problems = [e.message];
                console.log(`✖ ${s.name}: ${e.message}`);
            }
            screenshot(s.name);
            for (const p of problems) { console.log(`    ${p}`); failures.push(`${s.name}: ${p}`); }
        }
    } finally {
        adb('shell', 'wm', 'size', 'reset');
        adb('shell', 'wm', 'density', 'reset');
        disconnectDevtools();
    }
    console.log(`Capturas en ${OUT}`);
    if (failures.length) {
        console.error(`\n${failures.length} problema(s) en el dispositivo.`);
        process.exit(1);
    }
    console.log('\nLa interfaz cabe en todas las pantallas probadas.');
}

main().catch(e => { console.error(e); process.exit(1); });
