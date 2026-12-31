/*
 * Content sources: Xtream Codes API (player_api.php), M3U playlists and XMLTV guides.
 * Port of src/Umbra.Core (XtreamSource.cs, M3uSource.cs, Xmltv.cs).
 *
 * Shapes kept small because lists can hold tens of thousands of items on a TV with little memory:
 *   category { id, name, kind, count }
 *   channel  { id, num, name, logo, epg, cat, arch, days, url?, cmode?, csrc? }
 *   movie    { kind:'movie', id, name, img, rating, cat, added, ext, url? }
 *   series   { kind:'series', id, name, img, rating, cat, added, plot, genre, date }
 *   program  { title, desc, start, end, arch, raw }   (start/end: local timestamps in ms)
 */
(function () {
    'use strict';

    var util = U.util;
    var T = function () { return U.L.t.apply(null, arguments); };
    var CACHE_VERSION = 1;
    var LIST_TIMEOUT = 5 * 60 * 1000;
    var HOUR = 3600000, DAY = 86400000;

    function E(s) { return encodeURIComponent(s); }

    function libKey(account) { return 'lib:' + account.id; }

    function maxAge(settings) { return Math.max(1, settings.cacheHours || 24) * HOUR; }

    function extOf(ext, fallback) {
        var e = String(ext || '').trim().replace(/^\.+/, '');
        return e.length > 0 ? e : fallback;
    }

    // =====================================================================
    // Xtream Codes
    // =====================================================================

    function XtreamSource(account, settings) {
        this.account = account;
        this.settings = settings;
        this.info = null;
        this.baseUrl = XtreamSource.normalizeServer(account.server || '');
        this.user = String(account.username || '').trim();
        this.pass = String(account.password || '').trim();
        this.xmltv = account.epgUrl ? new XmltvEpg(account.epgUrl, settings) : null;
        this.isXtream = true;
    }

    XtreamSource.normalizeServer = function (server) {
        var s = String(server || '').trim();
        if (s.length === 0) return s;
        if (s.indexOf('://') < 0) s = 'http://' + s;
        var m = /^([a-z][a-z0-9+.\-]*:\/\/[^\/?#]+)([^?#]*)/i.exec(s);
        if (!m) return s.replace(/\/+$/, '');
        var path = m[2];
        ['player_api.php', 'get.php', 'xmltv.php', 'panel_api.php'].forEach(function (tail) {
            if (path.toLowerCase().slice(-(tail.length + 1)) === '/' + tail) path = path.slice(0, -(tail.length + 1));
        });
        return (m[1] + path).replace(/\/+$/, '');
    };

    /** Recognises Xtream-style playlist links (get.php?username=…&password=…). Returns null when it is not one. */
    XtreamSource.parseXtreamUrl = function (url) {
        var m = /^(https?:\/\/[^\/?#]+[^?#]*\.php)\?([^#]*)/i.exec(String(url || '').trim());
        if (!m) return null;
        var query = {};
        m[2].split('&').forEach(function (part) {
            if (!part) return;
            var i = part.indexOf('=');
            var k = i < 0 ? part : part.slice(0, i);
            var v = i < 0 ? '' : part.slice(i + 1).replace(/\+/g, ' ');
            try { query[decodeURIComponent(k).toLowerCase()] = decodeURIComponent(v); } catch (e) { query[k.toLowerCase()] = v; }
        });
        if (!query.username || !query.password) return null;
        return { server: XtreamSource.normalizeServer(m[1]), user: query.username, pass: query.password };
    };

    XtreamSource.prototype.api = function (action, extra) {
        return this.baseUrl + '/player_api.php?username=' + E(this.user) + '&password=' + E(this.pass) +
            (action ? '&action=' + action : '') + (extra || '');
    };

    XtreamSource.prototype.refreshInfo = function (token) {
        var self = this;
        if (this.baseUrl.length === 0) return Promise.reject(new U.SourceError(T('Falta la dirección del servidor.')));
        return U.http.get(this.api(), { json: true, timeout: 25000, token: token }).then(function (root) {
            var ui = root.user_info;
            if (!ui || typeof ui !== 'object') {
                throw new U.SourceError(T('La respuesta no es de un servidor Xtream Codes. Revisa la URL del servidor.'));
            }
            if (ui.auth !== undefined && ui.auth !== null && !util.bool(ui, 'auth')) {
                throw new U.SourceError(T('Usuario o contraseña incorrectos.'));
            }
            var si = util.obj(root, 'server_info');
            var exp = util.int(ui, 'exp_date'), created = util.int(ui, 'created_at');
            var status = util.str(ui, 'status');
            self.info = {
                status: status,
                expires: exp > 0 ? exp * 1000 : 0,
                created: created > 0 ? created * 1000 : 0,
                isTrial: util.bool(ui, 'is_trial'),
                activeConnections: util.int(ui, 'active_cons'),
                maxConnections: util.int(ui, 'max_connections'),
                formats: util.arr(ui.allowed_output_formats).filter(function (f) { return typeof f === 'string' && f; }).join(', '),
                message: util.str(ui, 'message'),
                timezone: util.str(si, 'timezone'),
                isActive: status.length === 0 || status.toLowerCase() === 'active',
            };
            // The address the server itself says its streams are on; it is not always the one typed at login.
            self.streamBases = [];
            var host = util.str(si, 'url').replace(/^[a-z]+:\/\//i, '').replace(/[\/:].*$/, '');
            var port = util.str(si, 'port'), sport = util.str(si, 'https_port');
            var proto = util.str(si, 'server_protocol').toLowerCase();
            if (host) {
                var plain = 'http://' + host + (port && port !== '80' ? ':' + port : '');
                var secure = 'https://' + host + (sport && sport !== '443' ? ':' + sport : '');
                (proto === 'https' ? [secure, plain] : [plain, secure]).forEach(function (b) {
                    if (b !== self.baseUrl && (b.indexOf('https') !== 0 || sport)) self.streamBases.push(b);
                });
            }
            return self.info;
        });
    };

    function parseCategories(root) {
        return util.arr(root).map(function (e) {
            return { id: util.str(e, 'category_id'), name: util.str(e, 'category_name').trim() };
        }).filter(function (c) { return c.id.length > 0; });
    }

    function categoryOf(e) {
        var id = util.str(e, 'category_id');
        if (id.length > 0) return id;
        // Newer panels send "category_ids": [..] instead.
        var ids = util.arr(e.category_ids);
        for (var i = 0; i < ids.length; i++) {
            var s = typeof ids[i] === 'number' ? String(ids[i]) : (typeof ids[i] === 'string' ? ids[i] : '');
            if (s.length > 0) return s;
        }
        return '';
    }

    function ratingOf(e) {
        var r = util.num(e, 'rating');
        if (r <= 0) r = util.num(e, 'rating_5based') * 2;
        return r > 10 ? 10 : Math.round(r * 10) / 10;
    }

    function parseChannel(e) {
        return {
            id: util.str(e, 'stream_id'),
            num: util.int(e, 'num'),
            name: util.str(e, 'name').trim(),
            logo: util.str(e, 'stream_icon'),
            epg: util.str(e, 'epg_channel_id'),
            cat: categoryOf(e),
            arch: util.bool(e, 'tv_archive'),
            days: util.int(e, 'tv_archive_duration'),
        };
    }

    function parseMovie(e) {
        return {
            kind: 'movie',
            id: util.str(e, 'stream_id'),
            name: util.str(e, 'name').trim(),
            img: util.str(e, 'stream_icon'),
            rating: ratingOf(e),
            cat: categoryOf(e),
            added: util.int(e, 'added'),
            ext: util.firstNonEmpty(util.str(e, 'container_extension'), 'mp4'),
        };
    }

    function parseSeries(e) {
        return {
            kind: 'series',
            id: util.str(e, 'series_id'),
            name: util.str(e, 'name').trim(),
            img: util.str(e, 'cover'),
            rating: ratingOf(e),
            cat: categoryOf(e),
            added: Math.max(util.int(e, 'last_modified'), util.int(e, 'added')),
            plot: util.str(e, 'plot').slice(0, 600),
            genre: util.str(e, 'genre'),
            date: util.firstNonEmpty(util.str(e, 'releaseDate'), util.str(e, 'release_date')),
        };
    }

    function hasId(x) { return x.id.length > 0; }

    /**
     * Loads the catalogue. Uses the copy stored on the TV while it is fresh, downloads it otherwise.
     * progress(text) is called with what is being done.
     */
    XtreamSource.prototype.loadLibrary = async function (force, progress) {
        var self = this;
        var key = libKey(this.account);
        var cached = await U.cache.get(key);
        if (cached && cached.v !== CACHE_VERSION) cached = null;
        if (!force && cached && Date.now() - cached.time < maxAge(this.settings)) {
            if (progress) progress(T('Cargando {0}…', T('el contenido guardado')));
            return U.indexLibrary(cached.lib);
        }

        async function fetch(action, label) {
            if (progress) progress(T('Descargando {0}…', T(label)));
            try {
                return await U.http.get(self.api(action), { json: true, timeout: LIST_TIMEOUT });
            } catch (err) {
                if (err && err.invalidData) throw new U.SourceError(T('El servidor devolvió datos no válidos al cargar {0}.', T(label)));
                throw err;
            }
        }

        var lib = { warnings: [] };
        try {
            // Live TV is required; movies and series are optional (some subscriptions have none).
            lib.liveCategories = parseCategories(await fetch('get_live_categories', 'las categorías de TV'));
            lib.channels = util.arr(await fetch('get_live_streams', 'los canales de TV en directo')).map(parseChannel).filter(hasId);
        } catch (err) {
            if (cached && !force) {
                U.log('No se pudo actualizar el contenido; se usa el guardado', err);
                cached.lib.warnings = [T('No se pudo actualizar el contenido: {0}', U.friendly(err))];
                return U.indexLibrary(cached.lib);
            }
            throw err;
        }

        try {
            lib.movieCategories = parseCategories(await fetch('get_vod_categories', 'las categorías de películas'));
            lib.movies = util.arr(await fetch('get_vod_streams', 'las películas')).map(parseMovie).filter(hasId);
        } catch (err) {
            U.log('No se pudieron cargar las películas', err);
            lib.movieCategories = [];
            lib.movies = [];
            lib.warnings.push(T('No se pudieron cargar las películas: {0}', U.friendly(err)));
        }

        try {
            lib.seriesCategories = parseCategories(await fetch('get_series_categories', 'las categorías de series'));
            lib.series = util.arr(await fetch('get_series', 'las series')).map(parseSeries).filter(hasId);
        } catch (err) {
            U.log('No se pudieron cargar las series', err);
            lib.seriesCategories = [];
            lib.series = [];
            lib.warnings.push(T('No se pudieron cargar las series: {0}', U.friendly(err)));
        }

        lib.loadedAt = Date.now();
        U.finishLibrary(lib);
        // Only a complete download replaces the stored copy.
        if (lib.warnings.length === 0) U.cache.put(key, { v: CACHE_VERSION, time: Date.now(), lib: lib });
        return lib;
    };

    XtreamSource.prototype.movieDetail = async function (movie) {
        var root = await U.http.get(this.api('get_vod_info', '&vod_id=' + E(movie.id)), { json: true, timeout: 25000 });
        var info = util.obj(root, 'info');
        var data = util.obj(root, 'movie_data');
        var ext = util.str(data, 'container_extension');
        if (ext.length > 0) movie.ext = ext;
        var rating = util.num(info, 'rating');
        return {
            name: util.firstNonEmpty(util.str(info, 'name'), util.str(data, 'name'), movie.name),
            plot: util.firstNonEmpty(util.str(info, 'plot'), util.str(info, 'description')),
            genre: util.str(info, 'genre'),
            director: util.str(info, 'director'),
            cast: util.firstNonEmpty(util.str(info, 'cast'), util.str(info, 'actors')),
            date: util.firstNonEmpty(util.str(info, 'releasedate'), util.str(info, 'release_date')),
            duration: util.firstNonEmpty(util.str(info, 'duration'), util.str(info, 'episode_run_time')),
            country: util.str(info, 'country'),
            rating: rating > 0 ? Math.min(10, rating) : movie.rating,
            backdrop: util.firstStr(info, 'backdrop_path'),
            poster: util.firstNonEmpty(util.str(info, 'movie_image'), util.str(info, 'cover_big'), movie.img),
        };
    };

    function durationSecs(text) {
        var m = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(String(text || '').trim());
        if (!m) return 0;
        return m[3] !== undefined ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 3600 + (+m[2]) * 60;
    }

    function parseEpisode(e, seasonFromKey) {
        var info = util.obj(e, 'info');
        var season = util.int(e, 'season');
        var secs = util.int(info, 'duration_secs');
        if (secs <= 0) secs = durationSecs(util.str(info, 'duration'));
        var num = util.int(e, 'episode_num');
        return {
            id: util.str(e, 'id'),
            title: util.firstNonEmpty(util.str(e, 'title'), util.str(info, 'name'), T('Episodio {0}', num)),
            season: season > 0 ? season : seasonFromKey,
            num: num,
            ext: util.firstNonEmpty(util.str(e, 'container_extension'), 'mp4'),
            plot: util.str(info, 'plot'),
            img: util.firstNonEmpty(util.str(info, 'movie_image'), util.str(info, 'cover_big')),
            secs: secs,
        };
    }

    XtreamSource.prototype.seriesDetail = async function (series) {
        var root = await U.http.get(this.api('get_series_info', '&series_id=' + E(series.id)), { json: true, timeout: 30000 });
        var info = util.obj(root, 'info');

        var seasonMeta = {};
        util.arr(root.seasons).forEach(function (s) {
            seasonMeta[util.int(s, 'season_number')] = {
                name: util.str(s, 'name'),
                cover: util.firstNonEmpty(util.str(s, 'cover_big'), util.str(s, 'cover')),
            };
        });

        var episodes = [];
        var eps = root.episodes;
        if (eps && typeof eps === 'object' && !Array.isArray(eps)) {
            Object.keys(eps).forEach(function (k) {
                var sn = parseInt(k, 10) || 0;
                util.arr(eps[k]).forEach(function (ep) { episodes.push(parseEpisode(ep, sn)); });
            });
        } else {
            util.arr(eps).forEach(function (item) {
                if (Array.isArray(item)) item.forEach(function (ep) { episodes.push(parseEpisode(ep, 0)); });
                else if (item && typeof item === 'object') episodes.push(parseEpisode(item, 0));
            });
        }

        var bySeason = {};
        episodes.filter(hasId).forEach(function (e) { (bySeason[e.season] = bySeason[e.season] || []).push(e); });
        var seasons = Object.keys(bySeason).map(Number).sort(function (a, b) { return a - b; }).map(function (n) {
            var meta = seasonMeta[n] || { name: '', cover: '' };
            return {
                number: n,
                name: meta.name,
                cover: meta.cover,
                episodes: bySeason[n].sort(function (a, b) { return a.num - b.num; }),
            };
        });

        var rating = util.num(info, 'rating');
        return {
            name: util.firstNonEmpty(util.str(info, 'name'), series.name),
            plot: util.firstNonEmpty(util.str(info, 'plot'), series.plot),
            genre: util.firstNonEmpty(util.str(info, 'genre'), series.genre),
            director: util.str(info, 'director'),
            cast: util.firstNonEmpty(util.str(info, 'cast'), util.str(info, 'actors')),
            date: util.firstNonEmpty(util.str(info, 'releaseDate'), util.str(info, 'release_date'), series.date),
            rating: rating > 0 ? Math.min(10, rating) : series.rating,
            backdrop: util.firstStr(info, 'backdrop_path'),
            cover: util.firstNonEmpty(util.str(info, 'cover'), series.img),
            seasons: seasons,
        };
    };

    /** Xtream sends EPG titles and descriptions base64-encoded; plain text is returned unchanged. */
    XtreamSource.decodeBase64 = function (s) {
        if (!s || s.length % 4 !== 0 || !/^[A-Za-z0-9+\/=]+$/.test(s)) return s || '';
        try {
            var bin = atob(s);
            var bytes = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            return new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
        } catch (e) {
            return s;
        }
    };

    XtreamSource.prototype.parseListings = function (root) {
        var offset = (this.settings.epgOffsetHours || 0) * HOUR;
        var list = [];
        util.arr(root && root.epg_listings).forEach(function (e) {
            var start, end;
            var st = util.int(e, 'start_timestamp'), et = util.int(e, 'stop_timestamp');
            if (st > 0 && et > 0) {
                start = st * 1000;
                end = et * 1000;
            } else {
                start = util.parseServerTime(util.str(e, 'start'));
                end = util.parseServerTime(util.firstNonEmpty(util.str(e, 'end'), util.str(e, 'stop')));
                if (!start || !end) return;
            }
            list.push({
                title: XtreamSource.decodeBase64(util.str(e, 'title')),
                desc: XtreamSource.decodeBase64(util.str(e, 'description')),
                start: start + offset,
                end: end + offset,
                arch: util.bool(e, 'has_archive'),
                raw: util.str(e, 'start'),
            });
        });
        return list;
    };

    XtreamSource.prototype.epg = async function (channel, token) {
        var list = [];
        try {
            // The full table includes past programmes with their archive flag (needed for catch-up).
            list = this.parseListings(await U.http.get(this.api('get_simple_data_table', '&stream_id=' + E(channel.id)),
                { json: true, timeout: 25000, token: token }));
        } catch (err) {
            if (err && err.cancelled) throw err;
            U.log('EPG (tabla completa) no disponible', err);
        }
        if (list.length === 0) {
            try {
                list = this.parseListings(await U.http.get(this.api('get_short_epg', '&stream_id=' + E(channel.id) + '&limit=40'),
                    { json: true, timeout: 25000, token: token }));
            } catch (err) {
                if (err && err.cancelled) throw err;
                U.log('EPG (corta) no disponible', err);
            }
        }
        if (list.length === 0 && this.xmltv) list = (await this.xmltv.forChannel(channel)).slice();

        var now = Date.now();
        var from = now - Math.max(1, channel.days || 0) * DAY;
        var to = now + 2 * DAY;
        var seen = {};
        return list.filter(function (p) {
            if (!(p.end > from && p.start < to && p.end > p.start) || seen[p.start]) return false;
            seen[p.start] = true;
            return true;
        }).sort(function (a, b) { return a.start - b.start; });
    };

    XtreamSource.prototype.liveUrl = function (channel) {
        return this.baseUrl + '/live/' + E(this.user) + '/' + E(this.pass) + '/' + channel.id + '.' +
            (this.settings.streamFormat === 'm3u8' ? 'm3u8' : 'ts');
    };

    /** Other addresses for the same stream, for when the normal one does not open. */
    XtreamSource.prototype.alternates = function (url, isLive) {
        var self = this, out = [];
        if (url.indexOf(this.baseUrl + '/') !== 0) return out;
        var swap = function (u) {
            if (/\/live\/[^?]*\.ts$/i.test(u)) return u.replace(/\.ts$/i, '.m3u8');
            if (/\/live\/[^?]*\.m3u8$/i.test(u)) return u.replace(/\.m3u8$/i, '.ts');
            return null;
        };
        var other = isLive ? swap(url) : null;
        if (other) out.push(other);
        (this.streamBases || []).forEach(function (b) {
            var moved = b + url.slice(self.baseUrl.length);
            out.push(moved);
            var o = isLive ? swap(moved) : null;
            if (o) out.push(o);
        });
        return out;
    };

    XtreamSource.prototype.movieUrl = function (movie) {
        return this.baseUrl + '/movie/' + E(this.user) + '/' + E(this.pass) + '/' + movie.id + '.' + extOf(movie.ext, 'mp4');
    };

    XtreamSource.prototype.episodeUrl = function (episode) {
        return this.baseUrl + '/series/' + E(this.user) + '/' + E(this.pass) + '/' + episode.id + '.' + extOf(episode.ext, 'mp4');
    };

    function timeshiftStamp(ms) {
        var d = new Date(ms);
        return d.getFullYear() + '-' + util.pad2(d.getMonth() + 1) + '-' + util.pad2(d.getDate()) + ':' +
            util.pad2(d.getHours()) + '-' + util.pad2(d.getMinutes());
    }

    XtreamSource.prototype.catchupUrl = function (channel, program) {
        if (!channel.arch || program.start >= Date.now()) return null;
        var minutes = Math.max(1, Math.ceil((program.end - program.start) / 60000));
        var start = util.parseServerTime(program.raw) || (program.start - (this.settings.epgOffsetHours || 0) * HOUR);
        return this.baseUrl + '/timeshift/' + E(this.user) + '/' + E(this.pass) + '/' + minutes + '/' +
            timeshiftStamp(start) + '/' + channel.id + '.ts';
    };

    // =====================================================================
    // M3U playlists
    // =====================================================================

    var ATTR_RE = /([A-Za-z0-9_\-]+)\s*=\s*"([^"]*)"/g;
    var EPISODE_RE = /^(.*?)[\s._\-]*\(?S(\d{1,2})[\s._\-]*E(\d{1,4})/i;
    var XTREAM_LIVE_RE = /^(https?:\/\/[^\/]+(?:\/[^\/]+)*?)\/live\/([^\/]+)\/([^\/]+)\/(\d+)(?:\.\w+)?$/i;
    var VOD_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.m4v', '.flv', '.webm', '.mpg', '.mpeg'];

    function readAttrs(text, into) {
        ATTR_RE.lastIndex = 0;
        var m;
        while ((m = ATTR_RE.exec(text)) !== null) into[m[1].toLowerCase()] = m[2];
    }

    function parseExtinf(line) {
        // The display name follows the first comma that is not inside a quoted attribute value.
        var inQuotes = false, comma = -1;
        for (var i = 8; i < line.length; i++) {
            var ch = line.charCodeAt(i);
            if (ch === 34) inQuotes = !inQuotes;
            else if (ch === 44 && !inQuotes) { comma = i; break; }
        }
        var entry = { name: comma >= 0 ? line.slice(comma + 1).trim() : '', url: '', attrs: {} };
        readAttrs(comma >= 0 ? line.slice(0, comma) : line, entry.attrs);
        return entry;
    }

    /** Calls onEntry({ name, url, attrs }) for each item; returns the #EXTM3U header attributes. */
    function parseM3u(text, onEntry) {
        var header = {};
        var pending = null;
        var pos = 0, len = text.length;
        if (text.charCodeAt(0) === 0xfeff) pos = 1;
        while (pos < len) {
            var nl = text.indexOf('\n', pos);
            if (nl < 0) nl = len;
            var line = text.slice(pos, nl).trim();
            pos = nl + 1;
            if (line.length === 0) continue;
            if (line.charCodeAt(0) === 35) {
                var head = line.slice(0, 8).toUpperCase();
                if (head.indexOf('#EXTM3U') === 0) readAttrs(line, header);
                else if (head.indexOf('#EXTINF') === 0) pending = parseExtinf(line);
                else if (head === '#EXTGRP:' && pending && !(pending.attrs['group-title'] || '').trim()) {
                    pending.attrs['group-title'] = line.slice(8).trim();
                }
                continue;
            }
            var entry = pending || { name: '', url: '', attrs: {} };
            entry.url = line;
            if (!entry.name.trim()) entry.name = (entry.attrs['tvg-name'] || '').trim() || line;
            onEntry(entry);
            pending = null;
        }
        return header;
    }

    function urlPath(url) {
        var m = /^[a-z][a-z0-9+.\-]*:\/\/[^\/?#]*([^?#]*)/i.exec(url);
        return m ? m[1] : url;
    }

    function extensionOf(url) {
        var m = /\.([A-Za-z0-9]{1,5})$/.exec(urlPath(url));
        return m ? m[1].toLowerCase() : '';
    }

    function classify(e) {
        switch ((e.attrs['tvg-type'] || '').trim().toLowerCase()) {
            case 'movie': case 'movies': case 'vod': return 'movie';
            case 'series': case 'serie': case 'show': return 'series';
            case 'live': case 'tv': return 'live';
        }
        var path = urlPath(e.url).toLowerCase();
        if (path.indexOf('/movie/') >= 0) return 'movie';
        if (path.indexOf('/series/') >= 0) return 'series';
        if (path.indexOf('/live/') >= 0) return 'live';
        var isVod = VOD_EXTENSIONS.some(function (x) { return path.slice(-x.length) === x; });
        if (isVod && EPISODE_RE.test(e.name)) return 'series';
        return isVod ? 'movie' : 'live';
    }

    function M3uSource(account, settings) {
        this.account = account;
        this.settings = settings;
        this.info = null;
        this.seriesDetails = {};
        this.xmltv = null;
        this.isXtream = false;
    }

    M3uSource.prototype.refreshInfo = function () { return Promise.resolve(null); };

    M3uSource.prototype.loadLibrary = async function (force, progress) {
        var source = String(this.account.m3uSource || '').trim().replace(/^"+|"+$/g, '');
        if (source.length === 0) throw new U.SourceError(T('Falta la dirección de la lista M3U.'));
        if (!/^https?:\/\//i.test(source)) {
            throw new U.SourceError(T('La dirección de la lista no es válida. Usa una URL que empiece por http:// o https://.'));
        }

        var key = libKey(this.account);
        var cached = await U.cache.get(key);
        if (cached && cached.v !== CACHE_VERSION) cached = null;
        var built;
        if (!force && cached && Date.now() - cached.time < maxAge(this.settings)) {
            if (progress) progress(T('Cargando {0}…', T('el contenido guardado')));
            built = cached;
        } else {
            try {
                if (progress) progress(T('Descargando la lista M3U…'));
                var text = await U.http.get(source, { timeout: LIST_TIMEOUT });
                if (progress) progress(T('Procesando la lista…'));
                // Lets the progress text reach the screen before the parser keeps the TV busy.
                await new Promise(function (r) { setTimeout(r, 30); });
                built = this.build(text);
                text = null;
                built.v = CACHE_VERSION;
                built.time = Date.now();
                U.cache.put(key, built);
            } catch (err) {
                if (!cached || force) throw err;
                U.log('No se pudo actualizar la lista; se usa la guardada', err);
                built = cached;
                built.lib.warnings = [T('No se pudo actualizar el contenido: {0}', U.friendly(err))];
            }
        }

        this.seriesDetails = built.series || {};
        var epgUrl = util.firstNonEmpty(this.account.epgUrl, built.epgUrl).split(',')[0].trim();
        this.xmltv = epgUrl.length > 0 ? new XmltvEpg(epgUrl, this.settings) : null;
        return U.indexLibrary(built.lib);
    };

    /** Turns the playlist text into the library, the series details and the guide URL of its header. */
    M3uSource.prototype.build = function (text) {
        var lib = { liveCategories: [], channels: [], movieCategories: [], movies: [], seriesCategories: [], series: [], warnings: [] };
        var cats = {};
        var series = {};
        var details = {};
        var num = 0, count = 0;
        var noGroup = T('Sin categoría');

        function categoryId(kind, group) {
            var k = kind + '|' + group;
            if (!cats[k]) {
                cats[k] = { id: 'g:' + group, name: group };
                (kind === 'live' ? lib.liveCategories : kind === 'movie' ? lib.movieCategories : lib.seriesCategories).push(cats[k]);
            }
            return cats[k].id;
        }

        function attr(e, name) { return (e.attrs[name] || '').trim(); }

        var header = parseM3u(text, function (e) {
            count++;
            var group = attr(e, 'group-title') || noGroup;
            var id = util.shortHash(e.url);
            var logo = attr(e, 'tvg-logo');
            var kind = classify(e);

            if (kind === 'live') {
                num++;
                var mode = attr(e, 'catchup');
                var days = parseInt(util.firstNonEmpty(attr(e, 'catchup-days'), attr(e, 'timeshift')), 10) || 0;
                var csrc = attr(e, 'catchup-source');
                if (mode.length === 0 && (csrc.length > 0 || days > 0)) mode = 'default';
                var channel = {
                    id: id,
                    num: parseInt(attr(e, 'tvg-chno'), 10) || num,
                    name: e.name,
                    logo: logo,
                    epg: util.firstNonEmpty(attr(e, 'tvg-id'), attr(e, 'tvg-name')),
                    cat: categoryId('live', group),
                    arch: mode.length > 0,
                    days: days > 0 ? days : (mode.length > 0 ? 7 : 0),
                    url: e.url,
                };
                if (mode.length > 0) channel.cmode = mode.toLowerCase();
                if (csrc.length > 0) channel.csrc = csrc;
                lib.channels.push(channel);
            } else if (kind === 'movie') {
                lib.movies.push({
                    kind: 'movie', id: id, name: e.name, img: logo, rating: 0, added: 0,
                    cat: categoryId('movie', group), url: e.url, ext: extensionOf(e.url) || 'mp4',
                });
            } else {
                var m = EPISODE_RE.exec(e.name);
                var show = m ? m[1].replace(/^[\s\-._(]+|[\s\-._(]+$/g, '') : e.name;
                if (show.length === 0) show = e.name;
                var seasonNo = m ? parseInt(m[2], 10) : 1;
                var skey = group + '|' + show.toLowerCase();
                var entry = series[skey];
                if (!entry) {
                    var item = {
                        kind: 'series', id: util.shortHash('series:' + skey), name: show, img: logo, rating: 0, added: 0,
                        cat: categoryId('series', group), plot: '', genre: '', date: '',
                    };
                    entry = series[skey] = { item: item, seasons: {} };
                    details[item.id] = { name: show, cover: logo, seasons: [] };
                    lib.series.push(item);
                }
                var season = entry.seasons[seasonNo] || (entry.seasons[seasonNo] = { number: seasonNo, name: '', cover: '', episodes: [] });
                season.episodes.push({
                    id: id, title: e.name, season: seasonNo, num: m ? parseInt(m[3], 10) : season.episodes.length + 1,
                    img: logo, url: e.url, ext: extensionOf(e.url) || 'mp4', plot: '', secs: 0,
                });
            }
        });

        if (count === 0) {
            throw new U.SourceError(T('No se ha encontrado ningún canal en la lista. Comprueba que es una lista M3U válida.'));
        }

        Object.keys(series).forEach(function (k) {
            var entry = series[k];
            var seasons = Object.keys(entry.seasons).map(Number).sort(function (a, b) { return a - b; }).map(function (n) {
                var s = entry.seasons[n];
                s.episodes.sort(function (a, b) { return a.num - b.num; });
                return s;
            });
            details[entry.item.id].seasons = seasons;
        });

        lib.loadedAt = Date.now();
        U.finishLibrary(lib);
        return { lib: lib, series: details, epgUrl: util.firstNonEmpty(header['url-tvg'], header['x-tvg-url']) };
    };

    M3uSource.prototype.movieDetail = function (movie) {
        return Promise.resolve({
            name: movie.name, poster: movie.img, plot: '', genre: '', director: '', cast: '', date: '', duration: '',
            country: '', rating: 0, backdrop: '',
        });
    };

    M3uSource.prototype.seriesDetail = function (series) {
        var d = this.seriesDetails[series.id] || { name: series.name, cover: series.img, seasons: [] };
        return Promise.resolve({
            name: d.name, cover: d.cover, seasons: d.seasons, plot: '', genre: '', director: '', cast: '', date: '',
            rating: 0, backdrop: '',
        });
    };

    M3uSource.prototype.epg = async function (channel) {
        if (!this.xmltv) return [];
        var list = await this.xmltv.forChannel(channel);
        var archiveFrom = Date.now() - Math.max(0, channel.days || 0) * DAY;
        return list.map(function (p) {
            return { title: p.title, desc: p.desc, start: p.start, end: p.end, arch: !!channel.arch && p.start >= archiveFrom, raw: '' };
        });
    };

    M3uSource.prototype.liveUrl = function (channel) { return channel.url || ''; };
    M3uSource.prototype.movieUrl = function (movie) { return movie.url || ''; };
    M3uSource.prototype.episodeUrl = function (episode) { return episode.url || ''; };

    /** Builds a catch-up URL from the playlist's catchup / catchup-source attributes. */
    M3uSource.prototype.catchupUrl = function (channel, program) {
        if (!channel.arch || !channel.url || program.start >= Date.now()) return null;
        var offset = (this.settings.epgOffsetHours || 0) * HOUR;
        var startMs = program.start - offset, endMs = program.end - offset;
        var start = Math.floor(startMs / 1000), end = Math.floor(endMs / 1000), now = Math.floor(Date.now() / 1000);
        var duration = end - start;
        var utc = new Date(startMs);

        function fill(template) {
            var map = {
                '${start}': start, '{utc}': start, '{start}': start,
                '${end}': end, '{utcend}': end, '{end}': end,
                '${now}': now, '{lutc}': now, '${timestamp}': now,
                '${duration}': duration, '{duration}': duration,
                '${offset}': now - start, '{offset}': now - start,
                '{Y}': utc.getUTCFullYear(), '{m}': util.pad2(utc.getUTCMonth() + 1), '{d}': util.pad2(utc.getUTCDate()),
                '{H}': util.pad2(utc.getUTCHours()), '{M}': util.pad2(utc.getUTCMinutes()), '{S}': util.pad2(utc.getUTCSeconds()),
            };
            return template.replace(/\$?\{[A-Za-z]+\}/g, function (k) { return k in map ? String(map[k]) : k; });
        }

        var url = channel.url;
        var mode = channel.cmode || 'default';
        var join = url.indexOf('?') >= 0 ? '&' : '?';
        if (channel.csrc) {
            if (mode === 'append' || channel.csrc.indexOf('://') < 0) return url + fill(channel.csrc);
            return fill(channel.csrc);
        }

        if (mode === 'shift' || mode === 'timeshift') return url + join + 'utc=' + start + '&lutc=' + now;
        if (mode === 'flussonic' || mode === 'fs' || mode === 'flussonic-hls' || mode === 'flussonic-ts') {
            if (url.indexOf('/index.m3u8') >= 0) return url.replace('/index.m3u8', '/index-' + start + '-' + duration + '.m3u8');
            if (url.indexOf('/video.m3u8') >= 0) return url.replace('/video.m3u8', '/video-' + start + '-' + duration + '.m3u8');
            if (url.indexOf('/mpegts') >= 0) return url.replace('/mpegts', '/timeshift_abs-' + start + '.ts');
            return null;
        }

        // Xtream-style live URL inside an M3U: /live/user/pass/id.ext → /timeshift/user/pass/minutes/start/id.ts
        var m = XTREAM_LIVE_RE.exec(url);
        if (m) {
            var minutes = Math.max(1, Math.ceil(duration / 60));
            return m[1] + '/timeshift/' + m[2] + '/' + m[3] + '/' + minutes + '/' + timeshiftStamp(startMs) + '/' + m[4] + '.ts';
        }
        return url + join + 'utc=' + start + '&lutc=' + now;
    };

    // =====================================================================
    // XMLTV guide
    // =====================================================================

    var QUALITY_TAGS = ['fhd', 'uhd', 'hd', 'sd', '4k', 'hevc', 'h265'];
    var MAX_XMLTV_CHARS = 80 * 1024 * 1024;

    /** Lower-case letters and digits only, without trailing quality tags ("La 1 HD" → "la1"). */
    function normalizeName(s) {
        var result = util.fold(s).replace(/[^a-z0-9\u00c0-\uffff]/g, '');
        var changed = true;
        while (changed) {
            changed = false;
            for (var i = 0; i < QUALITY_TAGS.length; i++) {
                var tag = QUALITY_TAGS[i];
                if (result.length > tag.length + 1 && result.slice(-tag.length) === tag) {
                    result = result.slice(0, -tag.length);
                    changed = true;
                }
            }
        }
        return result;
    }

    var ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

    function decodeXml(s) {
        if (s.indexOf('<![CDATA[') >= 0) s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
        if (s.indexOf('&') < 0) return s.trim();
        return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, function (all, code) {
            if (code.charAt(0) === '#') {
                var n = code.charAt(1) === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
                try { return String.fromCodePoint(n); } catch (e) { return ''; }
            }
            return ENTITIES[code] !== undefined ? ENTITIES[code] : all;
        }).trim();
    }

    /** Parses XMLTV times such as "20240101203000 +0100" to a local timestamp (0 when invalid). */
    function parseXmltvTime(s) {
        var m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*(?:([+\-])(\d{2}):?(\d{2}))?/.exec(String(s || '').trim());
        if (!m) return 0;
        var utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
        if (m[7]) utc -= (m[7] === '-' ? -1 : 1) * ((+m[8]) * 60 + (+m[9])) * 60000;
        return utc;
    }

    function attrOf(tag, name) {
        var m = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(tag);
        return m ? decodeXml(m[1] !== undefined ? m[1] : m[2]) : '';
    }

    function childText(body, name) {
        var m = new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)</' + name + '>').exec(body);
        return m ? decodeXml(m[1].replace(/<[^>]+>/g, '')) : '';
    }

    function pause() { return new Promise(function (r) { setTimeout(r, 0); }); }

    /**
     * Downloads and indexes an XMLTV guide once per session. Only the programmes of channels that exist in the
     * library are kept, because a full guide does not fit in the memory of the TV.
     */
    function XmltvEpg(url, settings) {
        this.url = url;
        this.settings = settings;
        this.task = null;
    }

    XmltvEpg.normalizeName = normalizeName;
    XmltvEpg.parseTime = parseXmltvTime;

    XmltvEpg.prototype.forChannel = async function (channel) {
        if (!this.task) this.task = this.load();
        var data = await this.task;
        if (!data) { this.task = null; return []; }
        var id = String(channel.epg || '').trim().toLowerCase();
        if (id && data.programs[id]) return data.programs[id];
        var candidates = [channel.name, channel.epg];
        for (var i = 0; i < candidates.length; i++) {
            if (!candidates[i]) continue;
            var cid = data.names[normalizeName(candidates[i])];
            if (cid && data.programs[cid]) return data.programs[cid];
        }
        return [];
    };

    XmltvEpg.prototype.load = async function () {
        try {
            var text = await U.http.get(this.url, { timeout: LIST_TIMEOUT });
            if (text.length > MAX_XMLTV_CHARS) throw new U.SourceError('La guía XMLTV es demasiado grande para este dispositivo.');
            return await XmltvEpg.parse(text, (this.settings.epgOffsetHours || 0) * HOUR, U.state && U.state.library);
        } catch (err) {
            U.log('No se pudo cargar la guía XMLTV', err);
            return null;
        }
    };

    /** Returns { programs: { channelIdLower: [program] }, names: { normalizedName: channelIdLower } }. */
    XmltvEpg.parse = async function (text, offset, library) {
        var now = Date.now();
        var from = now - 7 * DAY, to = now + 3 * DAY;
        var data = { programs: {}, names: {} };
        var m, n = 0;

        var chanRe = /<channel\b([^>]*)>([\s\S]*?)<\/channel>/g;
        while ((m = chanRe.exec(text)) !== null) {
            var id = attrOf(m[1], 'id').toLowerCase();
            if (!id) continue;
            var nameRe = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/g, nm;
            while ((nm = nameRe.exec(m[2])) !== null) {
                var key = normalizeName(decodeXml(nm[1]));
                if (key && !(key in data.names)) data.names[key] = id;
            }
            if (++n % 2000 === 0) await pause();
        }

        // Which guide channels are worth keeping: the ones a channel of the library points to.
        var wanted = null;
        if (library && library.channels && library.channels.length > 0) {
            wanted = {};
            library.channels.forEach(function (c) {
                if (c.epg) wanted[String(c.epg).trim().toLowerCase()] = true;
                var byName = data.names[normalizeName(c.name)] || (c.epg ? data.names[normalizeName(c.epg)] : null);
                if (byName) wanted[byName] = true;
            });
        }

        var progRe = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
        n = 0;
        while ((m = progRe.exec(text)) !== null) {
            if (++n % 3000 === 0) await pause();
            var channel = attrOf(m[1], 'channel').toLowerCase();
            if (!channel || (wanted && !wanted[channel])) continue;
            var start = parseXmltvTime(attrOf(m[1], 'start'));
            if (!start) continue;
            var stop = parseXmltvTime(attrOf(m[1], 'stop')) || start + 30 * 60000;
            var s = start + offset, e = stop + offset;
            if (e < from || s > to) continue;
            (data.programs[channel] = data.programs[channel] || []).push({
                title: childText(m[2], 'title'),
                desc: childText(m[2], 'desc').slice(0, 600),
                start: s,
                end: e,
                arch: false,
                raw: '',
            });
        }
        Object.keys(data.programs).forEach(function (k) {
            data.programs[k].sort(function (a, b) { return a.start - b.start; });
        });
        return data;
    };

    // =====================================================================

    U.XtreamSource = XtreamSource;
    U.M3uSource = M3uSource;
    U.XmltvEpg = XmltvEpg;
    U.parseM3u = parseM3u;
    XmltvEpg.normalizeName = normalizeName;

    U.createSource = function (account, settings) {
        return account.type === 'xtream' ? new XtreamSource(account, settings) : new M3uSource(account, settings);
    };
})();
