// tests/fixtures/shared-cases.json: the Android / Fire TV app must answer like Umbra for Windows
// (tests/Umbra.Core.Tests/SharedCasesTests.cs reads the same file), so an account or a playlist behaves the same.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, sharedCases } from './harness.mjs';

let app, U;
before(async () => { app = await loadApp(); U = app.U; });
after(() => app.close());

const plain = v => JSON.parse(JSON.stringify(v)); // objects of the page's window → plain objects

test('dirección del servidor Xtream', () => {
    for (const c of sharedCases.normalizeServer) {
        assert.equal(U.XtreamSource.normalizeServer(c.in), c.out, `«${c.in}»`);
    }
});

test('enlaces get.php de Xtream', () => {
    for (const c of sharedCases.parseXtreamUrl) {
        assert.deepEqual(plain(U.XtreamSource.parseXtreamUrl(c.in)), c.out, `«${c.in}»`);
    }
});

test('listas M3U', () => {
    const m3u = sharedCases.m3u;
    const entries = [];
    const header = U.parseM3u(m3u.text, e => entries.push(e));
    for (const [k, v] of Object.entries(m3u.header)) assert.equal(header[k], v, `cabecera ${k}`);
    assert.equal(entries.length, m3u.entries.length);
    m3u.entries.forEach((want, i) => {
        const got = entries[i];
        const attr = k => (got.attrs[k] || '').trim();
        assert.deepEqual(
            { name: got.name, url: got.url, group: attr('group-title'), tvgId: attr('tvg-id'), logo: attr('tvg-logo') },
            want, `entrada ${i + 1}`);
    });
});

test('una lista M3U con BOM se lee igual', () => {
    const entries = [];
    const header = U.parseM3u('﻿' + sharedCases.m3u.text, e => entries.push(e));
    assert.equal(header['url-tvg'], sharedCases.m3u.header['url-tvg']);
    assert.equal(entries.length, sharedCases.m3u.entries.length);
});

test('nombres de canal para la guía', () => {
    for (const c of sharedCases.channelName) assert.equal(U.XmltvEpg.normalizeName(c.in), c.out, `«${c.in}»`);
});

test('versiones de las actualizaciones', () => {
    for (const c of sharedCases.version) assert.deepEqual(plain(U.updates.parseVersion(c.in)), c.out, `«${c.in}»`);
    assert.equal(U.updates.newer([1, 10, 0], [1, 9, 9]), true);
    assert.equal(U.updates.newer([1, 3, 1], [1, 3, 1]), false);
});
