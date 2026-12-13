/*
 * Umbra for Samsung TV (Tizen 5.0 and later, Chromium 63). Shares its web code with the Android TV / Fire TV app
 * (android/app/src/main/assets/www): plain scripts, ES2017 only (no optional chaining, no object spread, no named
 * regex groups, no catch without binding).
 */
var U = window.U || (window.U = {});

(function () {
    'use strict';

    // ----- Errors -----

    /** An error whose message can be shown to the user as is. */
    function SourceError(message) {
        this.name = 'SourceError';
        this.message = message;
    }
    SourceError.prototype = Object.create(Error.prototype);
    U.SourceError = SourceError;

    U.friendly = function (err) {
        if (!err) return '';
        return err.message || String(err);
    };

    // ----- Text and lenient JSON helpers -----

    var util = U.util = {};

    util.pad2 = function (n) { return (n < 10 ? '0' : '') + n; };

    /** Lower case without accents, for searching. */
    util.fold = function (s) {
        return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    };

    util.firstNonEmpty = function () {
        for (var i = 0; i < arguments.length; i++) {
            var v = arguments[i];
            if (v !== null && v !== undefined && String(v).trim().length > 0) return String(v).trim();
        }
        return '';
    };

    /** Stable 12-character id from a text (not cryptographic). */
    util.shortHash = function (s) {
        var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (var i = 0; i < s.length; i++) {
            var ch = s.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761);
            h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        var hex = ('00000000' + (h2 >>> 0).toString(16)).slice(-8) + ('00000000' + (h1 >>> 0).toString(16)).slice(-8);
        return hex.slice(0, 12);
    };

    /** Xtream panels mix strings, numbers, nulls and booleans for the same field. */
    util.str = function (o, name) {
        if (!o || typeof o !== 'object') return '';
        var v = o[name];
        if (typeof v === 'string') return v;
        if (typeof v === 'number') return String(v);
        if (v === true) return '1';
        if (v === false) return '0';
        return '';
    };

    util.num = function (o, name) {
        var n = parseFloat(util.str(o, name).replace(',', '.'));
        return isFinite(n) ? n : 0;
    };

    util.int = function (o, name) { return Math.trunc(util.num(o, name)); };

    util.bool = function (o, name) {
        var s = util.str(o, name);
        return s === '1' || s.toLowerCase() === 'true';
    };

    util.obj = function (o, name) {
        var v = o && typeof o === 'object' ? o[name] : null;
        return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    };

    util.arr = function (v) { return Array.isArray(v) ? v : []; };

    /** A string field that may also arrive as an array of strings. */
    util.firstStr = function (o, name) {
        var v = o && typeof o === 'object' ? o[name] : null;
        if (Array.isArray(v)) {
            for (var i = 0; i < v.length; i++) {
                if (typeof v[i] === 'string' && v[i].length > 0) return v[i];
            }
            return '';
        }
        return util.str(o, name);
    };

    util.hostOf = function (url) {
        var m = /^[a-z][a-z0-9+.\-]*:\/\/([^\/?#]+)/i.exec(String(url || '').trim());
        return m ? m[1] : String(url || '');
    };

    /** 1:02:03 or 2:03 */
    util.clock = function (ms) {
        if (!(ms > 0)) ms = 0;
        var s = Math.floor(ms / 1000);
        var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
        return h > 0 ? h + ':' + util.pad2(m) + ':' + util.pad2(sec) : m + ':' + util.pad2(sec);
    };

    /** HH:mm of a timestamp in local time. */
    util.hm = function (ms) {
        var d = new Date(ms);
        return util.pad2(d.getHours()) + ':' + util.pad2(d.getMinutes());
    };

    util.dateTime = function (ms) {
        var d = new Date(ms);
        return util.pad2(d.getDate()) + '/' + util.pad2(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + util.hm(ms);
    };

    util.startOfDay = function (ms) {
        var d = new Date(ms);
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    };

    /** "yyyy-MM-dd HH:mm:ss" as written by the server, read as local time. Returns 0 when it does not match. */
    util.parseServerTime = function (s) {
        var m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(s || ''));
        if (!m) return 0;
        return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
    };

    util.debounce = function (fn, ms) {
        var timer = 0;
        var run = function () {
            var args = arguments;
            clearTimeout(timer);
            timer = setTimeout(function () { fn.apply(null, args); }, ms);
        };
        run.cancel = function () { clearTimeout(timer); };
        return run;
    };

    U.log = function (message, err) {
        try {
            if (window.console) console.log('[Umbra] ' + message + (err ? ' :: ' + U.friendly(err) : ''));
        } catch (e) { /* logging must never break the app */ }
    };

    // ----- Track languages (preferred audio and subtitles) -----

    var LANG_CODES = {
        spa: 'es', esp: 'es', eng: 'en', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', por: 'pt', cat: 'ca',
        glg: 'gl', baq: 'eu', eus: 'eu', dut: 'nl', nld: 'nl', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', rus: 'ru',
        ara: 'ar', tur: 'tr', pol: 'pl', swe: 'sv', nor: 'no', dan: 'da', fin: 'fi', gre: 'el', ell: 'el', heb: 'he',
        hin: 'hi', rum: 'ro', ron: 'ro', hun: 'hu', cze: 'cs', ces: 'cs', ukr: 'uk', lat: 'la', vos: 'vo',
    };
    var LANG_NAMES = {
        'español': 'es', castellano: 'es', spanish: 'es', 'inglés': 'en', ingles: 'en', english: 'en',
        'francés': 'fr', french: 'fr', 'français': 'fr', 'alemán': 'de', german: 'de', deutsch: 'de',
        italiano: 'it', italian: 'it', 'portugués': 'pt', portuguese: 'pt', 'português': 'pt', 'català': 'ca',
        catalan: 'ca', 'catalán': 'ca', japanese: 'ja', 'japonés': 'ja', latino: 'es-la',
    };
    var LANG_LABELS = { es: 'Español', en: 'English', fr: 'Français', de: 'Deutsch', it: 'Italiano', pt: 'Português', ca: 'Català', ja: '日本語', 'es-la': 'Latino' };

    /**
     * One key per language from what the TV says about a track («spa», «es», «es-ES», «Español»…), so the language
     * chosen once can be found again in the next video. Empty when there is nothing to go by.
     */
    U.trackLang = function (raw) {
        var t = String(raw || '').trim().toLowerCase();
        if (!t) return '';
        if (LANG_NAMES[t]) return LANG_NAMES[t];
        var head = t.split(/[-_ ]/)[0];
        if (head.length === 2) return head;
        if (LANG_CODES[head]) return LANG_CODES[head];
        return LANG_NAMES[head] || t;
    };

    /** How a language key is shown in Settings. */
    U.trackLangLabel = function (key) { return LANG_LABELS[key] || String(key).toUpperCase(); };

    // «Forzados», «Forced», «Forcés», «Forzati», «Forçadas», «Erzwungen»: the usual names of a forced track.
    var FORCED = /(^|[^a-zà-ÿ])(forzad[oa]s?|forced|forc[ée]e?s?|forzat[aeio]|for[çc]ad[oa]s?|erzwungen)($|[^a-zà-ÿ])/i;

    /**
     * Whether a subtitle track is a forced one: only the lines in a language other than the audio's (a sign, a
     * character speaking another language). The player does not say it, but the name of the track does.
     */
    U.isForcedTrack = function (track) { return !!track && FORCED.test(String(track.name || track.label || '')); };

    /**
     * The forced subtitle track to show with an audio language: the one in that language, or the only forced one
     * when the languages are not known. Null when the video has none.
     */
    U.pickForcedTrack = function (subtitles, audioLang) {
        var forced = (subtitles || []).filter(U.isForcedTrack);
        if (forced.length === 0) return null;
        if (audioLang) {
            var same = forced.filter(function (t) { return t.lang === audioLang; })[0];
            if (same) return same;
        }
        return forced.length === 1 && (!audioLang || !forced[0].lang) ? forced[0] : null;
    };

    // ----- Small persistent values (settings, accounts, favourites) -----

    U.store = {
        get: function (key, fallback) {
            try {
                var raw = localStorage.getItem('umbra.' + key);
                return raw === null ? fallback : JSON.parse(raw);
            } catch (e) {
                return fallback;
            }
        },
        set: function (key, value) {
            try {
                localStorage.setItem('umbra.' + key, JSON.stringify(value));
            } catch (e) {
                U.log('No se pudo guardar ' + key, e);
            }
        },
        remove: function (key) {
            try { localStorage.removeItem('umbra.' + key); } catch (e) { /* nothing to remove */ }
        },
        /** Keys stored under a prefix (without the «umbra.» part). */
        keys: function (prefix) {
            var out = [];
            try {
                for (var i = 0; i < localStorage.length; i++) {
                    var k = localStorage.key(i);
                    if (k && k.indexOf('umbra.' + prefix) === 0) out.push(k.slice(6));
                }
            } catch (e) { /* storage not available */ }
            return out;
        },
    };

    // ----- Large cached content (channel and movie lists), in IndexedDB -----

    var dbPromise = null;

    function openDb() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise(function (resolve) {
            try {
                var req = indexedDB.open('umbra', 1);
                req.onupgradeneeded = function () { req.result.createObjectStore('cache'); };
                req.onsuccess = function () { resolve(req.result); };
                req.onerror = function () { resolve(null); };
                req.onblocked = function () { resolve(null); };
            } catch (e) {
                resolve(null);
            }
        });
        return dbPromise;
    }

    function dbRun(mode, work) {
        return openDb().then(function (db) {
            if (!db) return undefined;
            return new Promise(function (resolve) {
                try {
                    var tx = db.transaction('cache', mode);
                    var req = work(tx.objectStore('cache'));
                    tx.oncomplete = function () { resolve(req ? req.result : undefined); };
                    tx.onerror = tx.onabort = function () { resolve(undefined); };
                } catch (e) {
                    resolve(undefined);
                }
            });
        });
    }

    /** Never rejects: a cache that cannot be used behaves as an empty one. */
    U.cache = {
        get: function (key) { return dbRun('readonly', function (s) { return s.get(key); }); },
        put: function (key, value) { return dbRun('readwrite', function (s) { return s.put(value, key); }); },
        remove: function (key) { return dbRun('readwrite', function (s) { return s.delete(key); }); },
        removePrefix: function (prefix) {
            return dbRun('readwrite', function (s) {
                return s.delete(IDBKeyRange.bound(prefix, prefix + '￿'));
            });
        },
        clear: function () { return dbRun('readwrite', function (s) { return s.clear(); }); },
    };

    // ----- HTTP -----

    function b64url(text) {
        var bin = unescape(encodeURIComponent(text));
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
    }

    /**
     * Address that makes the request. In the Android app every request goes through the app's own proxy
     * (/proxy?u=…), which has the same origin as the page: servers do not need to allow CORS, gzip guides are
     * unpacked and https → http redirects are followed. On a Samsung TV (config.xml allows every origin, so CORS does
     * not apply to the installed app) and in a desktop browser the request goes straight out.
     */
    function proxied(url, o) {
        if (!U.native || !U.native.available) return url;
        var q = '/proxy?u=' + encodeURIComponent(url) + '&m=' + (o.method || 'GET') + '&t=' + (o.timeout || 30000);
        var ua = (U.state && U.state.settings && U.state.settings.userAgent) || '';
        if (o.userAgent !== false && ua) q += '&ua=' + encodeURIComponent(o.userAgent || ua);
        if (o.headers) q += '&h=' + encodeURIComponent(JSON.stringify(o.headers));
        if (o.body !== undefined && o.body !== null) {
            q += '&b=' + encodeURIComponent(b64url(typeof o.body === 'string' ? o.body : JSON.stringify(o.body)));
            q += '&ct=' + encodeURIComponent(o.contentType || (typeof o.body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json'));
        }
        return q;
    }

    /**
     * options: { method?, headers?, body?, contentType?, json: bool, timeout: ms, token: { cancelled, xhr },
     *            allowStatus?: [codes resolved instead of rejected] }
     */
    function request(url, options) {
        options = options || {};
        var T = U.L.t;
        return new Promise(function (resolve, reject) {
            var xhr = new XMLHttpRequest();
            var token = options.token;
            if (token) {
                if (token.cancelled) { var c = new SourceError('cancelled'); c.cancelled = true; reject(c); return; }
                token.xhr = xhr;
            }
            var viaProxy = U.native && U.native.available;
            var hasBody = options.body !== undefined && options.body !== null;
            try {
                xhr.open(viaProxy ? 'GET' : (options.method || 'GET'), proxied(url, options), true);
                if (!viaProxy && options.headers) {
                    Object.keys(options.headers).forEach(function (k) { xhr.setRequestHeader(k, options.headers[k]); });
                }
                if (!viaProxy && hasBody) {
                    xhr.setRequestHeader('Content-Type', options.contentType ||
                        (typeof options.body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json'));
                }
            } catch (e) {
                reject(new SourceError(T('No se pudo conectar con el servidor. Comprueba la dirección y tu conexión a Internet.')));
                return;
            }
            xhr.responseType = 'text';
            xhr.timeout = (options.timeout || 30000) + (viaProxy ? 2000 : 0);
            xhr.onload = function () {
                var kind = viaProxy ? xhr.getResponseHeader('X-Umbra-Error') : null;
                var allowed = options.allowStatus && options.allowStatus.indexOf(xhr.status) >= 0;
                if (kind === 'timeout') {
                    reject(new SourceError(T('El servidor tardó demasiado en responder.')));
                } else if (kind) {
                    var err = new SourceError(T('No se pudo conectar con el servidor. Comprueba la dirección y tu conexión a Internet.'));
                    err.network = kind;
                    reject(err);
                } else if (!allowed && (xhr.status === 401 || xhr.status === 403)) {
                    var denied = new SourceError(T('El servidor ha rechazado el acceso. Revisa el usuario y la contraseña.'));
                    denied.status = xhr.status;
                    reject(denied);
                } else if (!allowed && (xhr.status < 200 || xhr.status >= 300)) {
                    var bad = new SourceError(T('El servidor respondió con un error {0} ({1}).', xhr.status, xhr.statusText || 'HTTP'));
                    bad.status = xhr.status;
                    reject(bad);
                } else if (options.json) {
                    var data = null;
                    try { data = JSON.parse(xhr.responseText); } catch (e) { data = null; }
                    if (data === null || typeof data !== 'object') {
                        var invalid = new SourceError(T('El servidor no devolvió datos válidos. Comprueba que la URL corresponde a un servidor Xtream Codes.'));
                        invalid.invalidData = true;
                        reject(invalid);
                    } else {
                        resolve(options.withStatus ? { status: xhr.status, data: data } : data);
                    }
                } else {
                    resolve(options.withStatus ? { status: xhr.status, data: xhr.responseText } : xhr.responseText);
                }
            };
            xhr.onerror = function () {
                reject(new SourceError(T('No se pudo conectar con el servidor. Comprueba la dirección y tu conexión a Internet.')));
            };
            xhr.ontimeout = function () {
                reject(new SourceError(T('El servidor tardó demasiado en responder.')));
            };
            xhr.onabort = function () {
                var e = new SourceError('cancelled');
                e.cancelled = true;
                reject(e);
            };
            // Straight out (no proxy), the body goes with the request itself.
            xhr.send(!viaProxy && hasBody ? (typeof options.body === 'string' ? options.body : JSON.stringify(options.body)) : null);
        });
    }

    U.http = {
        get: function (url, options) { return request(url, options); },
        request: request,
        /** A token that cancels the request it was given to. */
        token: function () {
            return {
                cancelled: false,
                xhr: null,
                cancel: function () {
                    this.cancelled = true;
                    try { if (this.xhr) this.xhr.abort(); } catch (e) { /* already finished */ }
                },
            };
        },
    };

    // ----- Content library -----

    U.UNCATEGORIZED = '_none';

    /**
     * Counts items per category, moves items with unknown categories to one bucket and drops empty categories.
     * lib: { liveCategories, channels, movieCategories, movies, seriesCategories, series, warnings, loadedAt }
     */
    U.finishLibrary = function (lib) {
        lib.liveCategories = normalize(lib.liveCategories || [], lib.channels || [], 'live');
        lib.movieCategories = normalize(lib.movieCategories || [], lib.movies || [], 'movie');
        lib.seriesCategories = normalize(lib.seriesCategories || [], lib.series || [], 'series');
        lib.channels = lib.channels || [];
        lib.movies = lib.movies || [];
        lib.series = lib.series || [];
        lib.warnings = lib.warnings || [];
        lib.loadedAt = lib.loadedAt || Date.now();
        return U.indexLibrary(lib);
    };

    /** Lookup tables that are not stored in the cache. */
    U.indexLibrary = function (lib) {
        var byId = {};
        lib.channels.forEach(function (c) { if (!(c.id in byId)) byId[c.id] = c; });
        var cats = { live: {}, movie: {}, series: {} };
        lib.liveCategories.forEach(function (c) { cats.live[c.id] = c; });
        lib.movieCategories.forEach(function (c) { cats.movie[c.id] = c; });
        lib.seriesCategories.forEach(function (c) { cats.series[c.id] = c; });
        Object.defineProperty(lib, '_channelById', { value: byId, enumerable: false, writable: true });
        Object.defineProperty(lib, '_cats', { value: cats, enumerable: false, writable: true });
        return lib;
    };

    function normalize(cats, items, kind) {
        var known = {}, counts = {}, i;
        for (i = 0; i < cats.length; i++) known[cats[i].id] = true;
        for (i = 0; i < items.length; i++) {
            var id = items[i].cat;
            if (!known[id]) { id = U.UNCATEGORIZED; items[i].cat = id; }
            counts[id] = (counts[id] || 0) + 1;
        }
        var result = [], seen = {};
        for (i = 0; i < cats.length; i++) {
            var c = cats[i];
            if (seen[c.id] || !counts[c.id]) continue;
            seen[c.id] = true;
            c.count = counts[c.id];
            c.kind = kind;
            result.push(c);
        }
        if (counts[U.UNCATEGORIZED] && !seen[U.UNCATEGORIZED]) {
            result.push({ id: U.UNCATEGORIZED, name: U.L.t('Sin categoría'), kind: kind, count: counts[U.UNCATEGORIZED] });
        }
        return result;
    }

    /** Refreshes isNow / isPast / progress of a programme. */
    U.refreshProgram = function (p, now) {
        p.isPast = p.end <= now;
        p.isNow = p.start <= now && now < p.end;
        var total = p.end - p.start;
        p.progress = p.isNow && total > 0 ? Math.min(1, Math.max(0, (now - p.start) / total)) : 0;
        return p;
    };

    U.dayText = function (ms) {
        var today = util.startOfDay(Date.now());
        var day = util.startOfDay(ms);
        var diff = Math.round((day - today) / 86400000);
        if (diff === 0) return U.L.t('Hoy');
        if (diff === -1) return U.L.t('Ayer');
        if (diff === 1) return U.L.t('Mañana');
        try {
            return new Date(ms).toLocaleDateString(U.L.locale(), { weekday: 'short', day: 'numeric', month: 'short' });
        } catch (e) {
            return util.dateTime(ms).slice(0, 5);
        }
    };
})();
