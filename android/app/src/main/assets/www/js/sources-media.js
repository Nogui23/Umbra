/*
 * Media servers and folders: Jellyfin / Emby, Plex, and «Carpeta o NAS» (a folder of the device, a USB drive or a
 * shared folder of a NAS). Port of src/Umbra.Core (JellyfinSource.cs, PlexSource.cs, FolderSource.cs).
 * They only have movies and series; files are played (and downloaded) as they are stored on the server.
 */
(function () {
    'use strict';

    var util = U.util;
    var T = function () { return U.L.t.apply(null, arguments); };

    function E(s) { return encodeURIComponent(s); }

    function joinTags(list, max) {
        return util.arr(list).map(function (t) { return typeof t === 'string' ? t : (t && (t.tag || t.Name)) || ''; })
            .filter(function (t) { return t; }).slice(0, max || 8).join(', ');
    }

    /** One id per device, sent to Jellyfin and Plex so they list Umbra as a device. */
    /** The name shown for this device in Jellyfin, Emby and Plex: "Fire TV" on a Fire TV, else its maker and model. */
    function deviceName() {
        var info = U.native ? U.native.info() : {};
        if (info.fireTv) return 'Fire TV';
        // Only printable ASCII and no quotes: it goes inside an HTTP header.
        var model = String(info.model || '').replace(/[^\x20-\x7E]|"/g, '').trim();
        return model || 'Android TV';
    }

    function deviceId() {
        var id = U.store.get('deviceId', '');
        if (!id) {
            id = U.state.newId().slice(0, 16);
            U.store.set('deviceId', id);
        }
        return id;
    }

    function byName(a, b) { return a.name.localeCompare(b.name, U.L.locale(), { sensitivity: 'base' }); }

    function extOk(ext, fallback) {
        var e = String(ext || '').split(',')[0].trim().toLowerCase();
        return /^[a-z0-9]{1,5}$/.test(e) ? e : fallback;
    }

    // =====================================================================
    // Jellyfin / Emby
    // =====================================================================

    function JellyfinSource(account, settings) {
        this.account = account;
        this.settings = settings;
        this.info = null;
        this.isXtream = false;
        this.base = U.XtreamSource.normalizeServer(account.server || '');
        this.token = '';
        this.userId = '';
    }

    JellyfinSource.prototype.refreshInfo = function () { return Promise.resolve(null); };

    JellyfinSource.prototype.headers = function () {
        var identity = 'MediaBrowser Client="Umbra", Device="' + deviceName() + '", DeviceId="' + deviceId() + '", Version="' + (U.VERSION || '1.0') + '"';
        if (this.token) identity += ', Token="' + this.token + '"';
        // Jellyfin reads the first, Emby the second.
        var h = { Accept: 'application/json', Authorization: identity, 'X-Emby-Authorization': identity };
        if (this.token) h['X-Emby-Token'] = this.token;
        return h;
    };

    JellyfinSource.prototype.signIn = async function () {
        if (!this.base) throw new U.SourceError(T('Falta la dirección del servidor.'));
        var user = String(this.account.username || '').trim();
        if (!user) throw new U.SourceError(T('Falta el usuario.'));
        this.token = '';
        // Emby serves its API under /emby; Jellyfin at the root.
        var bases = /\/emby$/i.test(this.base) ? [this.base] : [this.base, this.base + '/emby'];
        var last = 0;
        for (var i = 0; i < bases.length; i++) {
            var r;
            try {
                r = await U.http.request(bases[i] + '/Users/AuthenticateByName', {
                    method: 'POST', headers: this.headers(), body: { Username: user, Pw: this.account.password || '' },
                    json: true, timeout: 20000, withStatus: true, allowStatus: [400, 404, 405, 500],
                });
            } catch (err) {
                if (err && (err.status === 401 || err.status === 403)) throw new U.SourceError(T('Usuario o contraseña incorrectos.'));
                if (err && err.invalidData) { last = 404; continue; }
                throw err;
            }
            last = r.status;
            if (r.status < 200 || r.status >= 300) continue;
            var token = util.str(r.data, 'AccessToken'), userId = util.str(util.obj(r.data, 'User'), 'Id');
            if (!token || !userId) continue;
            this.base = bases[i];
            this.token = token;
            this.userId = userId;
            return;
        }
        throw new U.SourceError(last === 404 || last === 0
            ? T('La dirección no parece ser de un servidor Jellyfin o Emby. Revisa la dirección y el puerto.')
            : T('El servidor respondió con un error {0} ({1}).', last, 'HTTP'));
    };

    /** Checked before a new account is saved, so a wrong password is not kept. */
    JellyfinSource.prototype.verify = function () { return this.signIn(); };

    JellyfinSource.prototype.get = function (path) {
        return U.http.get(this.base + path, { headers: this.headers(), json: true, timeout: 60000 });
    };

    JellyfinSource.prototype.image = function (id, kind, width) {
        return this.base + '/Items/' + E(id) + '/Images/' + kind + '?maxWidth=' + width + '&quality=90';
    };

    JellyfinSource.prototype.poster = function (item) {
        return util.obj(item, 'ImageTags').Primary ? this.image(util.str(item, 'Id'), 'Primary', 600) : '';
    };

    /** The file itself, as stored on the server. */
    JellyfinSource.prototype.stream = function (id, ext) {
        return this.base + '/Videos/' + E(id) + '/stream.' + ext + '?static=true&api_key=' + E(this.token) + '&ApiKey=' + E(this.token);
    };

    function jfExt(item) {
        var c = util.str(item, 'Container');
        if (!c) util.arr(item.MediaSources).some(function (s) { c = util.str(s, 'Container'); return !!c; });
        return extOk(c, 'mkv');
    }

    function jfAdded(item) {
        var t = Date.parse(util.str(item, 'DateCreated'));
        return isFinite(t) ? Math.floor(t / 1000) : 0;
    }

    function jfDate(item) {
        var raw = util.str(item, 'PremiereDate');
        if (raw.length >= 10) return raw.slice(0, 10);
        var y = util.int(item, 'ProductionYear');
        return y > 0 ? String(y) : '';
    }

    function jfPeople(item, type) {
        return util.arr(item.People).filter(function (p) { return String(util.str(p, 'Type')).toLowerCase() === type.toLowerCase(); })
            .map(function (p) { return util.str(p, 'Name'); }).filter(Boolean).slice(0, 8).join(', ');
    }

    JellyfinSource.prototype.loadLibrary = async function (force, progress) {
        var self = this;
        if (progress) progress(T('Conectando con el servidor…'));
        await this.signIn();
        var lib = { liveCategories: [], channels: [], movieCategories: [], movies: [], seriesCategories: [], series: [], warnings: [] };
        var cats = {};
        function categoryOf(item, kind, list) {
            var genre = util.arr(item.Genres).filter(function (g) { return typeof g === 'string' && g; })[0] || T('Sin categoría');
            var key = kind + '|' + genre;
            if (!cats[key]) { cats[key] = { id: 'g:' + genre, name: genre }; list.push(cats[key]); }
            return cats[key].id;
        }
        var fields = 'Genres,Overview,DateCreated,MediaSources';
        if (progress) progress(T('Cargando películas…'));
        var movies = await this.get('/Users/' + E(this.userId) + '/Items?IncludeItemTypes=Movie&Recursive=true&SortBy=SortName&Fields=' + fields);
        util.arr(movies.Items).forEach(function (item) {
            var id = util.str(item, 'Id');
            if (!id) return;
            var ext = jfExt(item);
            lib.movies.push({
                kind: 'movie', id: id, name: util.str(item, 'Name'), img: self.poster(item), rating: Math.round(util.num(item, 'CommunityRating') * 10) / 10,
                added: jfAdded(item), cat: categoryOf(item, 'movie', lib.movieCategories), ext: ext, url: self.stream(id, ext),
            });
        });
        if (progress) progress(T('Cargando series…'));
        var series = await this.get('/Users/' + E(this.userId) + '/Items?IncludeItemTypes=Series&Recursive=true&SortBy=SortName&Fields=' + fields);
        util.arr(series.Items).forEach(function (item) {
            var id = util.str(item, 'Id');
            if (!id) return;
            lib.series.push({
                kind: 'series', id: id, name: util.str(item, 'Name'), img: self.poster(item), rating: Math.round(util.num(item, 'CommunityRating') * 10) / 10,
                added: jfAdded(item), cat: categoryOf(item, 'series', lib.seriesCategories),
                plot: util.str(item, 'Overview').slice(0, 600), genre: joinTags(item.Genres), date: jfDate(item),
            });
        });
        lib.movieCategories.sort(byName);
        lib.seriesCategories.sort(byName);
        lib.loadedAt = Date.now();
        return U.finishLibrary(lib);
    };

    JellyfinSource.prototype.movieDetail = async function (movie) {
        if (!this.token) await this.signIn();
        var item = await this.get('/Users/' + E(this.userId) + '/Items/' + E(movie.id));
        var minutes = Math.floor(util.num(item, 'RunTimeTicks') / 600000000);
        return {
            name: util.firstNonEmpty(util.str(item, 'Name'), movie.name),
            plot: util.str(item, 'Overview'),
            genre: joinTags(item.Genres),
            director: jfPeople(item, 'Director'),
            cast: jfPeople(item, 'Actor'),
            date: jfDate(item),
            duration: minutes > 0 ? String(minutes) : '',
            country: joinTags(item.ProductionLocations),
            rating: util.num(item, 'CommunityRating'),
            poster: util.firstNonEmpty(this.poster(item), movie.img),
            backdrop: util.arr(item.BackdropImageTags).length > 0 ? this.image(movie.id, 'Backdrop', 1600) : '',
        };
    };

    JellyfinSource.prototype.seriesDetail = async function (series) {
        var self = this;
        if (!this.token) await this.signIn();
        var show = await this.get('/Users/' + E(this.userId) + '/Items/' + E(series.id));
        var eps = await this.get('/Shows/' + E(series.id) + '/Episodes?UserId=' + E(this.userId) + '&Fields=Overview,MediaSources');
        var seasons = {};
        util.arr(eps.Items).forEach(function (item) {
            var id = util.str(item, 'Id');
            // Episodes the server only knows about (not on disk) cannot be played.
            if (!id || util.str(item, 'LocationType').toLowerCase() === 'virtual') return;
            var n = item.ParentIndexNumber !== undefined && item.ParentIndexNumber !== null ? util.int(item, 'ParentIndexNumber') : 1;
            var season = seasons[n] || (seasons[n] = { number: n, name: n === 0 ? util.firstNonEmpty(util.str(item, 'SeasonName'), T('Especiales')) : '', cover: '', episodes: [] });
            var ext = jfExt(item);
            season.episodes.push({
                id: id, title: util.str(item, 'Name'), season: n,
                num: item.IndexNumber !== undefined && item.IndexNumber !== null ? util.int(item, 'IndexNumber') : season.episodes.length + 1,
                plot: util.str(item, 'Overview'), img: self.poster(item), secs: Math.floor(util.num(item, 'RunTimeTicks') / 10000000),
                ext: ext, url: self.stream(id, ext),
            });
        });
        return {
            name: util.firstNonEmpty(util.str(show, 'Name'), series.name),
            plot: util.firstNonEmpty(util.str(show, 'Overview'), series.plot),
            genre: joinTags(show.Genres),
            director: jfPeople(show, 'Director'),
            cast: jfPeople(show, 'Actor'),
            date: jfDate(show),
            rating: util.num(show, 'CommunityRating'),
            cover: util.firstNonEmpty(this.poster(show), series.img),
            backdrop: util.arr(show.BackdropImageTags).length > 0 ? this.image(series.id, 'Backdrop', 1600) : '',
            seasons: sortSeasons(seasons),
        };
    };

    /**
     * Tells the server what is playing: start, progress (also on pause and seek) and stop. Errors are ignored;
     * playback must never depend on this.
     */
    JellyfinSource.prototype.report = function (itemId, stage, positionMs, paused) {
        if (!this.token || !itemId) return;
        var path = stage === 'start' ? '/Sessions/Playing' : stage === 'stop' ? '/Sessions/Playing/Stopped' : '/Sessions/Playing/Progress';
        U.http.request(this.base + path, {
            method: 'POST', headers: this.headers(), timeout: 10000, allowStatus: [400, 404, 500],
            body: { ItemId: itemId, MediaSourceId: itemId, PositionTicks: Math.max(0, Math.round(positionMs)) * 10000, IsPaused: !!paused, IsMuted: false, CanSeek: true, PlayMethod: 'DirectPlay' },
        }).catch(function (err) { U.log('No se pudo avisar al servidor de la reproducción', err); });
    };

    function sortSeasons(map) {
        return Object.keys(map).map(Number).sort(function (a, b) {
            // Specials (season 0) go last.
            if ((a === 0) !== (b === 0)) return a === 0 ? 1 : -1;
            return a - b;
        }).map(function (n) {
            var s = map[n];
            s.episodes.sort(function (a, b) { return a.num - b.num; });
            return s;
        });
    }

    // =====================================================================
    // Plex
    // =====================================================================

    var PLEX_TV = 'https://plex.tv';

    function plexHeaders(token) {
        var h = {
            Accept: 'application/json', 'X-Plex-Client-Identifier': deviceId(), 'X-Plex-Product': 'Umbra',
            'X-Plex-Version': U.VERSION || '1.0', 'X-Plex-Device-Name': 'Umbra (' + deviceName() + ')', 'X-Plex-Platform': 'Android',
        };
        if (token) h['X-Plex-Token'] = token;
        return h;
    }

    function PlexSource(account, settings) {
        this.account = account;
        this.settings = settings;
        this.info = null;
        this.isXtream = false;
        this.base = String(account.server || '').trim() ? U.XtreamSource.normalizeServer(account.server) : '';
        this.token = String(account.token || account.password || '').trim();
    }

    PlexSource.prototype.refreshInfo = function () { return Promise.resolve(null); };

    /**
     * Asks plex.tv for a token with the Plex user and password (plus the code, for two-step verification). The
     * password is only sent to plex.tv and is not kept.
     */
    PlexSource.signIn = async function (user, password, code) {
        var form = 'login=' + E(user) + '&password=' + E(password) + (String(code || '').trim() ? '&verificationCode=' + E(String(code).trim()) : '');
        var r = await U.http.request(PLEX_TV + '/api/v2/users/signin', {
            method: 'POST', headers: plexHeaders(null), body: form, contentType: 'application/x-www-form-urlencoded',
            timeout: 25000, withStatus: true, allowStatus: [400, 401, 403, 422, 429],
        });
        if (r.status >= 200 && r.status < 300) {
            var data = null;
            try { data = JSON.parse(r.data); } catch (e) { data = null; }
            var token = data ? util.str(data, 'authToken') : '';
            if (token) return token;
            throw new U.SourceError(T('Plex no devolvió datos válidos.'));
        }
        if (/1029|verification/i.test(r.data || '')) throw new U.SourceError(T('Tu cuenta de Plex usa verificación en dos pasos: escribe el código de tu app de autenticación.'));
        if (r.status === 429) throw new U.SourceError(T('Plex ha bloqueado temporalmente los intentos de inicio de sesión. Espera unos minutos.'));
        throw new U.SourceError(T('Usuario o contraseña de Plex incorrectos.'));
    };

    PlexSource.prototype.probe = function (server, token, ms) {
        return U.http.request(server + '/library/sections', { headers: plexHeaders(token), timeout: ms, withStatus: true, allowStatus: [401, 403, 404, 500] })
            .then(function (r) { return r.status; });
    };

    /**
     * Finds the server and the token it accepts. With a server address it is tried as written; if the token is one
     * of a Plex account (not of that server), or no address was given, plex.tv is asked for the account's servers
     * and the first that answers is used: home network first, then from outside, relays last.
     */
    PlexSource.prototype.connect = async function () {
        if (!this.token) throw new U.SourceError(T('Falta el token de Plex.'));
        if (this.base) {
            var status;
            try {
                status = await this.probe(this.base, this.token, 12000);
            } catch (err) {
                throw new U.SourceError(T('No se pudo conectar con el servidor Plex. Revisa la dirección (por ejemplo, http://192.168.1.10:32400).'));
            }
            if (status === 200) return;
            if (status !== 401 && status !== 403) throw new U.SourceError(T('La dirección no parece ser de un servidor Plex. Revisa la dirección y el puerto (normalmente 32400).'));
        }
        var servers;
        try {
            servers = await U.http.get(PLEX_TV + '/api/v2/resources?includeHttps=1&includeRelay=1', { headers: plexHeaders(this.token), json: true, timeout: 25000 });
        } catch (err) {
            if (err && (err.status === 401 || err.status === 403)) throw new U.SourceError(T('Plex ha rechazado el token. Comprueba que es correcto o inicia sesión con usuario y contraseña.'));
            throw err;
        }
        var wantedHost = this.base ? util.hostOf(this.base).replace(/:\d+$/, '') : null;
        var candidates = [], self = this;
        util.arr(servers).forEach(function (server) {
            if (util.str(server, 'provides').toLowerCase().indexOf('server') < 0) return;
            var token = util.firstNonEmpty(util.str(server, 'accessToken'), self.token);
            var conns = util.arr(server.connections);
            if (wantedHost && conns.some(function (c) { return util.str(c, 'address') === wantedHost || util.str(c, 'uri').toLowerCase().indexOf(wantedHost.toLowerCase()) >= 0; })) {
                candidates.push({ uri: self.base, token: token, order: 0 });
            }
            conns.forEach(function (c) {
                var uri = util.str(c, 'uri').replace(/\/+$/, '');
                if (!/^https?:\/\//i.test(uri)) return;
                candidates.push({ uri: uri, token: token, order: util.bool(c, 'relay') ? 3 : util.bool(c, 'local') ? 1 : 2 });
            });
        });
        if (candidates.length === 0) throw new U.SourceError(T('Esta cuenta de Plex no tiene ningún servidor.'));
        candidates.sort(function (a, b) { return a.order - b.order; });
        for (var i = 0; i < candidates.length; i++) {
            try {
                if (await this.probe(candidates[i].uri, candidates[i].token, 6000) !== 200) continue;
            } catch (err) {
                continue;
            }
            this.base = candidates[i].uri;
            this.token = candidates[i].token;
            return;
        }
        throw new U.SourceError(T('No se pudo conectar con ningún servidor de tu cuenta de Plex. Comprueba que está encendido y que este dispositivo llega a él.'));
    };

    /** Checked before a new account is saved; keeps the server that answered and the token it accepts. */
    PlexSource.prototype.verify = async function () {
        await this.connect();
        this.account.server = this.base;
        this.account.token = this.token;
    };

    PlexSource.prototype.get = async function (path) {
        try {
            var root = await U.http.get(this.base + path, { headers: plexHeaders(this.token), json: true, timeout: 60000 });
            return util.obj(root, 'MediaContainer');
        } catch (err) {
            if (err && (err.status === 401 || err.status === 403)) throw new U.SourceError(T('Plex ha rechazado el token. Comprueba que es correcto o inicia sesión con usuario y contraseña.'));
            throw err;
        }
    };

    PlexSource.prototype.picture = function (path) {
        return path ? this.base + path + (path.indexOf('?') >= 0 ? '&' : '?') + 'X-Plex-Token=' + E(this.token) : '';
    };

    /** The file itself: the first part of the first version the server has. */
    PlexSource.prototype.fileOf = function (item) {
        var self = this, found = { url: '', ext: 'mkv' };
        util.arr(item.Media).some(function (media) {
            return util.arr(media.Part).some(function (part) {
                var key = util.str(part, 'key');
                if (!key) return false;
                var fromKey = (/\.([A-Za-z0-9]{1,5})$/.exec(key) || [])[1];
                found = { url: self.base + key + '?X-Plex-Token=' + E(self.token), ext: extOk(util.firstNonEmpty(util.str(part, 'container'), util.str(media, 'container'), fromKey), 'mkv') };
                return true;
            });
        });
        return found;
    };

    function plexRating(item) {
        var a = util.num(item, 'audienceRating');
        return a > 0 ? a : util.num(item, 'rating');
    }

    function plexDate(item) {
        var raw = util.str(item, 'originallyAvailableAt');
        if (raw.length >= 10) return raw.slice(0, 10);
        var y = util.int(item, 'year');
        return y > 0 ? String(y) : '';
    }

    PlexSource.prototype.loadLibrary = async function (force, progress) {
        var self = this;
        if (progress) progress(T('Conectando con el servidor…'));
        await this.connect();
        // The token that worked (it may be the server's own) is kept, never the password.
        if (this.account.token !== this.token) {
            this.account.token = this.token;
            U.state.saveAccounts();
        }
        var lib = { liveCategories: [], channels: [], movieCategories: [], movies: [], seriesCategories: [], series: [], warnings: [] };
        var sections = await this.get('/library/sections');
        var dirs = util.arr(sections.Directory);
        for (var i = 0; i < dirs.length; i++) {
            var section = dirs[i];
            var key = util.str(section, 'key'), type = util.str(section, 'type');
            if (!key || (type !== 'movie' && type !== 'show')) continue;
            // Each Plex library («Películas», «Infantil»…) is a category.
            var category = { id: 's:' + key, name: util.str(section, 'title') };
            if (progress) progress(T('Cargando «{0}»…', category.name));
            var all = await this.get('/library/sections/' + E(key) + '/all?type=' + (type === 'movie' ? 1 : 2));
            if (type === 'movie') {
                lib.movieCategories.push(category);
                util.arr(all.Metadata).forEach(function (item) {
                    var f = self.fileOf(item), id = util.str(item, 'ratingKey');
                    if (!id || !f.url) return;
                    lib.movies.push({
                        kind: 'movie', id: id, name: util.str(item, 'title'), img: self.picture(util.str(item, 'thumb')),
                        rating: Math.round(plexRating(item) * 10) / 10, added: util.int(item, 'addedAt'), cat: category.id, ext: f.ext, url: f.url,
                    });
                });
            } else {
                lib.seriesCategories.push(category);
                util.arr(all.Metadata).forEach(function (item) {
                    var id = util.str(item, 'ratingKey');
                    if (!id) return;
                    lib.series.push({
                        kind: 'series', id: id, name: util.str(item, 'title'), img: self.picture(util.str(item, 'thumb')),
                        rating: Math.round(plexRating(item) * 10) / 10, added: util.int(item, 'addedAt'), cat: category.id,
                        plot: util.str(item, 'summary').slice(0, 600), genre: joinTags(item.Genre, 3), date: plexDate(item),
                    });
                });
            }
        }
        lib.loadedAt = Date.now();
        return U.finishLibrary(lib);
    };

    PlexSource.prototype.item = async function (id) {
        if (!this.base) await this.connect();
        var c = await this.get('/library/metadata/' + E(id));
        return util.arr(c.Metadata)[0] || {};
    };

    PlexSource.prototype.movieDetail = async function (movie) {
        var item = await this.item(movie.id);
        var minutes = Math.floor(util.num(item, 'duration') / 60000);
        return {
            name: util.firstNonEmpty(util.str(item, 'title'), movie.name), plot: util.str(item, 'summary'),
            genre: joinTags(item.Genre, 4), director: joinTags(item.Director, 3), cast: joinTags(item.Role),
            date: plexDate(item), duration: minutes > 0 ? String(minutes) : '', country: joinTags(item.Country, 3),
            rating: plexRating(item), poster: util.firstNonEmpty(this.picture(util.str(item, 'thumb')), movie.img),
            backdrop: this.picture(util.str(item, 'art')),
        };
    };

    PlexSource.prototype.seriesDetail = async function (series) {
        var self = this;
        var show = await this.item(series.id);
        var leaves = await this.get('/library/metadata/' + E(series.id) + '/allLeaves');
        var seasons = {};
        util.arr(leaves.Metadata).forEach(function (item) {
            var f = self.fileOf(item), id = util.str(item, 'ratingKey');
            if (!id || !f.url) return;
            var n = item.parentIndex !== undefined ? util.int(item, 'parentIndex') : 1;
            var season = seasons[n] || (seasons[n] = { number: n, name: n === 0 ? T('Especiales') : '', cover: '', episodes: [] });
            season.episodes.push({
                id: id, title: util.str(item, 'title'), season: n,
                num: item.index !== undefined ? util.int(item, 'index') : season.episodes.length + 1,
                plot: util.str(item, 'summary'), img: self.picture(util.str(item, 'thumb')),
                secs: Math.floor(util.num(item, 'duration') / 1000), ext: f.ext, url: f.url,
            });
        });
        return {
            name: util.firstNonEmpty(util.str(show, 'title'), series.name), plot: util.firstNonEmpty(util.str(show, 'summary'), series.plot),
            genre: joinTags(show.Genre, 4), director: joinTags(show.Director, 3), cast: joinTags(show.Role), date: plexDate(show),
            rating: plexRating(show), cover: util.firstNonEmpty(this.picture(util.str(show, 'thumb')), series.img),
            backdrop: this.picture(util.str(show, 'art')), seasons: sortSeasons(seasons),
        };
    };

    // =====================================================================
    // Folder or NAS
    // =====================================================================

    var VIDEO_EXT = ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'm4v', 'flv', 'webm', 'mpg', 'mpeg', 'ts', 'm2ts'];
    var PICTURE_EXT = ['jpg', 'jpeg', 'png', 'webp'];
    var POSTER_NAMES = ['poster', 'folder', 'cover', 'movie', 'show'];
    var EPISODE_RE = /^(.*?)[\s._\-\[\(]*(?:S(\d{1,2})[\s._\-]*E(\d{1,4})|(?:^|[^\dx])(\d{1,2})x(\d{2,4})(?!\d))(.*)$/i;
    var SEASON_DIR_RE = /^(?:season|temporada|temp|staffel|saison|s)[\s._\-]*\d{1,3}$|^specials$|^especiales$/i;
    var RELEASE_TAGS_RE = /\b(480p|576p|720p|1080p|2160p|4k|uhd|bluray|blu-ray|bdrip|brrip|webrip|web-dl|webdl|hdtv|dvdrip|hdrip|x264|x265|h264|h265|hevc|xvid|remux)\b.*$/i;

    /** «The.Movie.2019.1080p.x264» → «The Movie 2019». */
    function clean(name) {
        var text = String(name).replace(/[._]/g, ' ').replace(RELEASE_TAGS_RE, '');
        text = text.replace(/\(\s*\)|\[\s*\]/g, ' ').split(' ').filter(Boolean).join(' ');
        // Brackets at the ends are dropped only when left without their partner (after removing "[1080p]"…),
        // so "Movie (2023)" keeps its year.
        function count(c) { return text.split(c).length - 1; }
        for (var guard = 0; guard < 20; guard++) {
            var before = text;
            text = text.replace(/^[\s\-]+|[\s\-]+$/g, '');
            var first = text.charAt(0), last = text.charAt(text.length - 1);
            if (first === ')' || first === ']' || last === '(' || last === '[') text = first === ')' || first === ']' ? text.slice(1) : text.slice(0, -1);
            else if (last === ')' && count(')') > count('(')) text = text.slice(0, -1);
            else if (last === ']' && count(']') > count('[')) text = text.slice(0, -1);
            else if (first === '(' && count('(') > count(')')) text = text.slice(1);
            else if (first === '[' && count('[') > count(']')) text = text.slice(1);
            if (text === before) break;
        }
        return text;
    }

    function ext(path) { var m = /\.([A-Za-z0-9]{1,5})$/.exec(path); return m ? m[1].toLowerCase() : ''; }
    function dirOf(path) { var i = path.replace(/\/+$/, '').lastIndexOf('/'); return i > 0 ? path.slice(0, i) : path; }
    function nameOf(path) { return decodeName(path.replace(/\/+$/, '').slice(path.replace(/\/+$/, '').lastIndexOf('/') + 1)); }
    function stem(path) { return nameOf(path).replace(/\.[^.]*$/, ''); }
    function decodeName(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

    function FolderSource(account, settings) {
        this.account = account;
        this.settings = settings;
        this.info = null;
        this.isXtream = false;
        this.root = String(account.folder || '').trim().replace(/^"+|"+$/g, '').replace(/\/+$/, '');
        this.seriesDetails = {};
    }

    FolderSource.prototype.refreshInfo = function () { return Promise.resolve(null); };

    /** smb://host/share → smb://user:password@host/share (the password is never stored inside the address). */
    FolderSource.prototype.withAuth = function (url) {
        var a = this.account;
        if (!/^[a-z]+:\/\//i.test(url) || /^file:/i.test(url) || !a.username) return url;
        return url.replace(/^([a-z]+:\/\/)([^\/@]*@)?/i, '$1' + E(a.username) + (a.password ? ':' + E(a.password) : '') + '@');
    };

    FolderSource.scan = function (location) {
        return new Promise(function (resolve, reject) {
            if (!U.native || !U.native.available) { reject(new U.SourceError(T('Las carpetas solo se pueden leer en la app de Android.'))); return; }
            var id = U.state.newId();
            var off = U.native.on('folderScan', function (r) {
                if (!r || r.id !== id) return;
                off();
                if (r.ok) resolve(r.files || []);
                else reject(new U.SourceError(r.error || T('No se pudo abrir la carpeta.')));
            });
            U.native.call('scanFolder', [id, location]);
        });
    };

    /** Checked before a new account is saved, so a wrong folder is not kept (like Windows). */
    FolderSource.prototype.verify = function () {
        var root = this.root, location = this.withAuth(root || '');
        return new Promise(function (resolve, reject) {
            if (!root) { reject(new U.SourceError(T('Falta la carpeta.'))); return; }
            if (!U.native || !U.native.available) { reject(new U.SourceError(T('Las carpetas solo se pueden leer en la app de Android.'))); return; }
            var id = U.state.newId();
            var off = U.native.on('folder', function (r) {
                if (!r || r.id !== id) return;
                off();
                if (r.ok) resolve();
                else reject(new U.SourceError(r.error || T('No se pudo abrir la carpeta.')));
            });
            U.native.call('browse', [id, location]);
        });
    };

    FolderSource.prototype.loadLibrary = async function (force, progress) {
        var root = this.root;
        if (!root) throw new U.SourceError(T('Falta la carpeta.'));
        if (progress) progress(T('Buscando vídeos en la carpeta…'));
        var files = await FolderSource.scan(this.withAuth(root));
        var videos = files.filter(function (f) { return VIDEO_EXT.indexOf(ext(f.path)) >= 0; })
            .sort(function (a, b) { return a.path.toLowerCase() < b.path.toLowerCase() ? -1 : 1; });
        if (videos.length === 0) throw new U.SourceError(T('No se ha encontrado ningún vídeo en la carpeta.'));
        var pictures = {};
        files.forEach(function (f) {
            if (PICTURE_EXT.indexOf(ext(f.path)) < 0) return;
            (pictures[dirOf(f.path).toLowerCase()] = pictures[dirOf(f.path).toLowerCase()] || []).push(f.path);
        });
        return this.build(root, videos, pictures);
    };

    FolderSource.prototype.pictureUrl = function (path) {
        if (!path) return '';
        return /^\//.test(path) ? '/local/file?p=' + E(path) : '';   // pictures of a NAS are not shown
    };

    FolderSource.prototype.build = function (root, videos, pictures) {
        var self = this;
        var lib = { liveCategories: [], channels: [], movieCategories: [], movies: [], seriesCategories: [], series: [], warnings: [] };
        var cats = {}, shows = {};
        var rootKey = root.toLowerCase();
        // Paths of a NAS come without the user; compare them without it too.
        var rootPlain = rootKey.replace(/^([a-z]+:\/\/)[^\/@]*@/i, '$1');

        function categoryId(kind, name) {
            var k = kind + '|' + name;
            if (!cats[k]) { cats[k] = { id: 'g:' + name, name: name }; (kind === 'movie' ? lib.movieCategories : lib.seriesCategories).push(cats[k]); }
            return cats[k].id;
        }
        function isRoot(dir) { var d = dir.toLowerCase(); return d === rootKey || d === rootPlain; }
        function relative(path) {
            var low = path.toLowerCase();
            var base = low.indexOf(rootPlain) === 0 ? rootPlain : rootKey;
            return path.slice(base.length).replace(/^\/+/, '');
        }
        function picturesIn(dir) { return pictures[dir.toLowerCase()] || []; }
        // A picture named like the video, or a poster of the folder.
        function pictureFor(dir, base) {
            var found = picturesIn(dir);
            if (base) {
                var b = base.toLowerCase();
                var same = found.filter(function (f) { var s = stem(f).toLowerCase(); return s === b || s === b + '-poster'; })[0];
                if (same) return same;
            }
            return found.filter(function (f) { return POSTER_NAMES.indexOf(stem(f).toLowerCase()) >= 0; })[0] || '';
        }
        // The first folder under the root groups the content («Películas», «Infantil»…).
        function groupOf(path) {
            var parts = relative(path).split('/');
            return parts.length > 1 ? decodeName(parts[0]) : T('Sin categoría');
        }

        videos.forEach(function (f) {
            var path = f.path, dir = dirOf(path), base = stem(path);
            var id = util.shortHash(relative(path).toLowerCase());
            var e = ext(path);
            var added = f.modified > 0 ? Math.floor(f.modified / 1000) : 0;
            var m = EPISODE_RE.exec(base);
            if (!m) {
                var pic = pictureFor(dir, base);
                var alone = !isRoot(dir);
                lib.movies.push({
                    kind: 'movie', id: id, name: util.firstNonEmpty(clean(base), base),
                    img: pic && (alone || stem(pic).toLowerCase().indexOf(base.toLowerCase()) === 0) ? self.pictureUrl(pic) : '',
                    rating: 0, cat: categoryId('movie', groupOf(path)), added: added, ext: e, url: path,
                });
                return;
            }
            // The series is the folder that holds its seasons; without folders, the name written before «S01E02».
            var showDir = SEASON_DIR_RE.test(nameOf(dir)) ? dirOf(dir) : dir;
            var named = clean(m[1]);
            var own = !isRoot(showDir);
            var showName = named || (own ? clean(nameOf(showDir)) : base);
            var key = (own ? showDir : root) + '|' + showName;
            var show = shows[key];
            if (!show) {
                var cover = own ? self.pictureUrl(pictureFor(showDir, null)) : '';
                var item = { kind: 'series', id: util.shortHash('series:' + key.toLowerCase()), name: showName, img: cover, rating: 0, cat: categoryId('series', groupOf(path)), added: added, plot: '', genre: '', date: '' };
                show = shows[key] = { item: item, seasons: {} };
                lib.series.push(item);
            }
            var sn = parseInt(m[2] || m[4], 10), en = parseInt(m[3] || m[5], 10);
            var season = show.seasons[sn] || (show.seasons[sn] = { number: sn, name: '', cover: '', episodes: [] });
            var title = clean(m[6] || '');
            var still = pictureFor(dir, base);
            season.episodes.push({
                id: id, title: title || T('Episodio {0}', en), season: sn, num: en, plot: '', secs: 0, ext: e, url: path,
                img: still && stem(still).toLowerCase().indexOf(base.toLowerCase()) === 0 ? self.pictureUrl(still) : '',
            });
        });

        this.seriesDetails = {};
        Object.keys(shows).forEach(function (k) {
            var s = shows[k];
            self.seriesDetails[s.item.id] = { name: s.item.name, cover: s.item.img, seasons: sortSeasons(s.seasons) };
        });
        lib.loadedAt = Date.now();
        return U.finishLibrary(lib);
    };

    FolderSource.prototype.movieDetail = function (movie) {
        return Promise.resolve({ name: movie.name, poster: movie.img, plot: '', genre: '', director: '', cast: '', date: '', duration: '', country: '', rating: 0, backdrop: '' });
    };

    FolderSource.prototype.seriesDetail = function (series) {
        var d = this.seriesDetails[series.id] || { name: series.name, cover: series.img, seasons: [] };
        return Promise.resolve({ name: d.name, cover: d.cover, seasons: d.seasons, plot: '', genre: '', director: '', cast: '', date: '', rating: 0, backdrop: '' });
    };

    FolderSource.prototype.movieUrl = function (movie) { return this.withAuth(movie.url || ''); };
    FolderSource.prototype.episodeUrl = function (episode) { return this.withAuth(episode.url || ''); };
    /** Files of a folder are already on the device or the home network: they are not downloaded. */
    FolderSource.prototype.noDownloads = true;

    // ----- What every media source has in common -----

    JellyfinSource.prototype.saveState = function () { return { base: this.base, token: this.token, userId: this.userId }; };
    JellyfinSource.prototype.restoreState = function (s) { if (s) { this.base = s.base || this.base; this.token = s.token || ''; this.userId = s.userId || ''; } };
    PlexSource.prototype.saveState = function () { return { base: this.base, token: this.token }; };
    PlexSource.prototype.restoreState = function (s) { if (s) { this.base = s.base || this.base; this.token = s.token || this.token; } };
    FolderSource.prototype.saveState = function () { return { series: this.seriesDetails }; };
    FolderSource.prototype.restoreState = function (s) { this.seriesDetails = (s && s.series) || {}; };

    var CACHE_VERSION = 1;

    [JellyfinSource, PlexSource, FolderSource].forEach(function (S) {
        var p = S.prototype;
        var fetchLibrary = p.loadLibrary;
        // Same as the IPTV lists: the copy kept on the device is used while it is fresh, and also when the server
        // does not answer (with a warning).
        p.loadLibrary = async function (force, progress) {
            var key = 'lib:' + this.account.id;
            var cached = await U.cache.get(key);
            if (cached && cached.v !== CACHE_VERSION) cached = null;
            var maxAge = Math.max(1, this.settings.cacheHours || 24) * 3600000;
            if (!force && cached && Date.now() - cached.time < maxAge) {
                if (progress) progress(T('Cargando {0}…', T('el contenido guardado')));
                this.restoreState(cached.state);
                return U.indexLibrary(cached.lib);
            }
            var lib;
            try {
                lib = await fetchLibrary.call(this, force, progress);
            } catch (err) {
                if (!cached || force) throw err;
                U.log('No se pudo actualizar el contenido; se usa el guardado', err);
                this.restoreState(cached.state);
                cached.lib.warnings = [T('No se pudo actualizar el contenido: {0}', U.friendly(err))];
                return U.indexLibrary(cached.lib);
            }
            U.cache.put(key, { v: CACHE_VERSION, time: Date.now(), lib: lib, state: this.saveState() });
            return lib;
        };
        p.epg = function () { return Promise.resolve([]); };
        p.liveUrl = function () { return ''; };
        if (!p.movieUrl) p.movieUrl = function (movie) { return movie.url || ''; };
        if (!p.episodeUrl) p.episodeUrl = function (episode) { return episode.url || ''; };
        p.catchupUrl = function () { return null; };
    });

    U.JellyfinSource = JellyfinSource;
    U.PlexSource = PlexSource;
    U.FolderSource = FolderSource;

    var create = U.createSource;
    U.createSource = function (account, settings) {
        switch (account.type) {
            case 'jellyfin': return new JellyfinSource(account, settings);
            case 'plex': return new PlexSource(account, settings);
            case 'folder': return new FolderSource(account, settings);
            default: return create(account, settings);
        }
    };
})();
