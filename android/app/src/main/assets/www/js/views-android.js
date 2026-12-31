/*
 * What the Android / Fire TV app adds to the screens of views.js: the folder browser of «Carpeta o NAS», backups
 * (same file as the Windows app, so they move between both), updates installed from GitHub, and the settings that
 * go with them (downloads, network buffer, backups, updates).
 */
(function () {
    'use strict';

    var ui = U.ui, h = ui.h, util = U.util, S = U.state, V = U.views;
    var T = function () { return U.L.t.apply(null, arguments); };
    var N = U.native;

    function size(bytes) { return U.downloads ? U.downloads.size(bytes) : String(bytes); }

    // =====================================================================
    // Folder browser («Carpeta o NAS»)
    // =====================================================================

    function withAuth(url, user, pass) {
        if (!user || !/^[a-z]+:\/\//i.test(url) || /^file:/i.test(url)) return url;
        return url.replace(/^([a-z]+:\/\/)([^\/@]*@)?/i, '$1' + encodeURIComponent(user) + (pass ? ':' + encodeURIComponent(pass) : '') + '@');
    }

    function withoutAuth(url) { return String(url).replace(/^([a-z]+:\/\/)[^\/@]*@/i, '$1'); }

    function browse(location) {
        return new Promise(function (resolve, reject) {
            var id = S.newId();
            var off = N.on('folder', function (r) {
                if (!r || r.id !== id) return;
                off();
                if (r.ok) resolve(r.entries || []);
                else reject(new U.SourceError(r.error || T('No se pudo abrir la carpeta.')));
            });
            N.call('browse', [id, location]);
        });
    }

    /**
     * Lets the user walk to a folder of the device, a USB drive or a NAS. start: a network address to begin with
     * (smb://…), or '' for the device's own folders. Resolves with the folder (without user and password) or null.
     */
    V.pickFolder = function (start, user, pass) {
        return new Promise(function (resolve) {
            var pathEl = h('div.picker-path');
            var listEl = h('div.picker-list.scroll-y.nav-group');
            var useBtn = ui.button(T('Usar esta carpeta'), 'check', function () { if (current) done(current); }, 'primary');
            var stack = [], current = null, screen, token = 0;
            var done = function (v) { ui.pop(screen); resolve(v ? withoutAuth(v) : null); };

            function row(icon, name, onClick) {
                return h('div.picker-row.f', { tabIndex: -1, onclick: onClick }, ui.icon(icon), h('span.row-name', { text: name }));
            }

            function showRoots() {
                stack = [];
                current = null;
                useBtn.classList.add('disabled');
                pathEl.textContent = T('Elige dónde buscar');
                ui.clear(listEl);
                var askRow = U.storage.row(row, showRoots);
                if (askRow) listEl.appendChild(askRow);
                N.json('fileRoots', [], []).forEach(function (r) { listEl.appendChild(row('folder', T(r.label, r.n), function () { open(r.path); })); });
                ui.focusFirst(listEl);
            }

            async function open(location) {
                var mine = ++token;
                pathEl.textContent = withoutAuth(location);
                ui.clear(listEl).appendChild(h('div.empty.small', { text: T('Abriendo la carpeta…') }));
                var entries;
                try {
                    entries = await browse(withAuth(location, user, pass));
                } catch (err) {
                    if (mine !== token) return;
                    ui.clear(listEl).appendChild(row('back', T('Atrás'), back));
                    listEl.appendChild(h('div.error-box', { text: U.friendly(err) }));
                    ui.focusFirst(listEl);
                    return;
                }
                if (mine !== token) return;
                stack.push(location);
                current = location;
                useBtn.classList.remove('disabled');
                ui.clear(listEl).appendChild(row('back', T('Atrás'), back));
                var dirs = entries.filter(function (e) { return e.dir; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
                var videos = entries.filter(function (e) { return !e.dir && /\.(mp4|mkv|avi|mov|wmv|m4v|flv|webm|mpg|mpeg|ts|m2ts)$/i.test(e.name); });
                dirs.forEach(function (e) { listEl.appendChild(row('folder', e.name, function () { open(withoutAuth(e.url)); })); });
                if (videos.length > 0) listEl.appendChild(h('div.note.small', { text: videos.length === 1 ? T('1 vídeo en esta carpeta') : T('{0} vídeos en esta carpeta', videos.length) }));
                if (dirs.length === 0 && videos.length === 0) listEl.appendChild(h('div.empty.small', { text: T('Esta carpeta está vacía.') }));
                ui.focus(listEl.children[Math.min(1, listEl.children.length - 1)]);
            }

            function back() {
                token++;
                stack.pop();
                if (stack.length === 0) { if (start) done(null); else showRoots(); return; }
                open(stack.pop());
            }

            screen = {
                el: h('div.sheet-layer', h('div.sheet.picker',
                    h('div.sheet-title', { text: T('Elige la carpeta') }),
                    h('div.sheet-message', { text: T('Entra en la carpeta que tiene tus películas y series y pulsa «Usar esta carpeta».') }),
                    pathEl, listEl,
                    h('div.sheet-actions.nav-group', useBtn, ui.button(T('Cancelar'), null, function () { done(null); })))),
                overlay: true,
                focus: function () { return ui.focusFirst(listEl); },
                onBack: function () { if (stack.length > 0) back(); else done(null); },
            };
            ui.push(screen);
            if (start) open(start);
            else U.storage.ensure().then(showRoots);
        });
    };

    // =====================================================================
    // Backups: the same file as Backup.cs of the Windows app
    // =====================================================================

    var TYPE_TO_WIN = { xtream: 'Xtream', m3u: 'M3U', jellyfin: 'Jellyfin', folder: 'Folder', plex: 'Plex' };
    var WIN_TO_TYPE = { xtream: 'xtream', m3u: 'm3u', jellyfin: 'jellyfin', folder: 'folder', plex: 'plex', 0: 'xtream', 1: 'm3u', 2: 'jellyfin', 3: 'folder', 4: 'plex' };
    var LIBRARY = 'library';

    function iso(ms) { return new Date(ms > 0 ? ms : 0).toISOString(); }
    function ms(text) { var t = Date.parse(text); return isFinite(t) ? t : 0; }
    function keysOf(set) { return Object.keys(set || {}).filter(function (k) { return set[k]; }); }

    function storedData(accountId, profileId) {
        if (S.account && S.account.id === accountId && S.profile && S.profile.id === profileId) return S.data;
        var d = U.store.get('userdata.' + accountId + '@' + profileId, null) || {};
        return {
            favorites: d.favorites || {}, resume: d.resume || {}, resumeAt: d.resumeAt || {}, series: d.series || {},
            watched: d.watched || {}, recentChannels: d.recentChannels || [], lastChannelId: d.lastChannelId || null,
        };
    }

    function toWin(d, locks) {
        var resumeUtc = {}, series = {};
        Object.keys(d.resume).forEach(function (k) { resumeUtc[k] = iso(d.resumeAt[k]); });
        Object.keys(d.series).forEach(function (k) {
            var s = d.series[k] || {};
            series[k] = { Episode: s.episode || '', Label: s.label || '', Utc: iso(s.at) };
        });
        return {
            Favorites: keysOf(d.favorites), Resume: d.resume, ResumeUtc: resumeUtc, Series: series, Watched: keysOf(d.watched),
            LockedCategories: locks || [], RecentChannels: d.recentChannels || [], LastChannelId: d.lastChannelId || null,
        };
    }

    /** Adds what is in a copied UserData to ours; where both have something, the newest wins. */
    function merge(into, w) {
        if (!w || typeof w !== 'object') return;
        util.arr(w.Favorites).forEach(function (k) { if (typeof k === 'string') into.favorites[k] = 1; });
        util.arr(w.Watched).forEach(function (k) { if (typeof k === 'string') into.watched[k] = 1; });
        var resume = w.Resume || {}, when = w.ResumeUtc || {};
        Object.keys(resume).forEach(function (k) {
            var v = +resume[k], at = ms(when[k]);
            if (!(v >= 0)) return;
            if (into.resume[k] !== undefined && (into.resumeAt[k] || 0) >= at) return;
            into.resume[k] = v;
            into.resumeAt[k] = at;
        });
        var series = w.Series || {};
        Object.keys(series).forEach(function (k) {
            var p = series[k];
            if (!p) return;
            var at = ms(p.Utc);
            if (into.series[k] && (into.series[k].at || 0) >= at) return;
            into.series[k] = { episode: p.Episode || '', label: p.Label || '', at: at };
        });
        util.arr(w.RecentChannels).forEach(function (id) {
            if (typeof id === 'string' && into.recentChannels.indexOf(id) < 0 && into.recentChannels.length < 40) into.recentChannels.push(id);
        });
        if (!into.lastChannelId && typeof w.LastChannelId === 'string') into.lastChannelId = w.LastChannelId;
    }

    /** Settings of this app, written as the Windows app names them where both have them. */
    function settingsToWin(st) {
        return {
            Language: st.language, StreamFormat: st.streamFormat, NetworkCachingMs: st.networkCachingMs, AutoPlayNextEpisode: st.autoPlayNextEpisode,
            AutoPlayLastChannel: st.autoPlayLastChannel, EpgOffsetHours: st.epgOffsetHours, UserAgent: st.userAgent, CacheHours: st.cacheHours,
            MaxParallelDownloads: st.downloadsParallel, ReconnectSlowDownloads: st.downloadsReconnect, NotifyDownloads: st.downloadsNotify,
            CheckUpdates: st.checkUpdates,
        };
    }

    function settingsFromWin(w) {
        var out = {};
        function take(from, to, check) { if (w[from] !== undefined && w[from] !== null && check(w[from])) out[to] = w[from]; }
        var isBool = function (v) { return typeof v === 'boolean'; };
        var isNum = function (v) { return typeof v === 'number' && isFinite(v); };
        take('Language', 'language', function (v) { return v === 'es' || v === 'en'; });
        take('StreamFormat', 'streamFormat', function (v) { return v === 'ts' || v === 'm3u8'; });
        take('NetworkCachingMs', 'networkCachingMs', function (v) { return isNum(v) && v >= 300 && v <= 60000; });
        take('AutoPlayNextEpisode', 'autoPlayNextEpisode', isBool);
        take('AutoPlayLastChannel', 'autoPlayLastChannel', isBool);
        take('EpgOffsetHours', 'epgOffsetHours', function (v) { return isNum(v) && Math.abs(v) <= 12; });
        take('UserAgent', 'userAgent', function (v) { return typeof v === 'string' && v.trim().length > 0 && v.length < 300; });
        take('CacheHours', 'cacheHours', function (v) { return isNum(v) && v >= 1 && v <= 720; });
        take('MaxParallelDownloads', 'downloadsParallel', function (v) { return isNum(v) && v >= 1 && v <= 3; });
        take('ReconnectSlowDownloads', 'downloadsReconnect', isBool);
        take('NotifyDownloads', 'downloadsNotify', isBool);
        take('CheckUpdates', 'checkUpdates', isBool);
        return out;
    }

    function backupText() {
        var file = {
            Format: 'umbra-backup', Version: 2, CreatedUtc: new Date().toISOString(), AppVersion: U.VERSION,
            // The Windows app reads its own settings from «Settings», which would reset the ones only it has (zoom,
            // hardware decoding…): this app's go apart, and Windows ignores them.
            Settings: null,
            AndroidSettings: settingsToWin(S.settings),
            Profiles: [], Accounts: [], LibraryByProfile: {},
        };
        S.profiles.forEach(function (p) {
            file.Profiles.push({
                Name: p.name, Color: p.color, PreferredAudio: p.audio || '', PreferredSubtitles: p.subtitles || '',
                Photo: p.photo ? N.call('photoBase64', [p.id], '') : '',
            });
            file.LibraryByProfile[p.name] = toWin(storedData(LIBRARY, p.id), []);
        });
        S.accounts.forEach(function (a) {
            var locks = keysOf(S.account && S.account.id === a.id ? S.locks : U.store.get('locks.' + a.id, {}));
            var data = {
                Name: a.name, Type: TYPE_TO_WIN[a.type] || 'M3U',
                // Never passwords, tokens or playlist links.
                Server: a.type === 'm3u' ? '' : a.type === 'folder' ? withoutAuth(a.folder) : a.server,
                Username: a.type === 'plex' ? '' : a.username || '', Locks: locks, ByProfile: {},
            };
            S.profiles.forEach(function (p) { data.ByProfile[p.name] = toWin(storedData(a.id, p.id), []); });
            file.Accounts.push(data);
        });
        return JSON.stringify(file, null, 2);
    }

    U.backup = {
        exportFile: function () {
            var d = new Date();
            var name = 'Umbra-copia-' + d.getFullYear() + '-' + util.pad2(d.getMonth() + 1) + '-' + util.pad2(d.getDate()) + '.json';
            return N.call('writeExport', [name, backupText()], null);
        },

        /** Puts a copy back. Returns { restored, missing: [names], newProfiles }. Throws with a message. */
        restore: function (text) {
            var file = null;
            try { file = JSON.parse(text); } catch (e) { file = null; }
            if (!file || file.Format !== 'umbra-backup') throw new U.SourceError(T('Este archivo no es una copia de seguridad de Umbra.'));
            if (file.Version > 2) throw new U.SourceError(T('Esta copia se hizo con una versión más nueva de Umbra.'));

            // Profiles are matched by name; the missing ones are created, with their photo.
            var byName = {}, newProfiles = 0;
            var fallback = S.profile || S.profiles[0];
            util.arr(file.Profiles).forEach(function (c) {
                if (!c || typeof c.Name !== 'string' || !c.Name.trim()) return;
                var nm = c.Name.trim().slice(0, 30);
                var p = S.profiles.filter(function (x) { return x.name.toLowerCase() === nm.toLowerCase(); })[0];
                if (!p) {
                    p = S.addProfile(nm, S.PROFILE_COLORS.indexOf(c.Color) >= 0 ? c.Color : null);
                    p.audio = typeof c.PreferredAudio === 'string' ? c.PreferredAudio : '';
                    p.subtitles = typeof c.PreferredSubtitles === 'string' ? c.PreferredSubtitles : '';
                    if (typeof c.Photo === 'string' && c.Photo.length > 0 && c.Photo.length < 3000000) {
                        var photo = N.call('savePhotoBase64', [p.id, c.Photo], null);
                        if (photo) { p.photo = photo; p.photoVersion = Date.now(); }
                    }
                    S.saveProfiles();
                    newProfiles++;
                }
                byName[c.Name] = p;
            });
            function profileFor(name) { return byName[name] || fallback; }

            function put(accountId, profile, w) {
                if (S.account && S.account.id === accountId && S.profile && S.profile.id === profile.id) {
                    merge(S.data, w);
                    S.saveData();
                    return;
                }
                var mine = storedData(accountId, profile.id);
                merge(mine, w);
                U.store.set('userdata.' + accountId + '@' + profile.id, mine);
            }

            var restored = 0, missing = [];
            util.arr(file.Accounts).forEach(function (c) {
                if (!c) return;
                var type = WIN_TO_TYPE[String(c.Type).toLowerCase()] || WIN_TO_TYPE[c.Type];
                if (!type) return;
                var server = String(c.Server || ''), low = function (v) { return String(v || '').toLowerCase(); };
                // A Windows share (\\nas\carpeta) is the same folder through smb:// here.
                if (type === 'folder' && /^\\\\[^\\?.]/.test(server)) server = 'smb:' + server.replace(/\\/g, '/');
                var account = S.accounts.filter(function (a) {
                    if (a.type !== type) return false;
                    if (type === 'm3u') return low(a.name) === low(c.Name);
                    if (type === 'folder') return low(withoutAuth(a.folder)).replace(/\/+$/, '') === low(server).replace(/\/+$/, '');
                    if (type === 'plex') return low(a.server) === low(server) || (!a.server && !server);
                    return low(a.server) === low(server) && a.username === c.Username;
                })[0];
                // A folder account may come back on its own: it has nothing secret.
                if (!account && type === 'folder' && (/^\/[^.]/.test(server) || /^smb:\/\/[^\/@]+\/./i.test(server)) && server.indexOf('..') < 0) {
                    account = S.upsertAccount(S.newAccount({ type: 'folder', folder: server, name: String(c.Name || server).slice(0, 60) }));
                    S.saveAccounts();
                }
                if (!account) { missing.push(String(c.Name || '?')); return; }
                var locks = S.account && S.account.id === account.id ? S.locks : (U.store.get('locks.' + account.id, {}) || {});
                util.arr(c.Locks).forEach(function (k) { if (typeof k === 'string') locks[k.toLowerCase()] = 1; });
                if (c.Data) { util.arr(c.Data.LockedCategories).forEach(function (k) { if (typeof k === 'string') locks[k.toLowerCase()] = 1; }); put(account.id, fallback, c.Data); }
                var by = c.ByProfile || {};
                Object.keys(by).forEach(function (name) {
                    util.arr(by[name] && by[name].LockedCategories).forEach(function (k) { if (typeof k === 'string') locks[k.toLowerCase()] = 1; });
                    put(account.id, profileFor(name), by[name]);
                });
                U.store.set('locks.' + account.id, locks);
                if (S.account && S.account.id === account.id) S.locks = locks;
                restored++;
            });
            if (file.Library) put(LIBRARY, fallback, file.Library);
            var lib = file.LibraryByProfile || {};
            Object.keys(lib).forEach(function (name) { put(LIBRARY, profileFor(name), lib[name]); });

            // Settings: this app's when the copy was made here, otherwise the ones both apps share. The PIN, the
            // last account and profile, and the download folder stay as they are on this device.
            var copied = file.AndroidSettings || file.Settings;
            if (copied && typeof copied === 'object') {
                Object.assign(S.settings, settingsFromWin(copied));
                S.saveSettings();
            }
            return { restored: restored, missing: missing, newProfiles: newProfiles };
        },
    };

    async function exportBackup() {
        var path = U.backup.exportFile();
        if (!path) { await ui.alert(T('No se pudo guardar la copia'), T('Comprueba que queda espacio libre.')); return; }
        await ui.alert(T('Copia guardada'), T('Se ha guardado en {0}. Tiene tus perfiles, favoritos, progreso y ajustes; no tiene contraseñas. También se puede importar en Umbra para Windows.', path));
    }

    async function importBackup() {
        var path = await V.pickFile(T('Importar copia de seguridad'), 'json', T('Elige un archivo .json de copia de Umbra (hecho aquí o en Umbra para Windows).'));
        if (!path) return;
        var text = N.call('readText', [path], null);
        var result;
        try {
            if (!text) throw new U.SourceError(T('No se pudo leer el archivo.'));
            result = U.backup.restore(text);
        } catch (err) {
            await ui.alert(T('No se pudo importar la copia'), U.friendly(err));
            return;
        }
        var parts = [result.restored === 1 ? T('Se han recuperado los datos de 1 cuenta.') : T('Se han recuperado los datos de {0} cuentas.', result.restored)];
        if (result.newProfiles > 0) parts.push(result.newProfiles === 1 ? T('Se ha creado 1 perfil.') : T('Se han creado {0} perfiles.', result.newProfiles));
        if (result.missing.length > 0) parts.push(T('Estas cuentas no están en este dispositivo: {0}. Añádelas y vuelve a importar la copia para recuperar sus datos.', result.missing.join(', ')));
        await ui.alert(T('Copia importada'), parts.join('\n\n'));
        if (S.account) U.app.profileChanged();
    }

    // =====================================================================
    // Updates: the latest release of GitHub, installed from its .apk
    // =====================================================================

    var RELEASES = 'https://api.github.com/repos/Nogui23/Umbra/releases/latest';

    function parseVersion(tag) {
        var m = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(tag || ''));
        return m ? [+m[1], +(m[2] || 0), +(m[3] || 0)] : null;
    }

    function newer(a, b) {
        for (var i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
        return false;
    }

    U.updates = {
        latest: null,
        parseVersion: parseVersion,
        newer: newer,

        /** Asks GitHub for the latest version. Resolves with { version, notes, apk } when it is newer, else null. */
        check: async function () {
            var root = await U.http.get(RELEASES, {
                json: true, timeout: 15000, userAgent: 'Umbra/' + U.VERSION, headers: { Accept: 'application/vnd.github+json' },
                allowStatus: [404],
            });
            S.settings.lastUpdateCheck = Date.now();
            S.saveSettings();
            if (!root || root.draft || root.prerelease) return null;
            var v = parseVersion(root.tag_name) || parseVersion(root.name);
            var mine = parseVersion(U.VERSION);
            if (!v || !mine || !newer(v, mine)) { U.updates.latest = null; return null; }
            var apk = util.arr(root.assets).filter(function (a) { return /\.apk$/i.test(util.str(a, 'name')); })[0];
            var url = apk ? util.str(apk, 'browser_download_url') : '';
            // Only files of the releases of this repository.
            if (url.indexOf('https://github.com/Nogui23/Umbra/releases/download/') !== 0) url = '';
            // GitHub gives the size and "sha256:<hex>" of each file; the download is checked against them.
            var digest = apk ? util.str(apk, 'digest') : '';
            U.updates.latest = {
                version: v.join('.'), notes: util.str(root, 'body'), apk: url,
                size: apk && apk.size > 0 ? String(apk.size) : '',
                sha256: /^sha256:/i.test(digest) ? digest.slice(7) : '',
            };
            return U.updates.latest;
        },

        /** Once a day, when allowed in Settings: offers to install a new version (once per version). */
        daily: function () {
            if (!S.settings.checkUpdates || !N.available) return;
            if (Date.now() - (S.settings.lastUpdateCheck || 0) < 24 * 3600000) return;
            U.updates.check().then(function (r) {
                if (!r || S.settings.offeredUpdate === r.version) return;
                S.settings.offeredUpdate = r.version;
                S.saveSettings();
                if (!r.apk) { ui.toast(T('Umbra {0} está disponible: instálala desde Ajustes', r.version)); return; }
                U.updates.offer(r).then(function (yes) { if (yes) U.updates.install(r); });
            }, function (err) { U.log('No se pudo buscar actualizaciones', err); });
        },

        /**
         * Asks whether to install a new version; «Ver novedades» shows what it brings (the notes of the release on
         * GitHub) and comes back here. Resolves with true to install.
         */
        offer: async function (release) {
            var notes = String(release.notes || '').trim();
            for (;;) {
                var actions = [];
                if (notes) actions.push({ label: T('Ver novedades'), value: 'notes' });
                actions.push({ label: T('Más tarde'), value: false }, { label: T('Actualizar'), value: true, primary: true });
                var answer = await ui.ask(T('Umbra {0} está disponible', release.version),
                    T('Se descarga e instala sola. Tus cuentas, perfiles y descargas se quedan como están.'), actions);
                if (answer !== 'notes') return answer === true;
                var list = h('div.notes.scroll-y.nav-group', ui.markdown(notes));
                var after = await ui.ask(T('Novedades de Umbra {0}', release.version), '',
                    [{ label: T('Volver'), value: 'back' }, { label: T('Actualizar'), value: true, primary: true }], list);
                if (after === true) return true;
                // «Volver» or Back: to the first question again.
            }
        },

        /** Downloads the .apk and opens the installer of the system, with the progress on screen. */
        install: function (release) {
            if (!release.apk) {
                ui.alert(T('Actualización sin APK'), T('Esta versión no trae el archivo para Android. Descárgala desde github.com/Nogui23/Umbra/releases.'));
                return;
            }
            var bar = h('div'), text = h('div.sheet-message', { text: T('Descargando…') });
            var screen = {
                el: h('div.sheet-layer', h('div.sheet', h('div.sheet-title', { text: T('Actualizando a Umbra {0}', release.version) }), text, h('div.progress', bar))),
                overlay: true,
                onBack: function () { ui.toast(T('Espera a que termine')); },
                focus: function () { return true; },
            };
            var off = N.on('update', function (e) {
                if (!e) return;
                if (e.state === 'downloading') {
                    var p = Math.round((e.progress || 0) * 100);
                    bar.style.width = p + '%';
                    text.textContent = T('Descargando… {0}%', p);
                    return;
                }
                if (e.state === 'installing' && e.waiting) {
                    // Android 12+: Umbra installs itself; the system closes it and opens the new version.
                    bar.style.width = '100%';
                    text.textContent = T('Instalando… Umbra se cerrará al terminar: vuelve a abrirla desde el inicio o desde el aviso.');
                    return;
                }
                off();
                ui.pop(screen);
                if (e.state === 'cancelled') {
                    // Android stopped it: its own confirmation was cancelled or a Play Protect warning was closed.
                    ui.alert(T('No se ha instalado la actualización'),
                        T('Android ha cancelado la instalación. Si te ha salido un aviso de Play Protect, pulsa «Más detalles» → «Instalar de todos modos» (o «Analizar app») y vuelve a intentarlo desde Ajustes → Actualizaciones.'));
                } else if (e.state === 'permission') {
                    ui.alert(T('Falta un permiso'), T('Permite a Umbra instalar aplicaciones desconocidas en la pantalla que se ha abierto y vuelve a pulsar «Instalar».'));
                } else if (e.state === 'error') {
                    ui.alert(T('No se pudo actualizar'), e.error || '');
                }
                // 'installing': the installer of the system is on screen.
            });
            ui.push(screen);
            N.call('installUpdate', [release.apk, release.version, release.size || '', release.sha256 || '']);
        },
    };

    // =====================================================================
    // Settings
    // =====================================================================

    V.settings = function () {
        var st = S.settings;
        var el = h('div.view.settings-view.scroll-y', { 'data-pad': '140' });
        var painters = [];

        function save() { S.saveSettings(); }

        function option(title, note, valueText, onClick, cls) {
            var value = h('span.setting-value', { text: valueText() });
            painters.push(function () { value.textContent = valueText(); });
            return h('div.setting.f' + (cls ? '.' + cls : ''), {
                tabIndex: -1,
                onclick: function () { Promise.resolve(onClick()).then(function () { painters.forEach(function (p) { p(); }); }); },
            }, h('div.setting-text', h('div.setting-title', { text: T(title) }), note ? h('div.sub', { text: T(note) }) : null), value);
        }

        function choice(title, note, key, options, after) {
            var label = function () {
                var o = options.filter(function (x) { return x.value === st[key]; })[0];
                return o ? T(o.label) : String(st[key]);
            };
            return option(title, note, label, function () {
                return ui.choose(T(title), options.map(function (o) {
                    return { label: T(o.label), value: o.value, checked: o.value === st[key] };
                })).then(function (v) {
                    if (v === undefined || v === st[key]) return;
                    st[key] = v;
                    save();
                    if (after) after();
                });
            });
        }

        function toggle(title, note, key) {
            return option(title, note, function () { return T(st[key] ? 'Sí' : 'No'); }, function () {
                st[key] = !st[key];
                save();
            });
        }

        async function changePin() {
            if (!(await ui.checkPin(T('PIN actual'), T('Introduce el PIN actual para cambiarlo.')))) return;
            var pin = await ui.askPin(T('Nuevo PIN'), T('Escribe el nuevo PIN (de 4 a 12 cifras).'));
            if (pin === null) return;
            if (pin.length < 4) { await ui.alert(T('PIN no válido'), T('El PIN debe tener entre 4 y 12 cifras.')); return; }
            var again = await ui.askPin(T('Repite el nuevo PIN'), '');
            if (again === null) return;
            if (again !== pin) { await ui.alert(T('Los PIN no coinciden'), T('Vuelve a intentarlo.')); return; }
            st.parentalPin = pin;
            save();
            ui.toast(T('PIN cambiado'));
        }

        function tracksText() {
            var p = S.profile || {}, parts = [];
            if (p.audio) parts.push(U.trackLangLabel(p.audio));
            if (p.subtitles === 'off') parts.push(T('sin subtítulos (salvo los forzados)'));
            else if (p.subtitles) parts.push(T('subtítulos: {0}', U.trackLangLabel(p.subtitles)));
            return parts.length > 0 ? parts.join(' · ') : T('Los del vídeo');
        }

        var tracksRow = option('Audio y subtítulos preferidos',
            'Se recuerdan al elegirlos en el reproductor y se aplican en los siguientes vídeos. OK para olvidarlos.',
            tracksText, function () {
                var p = S.profile;
                if (!p || (!p.audio && !p.subtitles)) return;
                return ui.confirm(T('¿Olvidar el audio y los subtítulos preferidos?'), T('Los vídeos se abrirán con las pistas que traigan.'), T('Olvidar')).then(function (yes) {
                    if (!yes) return;
                    p.audio = p.subtitles = '';
                    S.saveProfiles();
                });
            });

        var offsets = [];
        for (var i = -12; i <= 12; i++) offsets.push({ label: i === 0 ? 'Sin ajuste' : (i > 0 ? '+' : '−') + Math.abs(i) + ' h', value: i });

        var ua = ui.field({
            label: T('User-Agent del reproductor'), value: st.userAgent,
            onInput: function (v) { st.userAgent = v.trim() || S.DEFAULT_UA; save(); },
        });

        function languageChanged() {
            if (S.account) { U.app.languageChanged(); return; }
            U.L.set(st.language);
            ui.reset();
            ui.push(V.login());
            ui.push(V.standaloneSettings());
        }

        // ----- Downloads -----

        function folderText() {
            var folders = N.json('dlFolders', [], []);
            var f = folders[st.downloadsFolder] || folders[0];
            if (!f) return T('Este dispositivo');
            return (f.removable ? T('USB / tarjeta {0}', f.index) : T('Este dispositivo')) + (f.free > 0 ? ' · ' + T('{0} libres', size(f.free)) : '');
        }

        function chooseFolder() {
            var folders = N.json('dlFolders', [], []);
            if (folders.length <= 1) {
                return ui.alert(T('Carpeta de descargas'), T('Las descargas se guardan en el almacenamiento del dispositivo. Conecta un USB formateado para usarlo como destino.'));
            }
            return ui.choose(T('Carpeta de descargas'), folders.map(function (f) {
                return {
                    label: f.removable ? T('USB / tarjeta {0}', f.index) : T('Este dispositivo'),
                    note: f.free > 0 ? T('{0} libres', size(f.free)) : '', value: f.index, checked: f.index === st.downloadsFolder,
                };
            })).then(function (v) {
                if (v === undefined) return;
                st.downloadsFolder = v;
                save();
            });
        }

        // ----- Updates -----

        // The installed version, what the last check found, and a button to check now (or install what it found).
        var checking = false;
        var upTitle = h('div.setting-title'), upNote = h('div.sub'), upValue = h('span.setting-value');

        function updateNote() {
            if (checking) return T('Buscando…');
            var l = U.updates.latest;
            if (l) return T('Hay una versión nueva: {0}', l.version);
            // Found by an earlier check (the app was closed since): checking again gets what is needed to install it.
            var seen = parseVersion(st.offeredUpdate), mine = parseVersion(U.VERSION);
            if (seen && mine && newer(seen, mine)) return T('Hay una versión nueva: {0}', seen.join('.'));
            if (!st.lastUpdateCheck) return T('Todavía no se ha comprobado si hay versiones nuevas.');
            var when = new Date(st.lastUpdateCheck).toLocaleString(U.L.lang === 'en' ? 'en-GB' : 'es-ES',
                { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
            return T('Es la última versión. Comprobado el {0}.', when);
        }

        function paintUpdate() {
            var l = U.updates.latest;
            upTitle.textContent = T('Umbra {0}', U.VERSION);
            upNote.textContent = updateNote();
            upValue.textContent = l ? T('Instalar {0}', l.version) : T('Buscar actualizaciones');
        }

        async function checkNow() {
            var known = U.updates.latest;
            if (known) { if (await U.updates.offer(known)) U.updates.install(known); return; }
            if (checking) return;
            checking = true;
            paintUpdate();
            var r;
            try {
                r = await U.updates.check();
            } catch (err) {
                await ui.alert(T('No se pudo buscar actualizaciones'), U.friendly(err));
                return;
            } finally {
                checking = false;
                paintUpdate();
            }
            if (!r) { ui.toast(T('Tienes la última versión')); return; }
            if (await U.updates.offer(r)) U.updates.install(r);
        }

        painters.push(paintUpdate);
        paintUpdate();
        var updateRow = h('div.setting.f', { tabIndex: -1, onclick: checkNow }, h('div.setting-text', upTitle, upNote), upValue);

        async function showLog() {
            var text = N.call('logText', [], '') || '';
            await ui.alert(T('Registro'), text.split('\n').slice(-40).join('\n') || T('El registro está vacío.'));
        }

        var info = N.info();
        [
            h('h1', { text: T('Ajustes') }),
            h('h3', { text: T('ACTUALIZACIONES') }),
            updateRow,
            toggle('Buscar actualizaciones automáticamente', 'Una vez al día, en GitHub.', 'checkUpdates'),
            h('h3', { text: T('PERFILES') }),
            option('Perfiles', 'Cada persona tiene sus favoritos, su progreso y su «Seguir viendo».',
                function () { return S.profile ? S.profile.name : ''; },
                function () { ui.push(V.profiles({ manage: true, canBack: true })); }),
            h('h3', { text: T('PANTALLA') }),
            choice('Idioma', 'Idioma de la interfaz. Los nombres de canales y películas los pone tu proveedor.', 'language',
                [{ label: 'Español', value: 'es' }, { label: 'English', value: 'en' }], languageChanged),
            h('h3', { text: T('REPRODUCCIÓN') }),
            choice('Formato de los canales en directo', 'Solo en cuentas Xtream. Si un canal no abre, prueba con el otro formato.', 'streamFormat',
                [{ label: 'MPEG-TS', value: 'ts' }, { label: 'HLS (m3u8)', value: 'm3u8' }]),
            choice('Búfer de red', 'Más búfer aguanta mejor una conexión inestable, pero tarda más en empezar.', 'networkCachingMs', [
                { label: '1 segundo', value: 1000 }, { label: '1,5 segundos (recomendado)', value: 1500 }, { label: '3 segundos', value: 3000 },
                { label: '5 segundos', value: 5000 }, { label: '10 segundos', value: 10000 }]),
            tracksRow,
            toggle('Reproducir el siguiente episodio automáticamente', '', 'autoPlayNextEpisode'),
            toggle('Abrir el último canal visto al entrar', '', 'autoPlayLastChannel'),
            h('h3', { text: T('DESCARGAS') }),
            choice('Descargas a la vez', '', 'downloadsParallel', [{ label: '1', value: 1 }, { label: '2', value: 2 }, { label: '3', value: 3 }]),
            toggle('Reconectar si el servidor ralentiza la descarga', 'Algunos servidores bajan la velocidad tras un rato; al reconectar vuelve a subir.', 'downloadsReconnect'),
            toggle('Avisar al terminar una descarga', 'Con una notificación cuando Umbra está en segundo plano.', 'downloadsNotify'),
            option('Carpeta de descargas', 'Se borra al desinstalar Umbra. Exporta la biblioteca para guardar una copia.', folderText, chooseFolder),
            h('h3', { text: T('GUÍA DE PROGRAMACIÓN') }),
            choice('Ajuste horario', 'Por si la guía sale adelantada o retrasada.', 'epgOffsetHours', offsets),
            h('h3', { text: T('CONTROL PARENTAL') }),
            option('PIN de bloqueo', 'Mantén pulsado OK (o pulsa el botón de menú) sobre una categoría para bloquearla. El PIN inicial es 0000.',
                function () { return T('Cambiar PIN'); }, changePin),
            h('h3', { text: T('COPIA DE SEGURIDAD') }),
            option('Exportar copia de seguridad', 'Perfiles, favoritos, progreso y ajustes, en la carpeta Download/Umbra. Sin contraseñas.',
                function () { return T('Exportar'); }, exportBackup),
            option('Importar copia de seguridad', 'De este dispositivo o de Umbra para Windows.', function () { return T('Importar'); }, importBackup),
            h('h3', { text: T('AVANZADO') }),
            choice('Actualizar el contenido automáticamente cada', '', 'cacheHours', [
                { label: '6 horas', value: 6 }, { label: '12 horas', value: 12 }, { label: '1 día', value: 24 },
                { label: '2 días', value: 48 }, { label: '1 semana', value: 168 }]),
            ua.el,
            h('div.sub', { text: T('Cámbialo solo si tu proveedor lo pide.') }),
            option('Datos guardados', 'Listas de canales, películas y series descargadas.', function () { return T('Borrar caché'); }, function () {
                return U.cache.clear().then(function () {
                    ui.toast(T('Caché borrada: el contenido se descargará de nuevo al entrar'));
                });
            }),
            option('Registro', 'Lo último que ha pasado, por si algo falla.', function () { return T('Ver'); }, showLog),
            h('div.sub.about', {
                text: T('Umbra {0} para Android TV y Fire TV · Reproductor VLC', U.VERSION) + (info.model ? '   ·   ' + info.model + ' · Android API ' + info.sdk : ''),
            }),
        ].forEach(function (node) { el.appendChild(node); });

        return { el: el, onShow: function () { painters.forEach(function (paint) { paint(); }); } };
    };

    /** Settings as a screen of its own (from the sign-in screen or the library, with no account open). */
    V.standaloneSettings = function () {
        var view = V.settings();
        var screen = {
            el: h('div.page.library-page', view.el),
            onShow: function (first) { if (!first && view.onShow) view.onShow(); },
            onBack: function () { ui.pop(screen); },
        };
        return screen;
    };
})();
