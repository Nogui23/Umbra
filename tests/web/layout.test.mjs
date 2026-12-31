// The interface fits every screen it runs on: TVs and tablets with the 1920×1080 layout, phones with one of their own
// that fills the screen, also with a camera cutout or a
// navigation bar over the app (Xiaomi), and it does not jump while the on-screen keyboard is open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WWW, loadApp, rootBox, settle } from './harness.mjs';

const EPS = 1.01; // pixels: the transform is rounded

/** The interface lies inside the visible part and fills it on one axis (centred on the other). */
function assertFits(box, s, label) {
    const left = s.safe.left || 0, top = s.safe.top || 0;
    const right = s.width - (s.safe.right || 0), bottom = s.height - (s.safe.bottom || 0);
    assert.ok(box.x >= left - EPS, `${label}: empieza a la izquierda de la zona visible (${box.x} < ${left})`);
    assert.ok(box.y >= top - EPS, `${label}: empieza por encima de la zona visible (${box.y} < ${top})`);
    assert.ok(box.right <= right + EPS, `${label}: se sale por la derecha (${box.right.toFixed(1)} > ${right})`);
    assert.ok(box.bottom <= bottom + EPS, `${label}: se sale por abajo (${box.bottom.toFixed(1)} > ${bottom})`);
    const fillsWidth = Math.abs(box.right - box.x - (right - left)) <= 2 * EPS;
    const fillsHeight = Math.abs(box.bottom - box.y - (bottom - top)) <= 2 * EPS;
    assert.ok(fillsWidth || fillsHeight, `${label}: no aprovecha la pantalla (${JSON.stringify(box)})`);
    // Centred on the axis it does not fill.
    if (!fillsWidth) assert.ok(Math.abs((box.x - left) - (right - box.right)) <= 2 * EPS, `${label}: no está centrada a lo ancho`);
    if (!fillsHeight) assert.ok(Math.abs((box.y - top) - (bottom - box.bottom)) <= 2 * EPS, `${label}: no está centrada a lo alto`);
}

/** Phones: no bands and texts of a readable size. TVs and tablets: the 1920×1080 layout, untouched. */
function assertLayout(app, box, s) {
    const root = app.window.document.getElementById('root'), { ui } = app.U;
    assert.equal(root.classList.contains('phone'), !!s.phone, `${s.label}: clase «phone»`);
    assert.equal(ui.phone, !!s.phone);
    if (!s.phone) {
        assert.deepEqual([ui.width, ui.height, root.style.width, root.style.height], [1920, 1080, '', ''], `${s.label}: 1920×1080`);
        return;
    }
    const w = s.width - (s.safe.left || 0) - (s.safe.right || 0), h = s.height - (s.safe.top || 0) - (s.safe.bottom || 0);
    assert.ok(Math.abs(box.right - box.x - w) <= 2 * EPS && Math.abs(box.bottom - box.y - h) <= 2 * EPS, `${s.label}: deja franjas (${JSON.stringify(box)})`);
    // The smallest text is 20 layout pixels: 12 page pixels on usual phones, a little less on the tiniest.
    assert.ok(20 * box.scale >= (h < 360 ? 10.5 : 11.9), `${s.label}: textos de ${(20 * box.scale).toFixed(1)} px`);
    assert.ok(ui.width >= 1059 && ui.height >= 599, `${s.label}: más pequeño de lo que admite phone.css (${ui.width}×${ui.height})`);
}

// Page pixels (screen pixels ÷ pixel ratio), as the WebView gives them.
const SCREENS = [
    { label: 'Fire TV / Android TV 1080p', width: 960, height: 540, dpr: 2, scale: 0.5 },
    { label: 'Android TV 1920×1080 a 1×', width: 1920, height: 1080, dpr: 1, scale: 1 },
    { label: 'TV 4K', width: 1920, height: 1080, dpr: 2, scale: 1 },
    { label: 'Tablet 16:10 (1280×800)', width: 1280, height: 800, dpr: 2 },
    { label: 'Tablet 4:3 (1024×768)', width: 1024, height: 768, dpr: 2 },
    { label: 'Tablet en pantalla dividida', width: 640, height: 800, dpr: 2 },
    { label: 'Móvil 20:9 (915×412)', width: 915, height: 412, dpr: 2.625, phone: true },
    { label: 'Móvil 19.5:9 (844×390)', width: 844, height: 390, dpr: 3, phone: true },
    { label: 'Móvil 16:9 (732×412)', width: 732, height: 412, dpr: 2.625, phone: true },
    { label: 'Móvil pequeño (640×360)', width: 640, height: 360, dpr: 2, phone: true },
    { label: 'Móvil muy pequeño (568×320)', width: 568, height: 320, dpr: 2, phone: true },
    { label: 'Caja de TV con página de 640×360', width: 640, height: 360, dpr: 2, tv: true, scale: 1 / 3 },
    { label: 'Tablet pequeña (960×600)', width: 960, height: 600, dpr: 1.33 },
    { label: 'Xiaomi con notch a la izquierda', width: 873, height: 393, dpr: 2.75, safe: { left: 32 }, phone: true },
    { label: 'Xiaomi con notch a la derecha', width: 873, height: 393, dpr: 2.75, safe: { right: 32 }, phone: true },
    { label: 'Xiaomi con barra de navegación visible', width: 873, height: 393, dpr: 2.75, safe: { right: 48 }, phone: true },
    { label: 'Móvil con barra de estado visible', width: 915, height: 412, dpr: 2.625, safe: { top: 24 }, phone: true },
    { label: 'Móvil con notch y barra de navegación', width: 915, height: 412, dpr: 2.625, safe: { left: 30, right: 48 }, phone: true },
];

for (const s of SCREENS) {
    test(`cabe en la pantalla: ${s.label}`, async () => {
        const app = await loadApp(s);
        try {
            assert.deepEqual(app.errors, []);
            const box = rootBox(app.window);
            assertFits(box, { safe: {}, ...s }, s.label);
            assertLayout(app, box, { safe: {}, ...s });
            if (s.scale) assert.ok(Math.abs(box.scale - s.scale) < 0.001, `${s.label}: escala ${box.scale}, debería ser ${s.scale}`);
            assert.ok(Math.abs(app.U.ui.scale - box.scale) < 0.0001, 'ui.scale coincide con la escala aplicada');
        } finally {
            app.close();
        }
    });
}

test('se vuelve a ajustar cuando cambia la ventana (rotación, pantalla dividida, barras)', async () => {
    const app = await loadApp({ width: 412, height: 915, dpr: 2.625 }); // aún en vertical al arrancar
    try {
        const s = { width: 915, height: 412, dpr: 2.625, safe: { left: 30, top: 0, right: 0, bottom: 0 } };
        app.setScreen(s);
        app.window.dispatchEvent(new app.window.Event('resize'));
        assertFits(rootBox(app.window), s, 'tras girar a horizontal');

        // The app reports that the navigation bar appeared (no resize of the page).
        const s2 = { ...s, safe: { ...s.safe, right: 48 } };
        app.setScreen(s2);
        app.U.native.emit('safearea', {});
        assertFits(rootBox(app.window), s2, 'con la barra de navegación');
    } finally {
        app.close();
    }
});

test('la página toma el tamaño que mide la app si el suyo aún es el de antes', async () => {
    const app = await loadApp({ width: 915, height: 412, dpr: 2.625 });
    try {
        // innerWidth still says 1200 (a moment ago), the WebView is really 915 wide.
        const native = app.window.UmbraNative.safeArea;
        app.window.UmbraNative.safeArea = () => JSON.stringify({ width: Math.round(915 * 2.625), height: Math.round(412 * 2.625), left: 0, top: 0, right: 0, bottom: 0 });
        app.setScreen({ width: 1200 });
        app.U.ui.fit();
        assertFits(rootBox(app.window), { width: 915, height: 412, safe: {} }, 'tamaño atrasado');
        app.window.UmbraNative.safeArea = native;
    } finally {
        app.close();
    }
});

test('mientras se escribe, el teclado y la barra que trae no encogen la interfaz', async () => {
    const app = await loadApp({ width: 915, height: 412, dpr: 2.625 });
    try {
        const doc = app.window.document;
        const before = rootBox(app.window);
        const input = doc.querySelector('#layers input');
        assert.ok(input, 'hay un campo de texto en la pantalla de inicio');
        input.focus();
        assert.equal(doc.activeElement, input);

        app.setScreen({ safe: { right: 48 } });
        app.U.native.emit('safearea', {});
        app.window.dispatchEvent(new app.window.Event('resize'));
        await settle(app.window, 350);
        assert.deepEqual(rootBox(app.window), before, 'la interfaz no se mueve mientras se escribe');

        // Leaving the text box applies what changed meanwhile.
        input.blur();
        await settle(app.window, 30);
        assertFits(rootBox(app.window), { width: 915, height: 412, safe: { right: 48 } }, 'al dejar de escribir');
    } finally {
        app.close();
    }
});

test('en un navegador de escritorio se ajusta a la ventana', async () => {
    const app = await loadApp({ native: false, width: 1600, height: 900, dpr: 1 });
    try {
        assertFits(rootBox(app.window), { width: 1600, height: 900, safe: {} }, 'navegador');
    } finally {
        app.close();
    }
});

test('las listas se recolocan cuando cambia el tamaño del móvil', async () => {
    const app = await loadApp({ width: 915, height: 412, dpr: 2.625 });
    try {
        const { ui } = app.U, doc = app.window.document;
        const el = doc.createElement('div');
        doc.getElementById('layers').appendChild(el);
        const list = new ui.VList(el, { rowHeight: 100, colWidth: 200, render: () => doc.createElement('div') });
        let width = 1000;
        Object.defineProperty(el, 'clientWidth', { get: () => width });
        list.setItems([1, 2, 3, 4, 5, 6]);
        assert.equal(list.nodes[4].style.left, '800px');
        // The navigation bar appears: one column less.
        width = 850;
        app.setScreen({ safe: { right: 48 } });
        app.U.native.emit('safearea', {});
        assert.equal(list.nodes[4].style.left, '0px');
        assert.equal(list.nodes[4].style.top, '100px');
    } finally {
        app.close();
    }
});

test('ningún texto del móvil queda por debajo de 12 píxeles', () => {
    const css = f => readFileSync(join(WWW, 'css', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const phone = css('phone.css');
    const sizes = text => [...text.matchAll(/font-size:\s*(\d+)px/g)].map(m => +m[1]);
    assert.ok(Math.min(...sizes(phone)) >= 20, 'phone.css usa letras de menos de 20px');
    const missing = [];
    for (const [, selectors, body] of (css('app.css') + css('android.css')).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!sizes(body).some(n => n < 20)) continue;
        for (const selector of selectors.split(',').map(x => x.trim())) {
            const last = selector.split(' ').pop();
            const fixed = [...phone.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(([, sel, rule]) =>
                sel.split(',').some(x => x.trim().split(' ').pop() === last) && (/font-size/.test(rule) || /display:\s*none/.test(rule)));
            if (!fixed) missing.push(selector);
        }
    }
    assert.deepEqual(missing, [], 'letras pequeñas sin su tamaño en phone.css');
});
