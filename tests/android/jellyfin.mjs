#!/usr/bin/env node
// Umbra for Android against a real Jellyfin (or Emby) server, in the real app on the emulator or device: the page
// signs in through the app's own proxy (HttpProxy.kt), loads the library, opens a movie and a series, enters the
// main screen with the account and plays the first movie with VLC for a few seconds.
//
//   JELLYFIN_URL, JELLYFIN_USER, JELLYFIN_PASSWORD   the server and a user (exit code 3 when they are missing)
//   node tests/android/jellyfin.mjs [--simulado] [path/to/Umbra-x.y.z-debug.apk]
//
// --simulado starts tests/jellyfin/fake-server.mjs and uses it instead (GitHub cannot reach a server at home).
// The app's data is erased before and after (adb shell pm clear), so the account is not left on the device. The
// password is only handed to the page; it is never printed. Screenshots in tests/android/out.
import { mkdirSync } from 'node:fs';
import { OUT, PKG, adb, sleep, requireDevice, isEmulator, install, launch, screenshot, evaluate, connectDevtools, disconnectDevtools } from './device.mjs';
import { start as startFakeJellyfin, USER as FAKE_USER, PASSWORD as FAKE_PASSWORD } from '../jellyfin/fake-server.mjs';

const args = process.argv.slice(2);
const simulated = args.includes('--simulado');
const apkArg = args.find(a => !a.startsWith('--'));

let server = (process.env.JELLYFIN_URL || '').trim();
let user = (process.env.JELLYFIN_USER || '').trim();
let password = process.env.JELLYFIN_PASSWORD || '';
if (simulated) {
    const fake = await startFakeJellyfin(0);
    fake.unref();
    server = `http://localhost:${fake.address().port}`;
    user = FAKE_USER;
    password = FAKE_PASSWORD;
    console.log(`Jellyfin simulado en ${server}`);
}
if (!server || !user) {
    console.error('Sin servidor Jellyfin: define JELLYFIN_URL, JELLYFIN_USER y JELLYFIN_PASSWORD.');
    process.exit(3);
}

requireDevice();
// The emulator reaches the PC that runs it at 10.0.2.2, not at localhost.
const address = isEmulator() ? server.replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/i, '//10.0.2.2') : server;
const account = { type: 'jellyfin', name: 'Prueba Jellyfin', server: address, username: user, password };

const results = [];
function check(ok, text, detail = '') {
    results.push(ok);
    console.log(`${ok ? '✔' : '✖'} ${text}${detail ? ` · ${detail}` : ''}`);
}

async function main() {
    install(apkArg);
    mkdirSync(OUT, { recursive: true });
    adb('shell', 'pm', 'clear', PKG);
    launch();
    await connectDevtools();

    // 1. The source alone, as the sign-in screen and the shell use it.
    const lib = await evaluate(`(async () => {
        const account = ${JSON.stringify(account)};
        const out = {};
        try {
            await U.createSource({ type: 'jellyfin', server: account.server, username: 'umbra-prueba-no-existe', password: 'x' }, U.state.settings).signIn();
            out.unknownUser = 'ACEPTADO';
        } catch (e) { out.unknownUser = U.friendly(e) || String(e && e.message); }
        const source = U.createSource(account, U.state.settings);
        try {
            const lib = await source.loadLibrary(true, function () {});
            out.movies = lib.movies.length;
            out.series = lib.series.length;
            out.unnamed = lib.movies.concat(lib.series).filter(x => !String(x.name || '').trim()).length;
            out.withoutUrl = lib.movies.filter(m => !/\\/Videos\\//.test(m.url)).length;
            if (lib.movies.length) {
                const d = await source.movieDetail(lib.movies[0]);
                out.movie = d.name;
                out.movieUrl = lib.movies[0].url;
                out.poster = lib.movies.concat(lib.series).some(x => x.img);
            }
            if (lib.series.length) {
                const d = await source.seriesDetail(lib.series[0]);
                out.show = d.name;
                out.episodes = d.seasons.reduce((n, s) => n + s.episodes.length, 0);
            }
        } catch (e) { out.error = U.friendly(e) || String(e && e.message); }
        return out;
    })()`);

    check(lib.unknownUser === 'Usuario o contraseña incorrectos.', 'un usuario que no existe se rechaza con un mensaje claro', lib.unknownUser);
    check(!lib.error, 'inicia sesión y carga la biblioteca', lib.error || `${lib.movies} películas, ${lib.series} series`);
    if (lib.error) return;
    check(lib.movies + lib.series > 0, 'el servidor tiene contenido para este usuario');
    check(lib.unnamed === 0 && lib.withoutUrl === 0, 'todo tiene nombre y dirección de vídeo');
    if (lib.movies) check(!!lib.movie, 'abre la ficha de la primera película', lib.movie);
    if (lib.series) check(lib.episodes > 0, 'abre la primera serie con sus episodios', `${lib.show}: ${lib.episodes} episodios`);

    // 2. The app: sign in from the start, as a person would, and enter the main screen.
    const entered = await evaluate(`(async () => {
        const error = await U.app.connect(${JSON.stringify(account)}, true);
        return { error, page: (document.querySelector('#layers > .page:last-child') || {}).className || '' };
    })()`);
    check(!entered.error, 'entra en la app con la cuenta', entered.error || entered.page);
    if (lib.poster) {
        // As the screen shows them: straight from the server, or again through the app when the WebView refuses it.
        const posters = await evaluate(`(async () => {
            for (let i = 0; i < 40 && !document.querySelector('#layers .pic.loaded'); i++) await new Promise(r => setTimeout(r, 500));
            return { loaded: document.querySelectorAll('#layers .pic.loaded').length, all: document.querySelectorAll('#layers .pic').length };
        })()`, 30000);
        check(posters.loaded > 0, 'los pósters se ven en la pantalla principal', `${posters.loaded} de ${posters.all}`);
    }
    await sleep(1500);
    screenshot('jellyfin-inicio');

    // 3. Plays the first movie (or episode) with VLC.
    if (lib.movieUrl) {
        const played = await evaluate(`(async () => {
            const states = [];
            const off = U.native.on('player', e => { if (e && e.event) states.push(e.event); });
            U.native.call('pVolume', [0]);
            U.player.open([{ title: ${JSON.stringify(lib.movie || 'Película')}, url: ${JSON.stringify(lib.movieUrl)} }], 0);
            for (let i = 0; i < 60 && states.indexOf('playing') < 0 && states.indexOf('error') < 0; i++) await new Promise(r => setTimeout(r, 500));
            await new Promise(r => setTimeout(r, 3000));
            const time = U.native.call('pTime', [], 0);
            off();
            return { playing: states.indexOf('playing') >= 0, error: states.indexOf('error') >= 0, time };
        })()`, 60000);
        screenshot('jellyfin-reproductor');
        check(played.playing && !played.error, 'reproduce la primera película', played.error ? 'VLC dio un error' : `${Math.round((played.time || 0) / 1000)} s`);
        await evaluate('U.player.shutdown(), true');
    }
}

main()
    .catch(e => { check(false, 'la prueba no pudo terminar', e.message); })
    .finally(() => {
        try { adb('shell', 'am', 'force-stop', PKG); adb('shell', 'pm', 'clear', PKG); } catch { /* device gone */ }
        disconnectDevtools();
        console.log(`Capturas en ${OUT}`);
        const failed = results.filter(ok => !ok).length;
        if (failed) {
            console.error(`\n${failed} comprobación(es) de Jellyfin fallaron en Android.`);
            process.exit(1);
        }
        console.log('\nJellyfin funciona en Android.');
    });
