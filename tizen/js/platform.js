/*
 * Samsung TV (Tizen) stand-in for the Android bridge (js/native.js of the Android app). The web code is shared with
 * the Android TV / Fire TV app, which asks U.native for downloads, folders, encrypted passwords, photos and
 * updates; here U.native is never "available", so all of that stays off and the shared code takes the same paths as
 * in a desktop browser. info() answers what the TV itself can tell: the installed version and the model.
 */
(function () {
    'use strict';

    var listeners = {};
    var info = null;

    function tvInfo() {
        var out = { tizen: typeof window.tizen !== 'undefined' };
        try {
            // The version of config.xml, which build.ps1 takes from Directory.Build.props.
            out.version = tizen.application.getCurrentApplication().appInfo.version || '';
        } catch (e) { /* not on a TV */ }
        try {
            out.model = String(webapis.productinfo.getRealModel() || webapis.productinfo.getModel() || '');
        } catch (e) { /* not on a TV, or the product API is missing */ }
        return out;
    }

    var native = U.native = {
        available: false,
        api: null,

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
            if (!info) info = tvInfo();
            return info;
        },

        /** There is no native side: every call answers its fallback. */
        call: function (method, args, fallback) { return fallback; },
        json: function (method, args, fallback) { return fallback; },
        syncSettings: function () { },
    };
})();
