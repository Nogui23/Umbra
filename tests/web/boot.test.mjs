// The page starts without errors and shows the first screen, in the app and in a desktop browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

test('la app arranca sin errores y muestra la pantalla para añadir contenido', async () => {
    const app = await loadApp();
    try {
        assert.deepEqual(app.errors, []);
        assert.ok(app.calls.includes('ready'), 'la página avisa a la app de que está lista');
        const page = app.window.document.querySelector('#layers .page.login');
        assert.ok(page, 'se muestra la pantalla de inicio de sesión');
        assert.match(page.textContent, /Añade tu contenido/);
        assert.equal(page.querySelectorAll('.pills .pill').length, 5, 'Xtream, M3U, Jellyfin, Plex y carpeta');
        assert.equal(app.U.VERSION, '9.9.9', 'la versión viene de la app');
    } finally {
        app.close();
    }
});

test('también arranca en un navegador de escritorio, sin la app', async () => {
    const app = await loadApp({ native: false, width: 1920, height: 1080 });
    try {
        assert.deepEqual(app.errors, []);
        assert.ok(app.window.document.querySelector('#layers .page'));
        assert.equal(app.U.VERSION, 'dev');
    } finally {
        app.close();
    }
});

test('el idioma cambia los textos', async () => {
    const app = await loadApp();
    try {
        const L = app.U.L;
        L.set('en');
        assert.equal(L.t('Ajustes'), 'Settings');
        assert.equal(L.t('«{0}» está bloqueada', 'Cine'), '“Cine” is locked');
        assert.equal(L.t('Un texto sin traducir'), 'Un texto sin traducir');
        L.set('es');
        assert.equal(L.t('Ajustes'), 'Ajustes');
    } finally {
        app.close();
    }
});

test('tocar el dibujo del botón de pausa pausa una sola vez', async () => {
    const app = await loadApp({ width: 915, height: 412, dpr: 2.625 });
    try {
        const { U, window } = app;
        const calls = [];
        U.native.call = (method, args, fallback) => { calls.push(method); return fallback; };
        U.player.open([{ title: 'Prueba', url: 'http://servidor/v.mkv' }], 0);
        const tap = () => window.document.querySelector('.p-play .icon path')
            .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        // The tap changes the drawing under the finger, and must not count again as a tap on the picture.
        tap();
        assert.equal(window.document.querySelector('.p-paused').classList.contains('show'), true, 'en pausa');
        tap();
        assert.equal(window.document.querySelector('.p-paused').classList.contains('show'), false, 'sigue');
        U.player.shutdown();
    } finally {
        app.close();
    }
});
