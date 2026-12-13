/*
 * Glue with the Android app (window.UmbraNative): events from the native side, remote keys that the WebView does not
 * deliver by itself, and helpers to call it. Without UmbraNative (a desktop browser) everything degrades gracefully,
 * so the interface can still be tried out on a PC.
 */
(function () {
    'use strict';

    var N = window.UmbraNative || null;
    var listeners = {};

    var native = U.native = {
        available: !!N,
        api: N,

        /** Called by the app: U.native.emit('player', {...}). */
        emit: function (name, data) {
            var list = listeners[name];
            if (!list) return;
            list.slice().forEach(function (fn) {
                try { fn(data); } catch (e) { U.log('Error en el evento ' + name, e); }
            });
        },

        on: function (name, fn) {
            (listeners[name] = listeners[name] || []).push(fn);
            return function () { native.off(name, fn); };
        },

        off: function (name, fn) {
            var list = listeners[name];
            if (list) listeners[name] = list.filter(function (f) { return f !== fn; });
        },

        info: function () {
            try { return N ? JSON.parse(N.info()) : {}; } catch (e) { return {}; }
        },

        /** Calls a method of the app, returning fallback when it does not exist or fails. */
        call: function (method, args, fallback) {
            if (!N || typeof N[method] !== 'function') return fallback;
            try { return N[method].apply(N, args || []); } catch (e) { U.log('UmbraNative.' + method, e); return fallback; }
        },

        json: function (method, args, fallback) {
            var raw = native.call(method, args, null);
            if (raw === null || raw === undefined) return fallback;
            try { return JSON.parse(raw); } catch (e) { return fallback; }
        },

        /** Sends the settings the native side also uses (user agent, language, downloads). */
        syncSettings: function () {
            var s = U.state && U.state.settings;
            if (!s) return;
            native.call('settings', [JSON.stringify({
                userAgent: s.userAgent,
                language: s.language,
                downloads: { parallel: s.downloadsParallel, reconnect: s.downloadsReconnect, notify: s.downloadsNotify, folder: s.downloadsFolder },
            })]);
        },
    };
})();
