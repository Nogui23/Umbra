/*
 * Screens: sign-in, loading, the shell with its sections (home, live TV, movies, series, search, account, settings)
 * and the movie / series pages. Port of src/Umbra.App/Views.
 */
(function () {
    'use strict';

    var ui = U.ui, h = ui.h, util = U.util, S = U.state;
    var T = function () { return U.L.t.apply(null, arguments); };
    var V = U.views = {};

    function plural(n, one, many) { return n === 1 ? T(one) : T(many, n); }

    function folded(item) { return item._f || (item._f = util.fold(item.name)); }

    function matches(item, q) { return folded(item).indexOf(q) >= 0; }

    function openPoster(item) {
        ui.push(item.kind === 'movie' ? V.movieDetail(item) : V.seriesDetail(item));
    }

    function posterCard(item) {
        return h('div.poster-card',
            ui.picture(item.img, 'poster-img', item.name),
            item.rating > 0 ? h('span.poster-rating', { text: '★ ' + item.rating.toFixed(1) }) : null,
            S.isFav(item.kind, item.id) ? h('span.poster-fav', ui.icon('star')) : null,
            h('div.poster-name', { text: item.name }));
    }

    function channelRow(c) {
        return h('div.row.channel-row',
            h('span.row-num', { text: c.num > 0 ? String(c.num) : '' }),
            ui.picture(c.logo, 'logo', c.name),
            h('span.row-name', { text: c.name }),
            c.arch ? h('span.row-tag', ui.icon('clock')) : null,
            S.isFav('live', c.id) ? h('span.row-tag', ui.icon('star')) : null);
    }

    function categoryRow(c) {
        return h('div.row.cat-row',
            c.icon ? ui.icon(c.icon) : null,
            h('span.row-name', { text: c.name }),
            S.isLocked(c) ? h('span.row-tag', ui.icon('lock')) : h('span.row-count', { text: c.count.toLocaleString(U.L.locale()) }));
    }

    // =====================================================================
    // Loading
    // =====================================================================

    V.loading = function () {
        var text = h('div.loading-text', { text: T('Cargando…') });
        return {
            el: h('div.page.loading', h('div.brand', { text: 'Umbra' }), h('div.spinner'), text),
            setText: function (t) { text.textContent = t; },
            onBack: function () { },
            focus: function () { return true; },
        };
    };

    // =====================================================================
    // Sign-in
    // =====================================================================

    V.login = function (initialError) {
        var el = h('div.page.login');
        var editing = null, mode = 'picker', tab = 'xtream', busy = false;
        var fields = {};
        var TABS = [
            { id: 'xtream', label: 'Xtream Codes' },
            { id: 'm3u', label: 'Lista M3U' },
            { id: 'jellyfin', label: 'Jellyfin / Emby' },
            { id: 'plex', label: 'Plex' },
            // «Carpeta o NAS» needs the Android app, which reads folders and SMB shares: not on a Samsung TV.
        ].concat(U.native.available ? [{ id: 'folder', label: 'Carpeta o NAS' }] : []);

        function showError(box, text) {
            box.textContent = text;
            box.style.display = text ? '' : 'none';
        }

        function formError(text) { showError(el.querySelector('.error-box'), text); }

        function connect(account) {
            if (busy) return;
            busy = true;
            U.app.connect(account, !!editing).then(function (error) {
                busy = false;
                if (error) {
                    if (mode !== 'form') { initialError = error; render(); }
                    else formError(error);
                }
            });
        }

        function tabOf(a) {
            if (!a) return tab;
            if (a.type === 'xtream') return a.m3uSource ? 'm3u' : 'xtream';
            return a.type;
        }

        async function submit() {
            var account;
            formError('');
            if (tab === 'xtream') {
                var server = fields.server.value.trim(), user = fields.user.value.trim(), pass = fields.pass.value;
                if (!server || !user || !pass) return formError(T('Rellena el servidor, el usuario y la contraseña.'));
                var normalized = U.XtreamSource.normalizeServer(server);
                account = S.newAccount({
                    type: 'xtream', server: normalized, username: user, password: pass,
                    name: util.firstNonEmpty(fields.name.value, user + ' · ' + util.hostOf(normalized)),
                });
            } else if (tab === 'm3u') {
                var source = fields.url.value.trim().replace(/^"+|"+$/g, '');
                if (!source) return formError(T('Escribe el enlace de tu lista M3U.'));
                var name = util.firstNonEmpty(fields.name.value, util.hostOf(source));
                var x = U.XtreamSource.parseXtreamUrl(source);
                // Same provider through its Xtream API: gives movie info, series, EPG and catch-up.
                account = x
                    ? S.newAccount({ type: 'xtream', server: x.server, username: x.user, password: x.pass, name: name, epgUrl: fields.epg.value.trim(), m3uSource: source })
                    : S.newAccount({ type: 'm3u', m3uSource: source, epgUrl: fields.epg.value.trim(), name: name });
            } else if (tab === 'jellyfin') {
                var jserver = fields.server.value.trim(), juser = fields.user.value.trim();
                if (!jserver || !juser) return formError(T('Rellena la dirección del servidor y el usuario.'));
                var jnorm = U.XtreamSource.normalizeServer(jserver);
                account = S.newAccount({
                    type: 'jellyfin', server: jnorm, username: juser, password: fields.pass.value,
                    name: util.firstNonEmpty(fields.name.value, juser + ' · ' + util.hostOf(jnorm)),
                });
            } else if (tab === 'plex') {
                var token = fields.token.value.trim(), puser = fields.user.value.trim(), ppass = fields.pass.value;
                var pserver = fields.server.value.trim();
                if (!token && !(puser && ppass) && !(editing && editing.token)) {
                    return formError(T('Escribe tu usuario y contraseña de Plex, o un token.'));
                }
                if (!token && puser && ppass) {
                    if (busy) return;
                    busy = true;
                    formError('');
                    var wait = el.querySelector('.note.wait');
                    if (wait) wait.style.display = '';
                    try {
                        token = await U.PlexSource.signIn(puser, ppass, fields.code.value);
                    } catch (err) {
                        busy = false;
                        if (wait) wait.style.display = 'none';
                        return formError(U.friendly(err) || T('Algo no ha ido bien'));
                    }
                    busy = false;
                    if (wait) wait.style.display = 'none';
                }
                if (!token && editing) token = editing.token;
                account = S.newAccount({
                    type: 'plex', server: pserver ? U.XtreamSource.normalizeServer(pserver) : '', token: token,
                    username: puser, name: util.firstNonEmpty(fields.name.value, puser ? 'Plex · ' + puser : 'Plex'),
                });
            } else {
                var folder = fields.folder.value.trim().replace(/^"+|"+$/g, '').replace(/\/+$/, '');
                if (!folder) return formError(T('Elige la carpeta o escribe la dirección del NAS.'));
                if (/^\\\\/.test(folder)) folder = 'smb:' + folder.replace(/\\/g, '/');   // \\nas\share → smb://nas/share
                account = S.newAccount({
                    type: 'folder', folder: folder, username: fields.user.value.trim(), password: fields.pass.value,
                    name: util.firstNonEmpty(fields.name.value, decodeURIComponent(folder.replace(/^[a-z]+:\/\/[^\/]*/i, '').split('/').filter(Boolean).pop() || folder)),
                });
            }
            if (editing) account.id = editing.id;
            connect(account);
        }

        async function browseFolder() {
            var start = fields.folder.value.trim();
            var picked = await V.pickFolder(/^[a-z]+:\/\//i.test(start) && !/^file:/i.test(start) ? start : '', fields.user.value.trim(), fields.pass.value);
            if (picked) fields.folder.value = picked;
        }

        function renderForm() {
            var a = editing;
            tab = tabOf(a);
            var tabs = h('div.pills.nav-group',
                TABS.map(function (t) {
                    return h('div.pill.f' + (t.id === tab ? '.current' : ''), {
                        tabIndex: -1, text: T(t.label),
                        onclick: function () {
                            if (tab === t.id || editing) return;
                            tab = t.id;
                            render();
                            ui.focus(el.querySelector('.pill.current'));
                        },
                    });
                }));
            var body, note;
            var same = function (type) { return a && tabOf(a) === type; };
            fields = {};
            if (tab === 'xtream') {
                fields.server = ui.field({ label: T('Servidor'), placeholder: 'http://servidor.com:8080', value: same('xtream') ? a.server : '' });
                fields.user = ui.field({ label: T('Usuario'), value: same('xtream') ? a.username : '' });
                fields.pass = ui.field({ label: T('Contraseña'), password: true, value: same('xtream') ? a.password : '' });
                body = [fields.server.el, fields.user.el, fields.pass.el];
            } else if (tab === 'm3u') {
                fields.url = ui.field({ label: T('Enlace de la lista M3U'), placeholder: 'http://…', value: same('m3u') ? a.m3uSource : '' });
                fields.epg = ui.field({ label: T('Guía EPG en XMLTV (opcional)'), value: same('m3u') ? a.epgUrl : '' });
                body = [fields.url.el, fields.epg.el];
                note = T('Con un enlace get.php?username=…&password=… se usa la API Xtream completa.');
            } else if (tab === 'jellyfin') {
                fields.server = ui.field({ label: T('Dirección del servidor'), placeholder: 'http://192.168.1.10:8096', value: same('jellyfin') ? a.server : '' });
                fields.user = ui.field({ label: T('Usuario'), value: same('jellyfin') ? a.username : '' });
                fields.pass = ui.field({ label: T('Contraseña'), password: true, value: same('jellyfin') ? a.password : '' });
                body = [fields.server.el, fields.user.el, fields.pass.el];
                note = T('Las películas y series de tu servidor se reproducen tal como están guardadas, sin convertir.');
            } else if (tab === 'plex') {
                fields.user = ui.field({ label: T('Usuario o correo de Plex'), value: same('plex') ? a.username : '' });
                fields.pass = ui.field({ label: T('Contraseña'), password: true });
                fields.code = ui.field({ label: T('Código de verificación (si usas verificación en dos pasos)') });
                fields.token = ui.field({ label: T('O un token de Plex (opcional)'), password: true });
                fields.server = ui.field({ label: T('Dirección del servidor (opcional)'), placeholder: 'http://192.168.1.10:32400', value: same('plex') ? a.server : '' });
                body = [fields.user.el, fields.pass.el, fields.code.el, fields.token.el, fields.server.el,
                    h('div.note.wait', { style: 'display:none', text: T('Iniciando sesión en Plex…') })];
                note = T('La contraseña solo se envía a plex.tv para obtener un token; no se guarda. Sin dirección, se usa el primer servidor de tu cuenta que responda.');
            } else {
                fields.folder = ui.field({ label: T('Carpeta o dirección del NAS'), placeholder: 'smb://192.168.1.20/Peliculas', value: same('folder') ? a.folder : '' });
                fields.user = ui.field({ label: T('Usuario del NAS (opcional)'), value: same('folder') ? a.username : '' });
                fields.pass = ui.field({ label: T('Contraseña del NAS (opcional)'), password: true, value: same('folder') ? a.password : '' });
                body = [h('div.field-row', fields.folder.el, ui.button(T('Examinar'), 'folder', browseFolder)), fields.user.el, fields.pass.el];
                note = T('Una carpeta de este dispositivo, un USB o una carpeta compartida de tu red (smb://). Las subcarpetas son las categorías; los archivos con «S01E02» se agrupan en series.');
            }
            fields.name = ui.field({ label: T('Nombre (opcional)'), value: a ? a.name : '' });
            body.push(fields.name.el);
            if (note) body.push(h('div.note.small', { text: note }));
            var canGoBack = S.accounts.length > 0;
            var hasLibrary = U.downloads && U.downloads.ready().length > 0;
            return h('div.login-card.scroll-y', { 'data-pad': '80' },
                h('div.brand', { text: 'Umbra' }),
                h('h1', { text: T(a ? 'Editar cuenta' : 'Añade tu contenido') }),
                h('div.note', { text: T('Pulsa OK sobre un campo para escribir. Tus datos se guardan solo en este dispositivo.') }),
                tabs, body,
                h('div.error-box', { style: 'display:none' }),
                h('div.actions',
                    ui.button(T(a ? 'Guardar y conectar' : 'Conectar'), 'check', submit, 'primary'),
                    canGoBack ? ui.button(T('Cancelar'), null, function () { editing = null; mode = 'picker'; render(); }) : null,
                    !canGoBack && hasLibrary ? ui.button(T('Biblioteca'), 'library', function () { ui.push(V.library()); }) : null));
        }

        function renderPicker() {
            var rows = S.accounts.map(function (a) {
                return h('div.account-line',
                    h('div.account.f', { tabIndex: -1, onclick: function () { connect(a); } },
                        h('span.avatar', { text: (a.name || '?').charAt(0).toUpperCase() }),
                        h('div.account-text', h('div.account-name', { text: a.name }),
                            h('div.account-detail', { text: S.accountKind(a) + ' · ' + S.accountDetail(a) }))),
                    h('div.icon-btn.f', { tabIndex: -1, title: T('Editar'), onclick: function () { editing = a; mode = 'form'; render(); } }, ui.icon('edit')),
                    h('div.icon-btn.f', {
                        tabIndex: -1, title: T('Eliminar'),
                        onclick: function () {
                            ui.confirm(T('¿Eliminar «{0}»?', a.name),
                                T('La cuenta se quitará de este dispositivo junto con sus favoritos y su progreso.'), T('Eliminar')).then(function (yes) {
                                if (!yes) return;
                                S.removeAccount(a);
                                if (S.accounts.length === 0) mode = 'form';
                                render();
                            });
                        },
                    }, ui.icon('trash')));
            });
            var error = h('div.error-box', { style: initialError ? '' : 'display:none', text: initialError || '' });
            var hasLibrary = U.downloads && U.downloads.ready().length > 0;
            return h('div.login-card',
                h('div.brand', { text: 'Umbra' }),
                h('h1', { text: T('¿Qué quieres ver?') }),
                h('div.note', { text: T('Elige una cuenta para entrar.') }),
                h('div.accounts.scroll-y', rows),
                error,
                h('div.actions',
                    ui.button(T('Añadir cuenta'), 'plus', function () { editing = null; tab = 'xtream'; mode = 'form'; render(); }),
                    hasLibrary ? ui.button(T('Biblioteca'), 'library', function () { ui.push(V.library()); }) : null,
                    ui.button(T('Ajustes'), 'settings', function () { ui.push(V.standaloneSettings()); })));
        }

        function render() {
            if (S.accounts.length === 0) mode = 'form';
            ui.clear(el).appendChild(mode === 'form' ? renderForm() : renderPicker());
            if (ui.top() === screen) ui.focusFirst(el);
        }

        var screen = {
            el: el,
            onShow: function (first) { if (!first && mode === 'picker') render(); },
            onBack: function () {
                if (busy) return;
                if (mode === 'form' && S.accounts.length > 0) { editing = null; mode = 'picker'; render(); return; }
                ui.confirm(T('¿Salir de Umbra?'), '', T('Salir')).then(function (yes) { if (yes) ui.exitApp(); });
            },
        };
        render();
        return screen;
    };

    // =====================================================================
    // Profiles: «¿Quién está viendo?» and editing a profile
    // =====================================================================

    /** The circle of a profile: its initial on its colour. */
    function profileAvatar(p, cls) {
        if (p.photo) {
            return h('span.avatar.photo' + (cls ? '.' + cls : ''), {
                style: 'background-color:' + (p.color || '#5E5CE6') + ';background-image:url("' + p.photo + '?v=' + (p.photoVersion || 0) + '")',
            });
        }
        return h('span.avatar' + (cls ? '.' + cls : ''), { style: 'background:' + (p.color || '#5E5CE6'), text: (p.name || '?').charAt(0).toUpperCase() });
    }
    V.profileAvatar = profileAvatar;

    /**
     * opts: { manage?, canBack?, onPicked(profile)? }. Choosing a profile makes it the one in use and calls onPicked;
     * in «Gestionar perfiles» mode it opens the profile to edit, and a new one can be added.
     */
    V.profiles = function (opts) {
        opts = opts || {};
        var manage = !!opts.manage;
        var el = h('div.page.profiles');

        function tile(p) {
            var current = S.profile && p.id === S.profile.id && S.profiles.length > 1 && !manage;
            return h('div.profile-tile.f' + (current ? '.current' : ''), { tabIndex: -1, onclick: function () { pick(p); } },
                h('div.profile-circle', profileAvatar(p, 'huge'), manage ? h('span.profile-edit', ui.icon('edit')) : null),
                h('div.profile-name', { text: p.name }));
        }

        function render() {
            var tiles = S.profiles.map(tile);
            if (manage) {
                tiles.push(h('div.profile-tile.f', { tabIndex: -1, onclick: function () { ui.push(V.profileEdit(null)); } },
                    h('div.profile-circle', h('span.avatar.huge.add', ui.icon('plus'))),
                    h('div.profile-name', { text: T('Añadir perfil') })));
            }
            ui.clear(el).appendChild(h('div.profiles-card',
                h('div.brand', { text: 'Umbra' }),
                h('h1', { text: T(manage ? 'Gestionar perfiles' : '¿Quién está viendo?') }),
                h('div.note', { text: T(manage ? 'Elige un perfil para cambiar su nombre, su color o su foto.' : 'Cada perfil tiene sus favoritos y su «Seguir viendo».') }),
                h('div.profile-tiles.nav-group', tiles),
                h('div.actions', ui.button(T(manage ? 'Listo' : 'Gestionar perfiles'), manage ? 'check' : 'edit', function () {
                    if (manage && opts.manage && opts.canBack) { ui.pop(screen); return; }
                    manage = !manage;
                    render();
                    ui.focusFirst(el);
                }))));
        }

        function pick(p) {
            if (manage) { ui.push(V.profileEdit(p)); return; }
            var changed = !S.profile || S.profile.id !== p.id;
            S.switchProfile(p);
            if (opts.onPicked) opts.onPicked(p, changed);
        }

        var screen = {
            el: el,
            onShow: function (first) { if (!first) { render(); ui.focusFirst(el); } },
            focus: function () {
                var current = el.querySelector('.profile-tile.current');
                return current ? ui.focus(current) : ui.focusFirst(el);
            },
            onBack: function () {
                if (manage && !opts.manage) { manage = false; render(); ui.focusFirst(el); return; }
                if (opts.canBack) { ui.pop(screen); return; }
                ui.confirm(T('¿Salir de Umbra?'), '', T('Salir')).then(function (yes) { if (yes) ui.exitApp(); });
            },
        };
        render();
        return screen;
    };

    /** New profile (profile null) or editing one: name and colour, and deleting it when it is not the last one. */
    V.profileEdit = function (profile) {
        var color = profile ? profile.color : S.PROFILE_COLORS.filter(function (c) {
            return S.profiles.every(function (p) { return p.color !== c; });
        })[0] || S.PROFILE_COLORS[0];
        var name = ui.field({ label: T('Nombre'), value: profile ? profile.name : '' });
        var preview = h('div.profile-circle');
        // The photo is copied to the app with the profile's id (a new profile gets its id now).
        var pid = profile ? profile.id : S.newId();
        var photo = profile ? profile.photo || '' : '', photoVersion = profile ? profile.photoVersion || 0 : 0;
        var photoBtn = ui.button(T('Foto'), 'photo', function () { choosePhoto(); });

        async function choosePhoto() {
            var options = [{ label: T('Elegir una foto del dispositivo o de un USB'), value: 'pick' }];
            if (photo) options.push({ label: T('Quitar la foto'), value: 'remove' });
            var v = await ui.choose(T('Foto del perfil'), options);
            if (v === 'remove') {
                photo = '';
                paint();
            } else if (v === 'pick') {
                var path = await V.pickFile(T('Foto del perfil'), 'jpg,jpeg,png,webp', T('Elige una foto JPG o PNG. Se recortará en un cuadrado.'));
                if (!path) return;
                var result = U.native.call('importPhoto', [path, pid], null);
                if (!result) { ui.alert(T('No se pudo usar la foto'), T('Prueba con otra imagen JPG o PNG.')); return; }
                photo = result.split('?')[0];
                photoVersion = Date.now();
                paint();
            }
        }
        var error = h('div.error-box', { style: 'display:none' });
        var dots = h('div.color-dots.nav-group');

        function paint() {
            ui.clear(preview).appendChild(profileAvatar({ name: name.value.trim() || '?', color: color, photo: photo, photoVersion: photoVersion }, 'huge'));
            Array.prototype.forEach.call(dots.children, function (d) { d.classList.toggle('current', d._color === color); });
        }

        S.PROFILE_COLORS.forEach(function (c) {
            var d = h('div.color-dot.f', { tabIndex: -1, style: 'background:' + c, onclick: function () { color = c; paint(); } });
            d._color = c;
            dots.appendChild(d);
        });
        name.input.addEventListener('input', paint);
        if (!U.native.available) photoBtn = null;

        function save() {
            var n = name.value.trim();
            if (!n) {
                error.textContent = T('Escribe un nombre para el perfil.');
                error.style.display = '';
                return;
            }
            if (!photo && (profile ? profile.photo : true)) U.native.call('deletePhoto', [pid]);
            if (profile) {
                profile.name = n.slice(0, 30);
                profile.color = color;
                profile.photo = photo;
                profile.photoVersion = photoVersion;
                S.saveProfiles();
            } else {
                var created = S.addProfile(n.slice(0, 30), color, photo);
                created.id = pid;
                created.photoVersion = photoVersion;
                S.saveProfiles();
            }
            ui.pop(screen);
        }

        function remove() {
            ui.confirm(T('¿Eliminar el perfil «{0}»?', profile.name),
                T('Se borrarán sus favoritos, su progreso y su «Seguir viendo» en todas las listas.'), T('Eliminar')).then(function (yes) {
                if (!yes) return;
                var wasCurrent = S.profile && S.profile.id === profile.id;
                S.removeProfile(profile);
                ui.pop(screen);
                if (wasCurrent) U.app.profileChanged();
            });
        }

        var el = h('div.page.profiles', h('div.profiles-card.edit',
            h('div.brand', { text: 'Umbra' }),
            h('h1', { text: T(profile ? 'Editar perfil' : 'Nuevo perfil') }),
            preview,
            U.native.available ? h('div.actions.photo-actions.nav-group', photoBtn) : null,
            name.el,
            h('h3', { text: T('COLOR') }),
            dots,
            error,
            h('div.actions.nav-group',
                ui.button(T('Guardar'), 'check', save, 'primary'),
                ui.button(T('Cancelar'), null, function () {
                    // A photo chosen for a profile that is not saved is not kept.
                    if (!profile && photo) U.native.call('deletePhoto', [pid]);
                    ui.pop(screen);
                }),
                profile && S.profiles.length > 1 ? ui.button(T('Eliminar'), 'trash', remove) : null)));
        paint();

        var screen = {
            el: el,
            focus: function () { return ui.focus(name.el); },
            onBack: function () { ui.pop(screen); },
        };
        return screen;
    };

    // =====================================================================
    // Shell: side bar + current section
    // =====================================================================

    var NAV = [
        { id: 'home', label: 'Inicio', icon: 'home' },
        { id: 'live', label: 'Directo', icon: 'tv' },
        { id: 'movies', label: 'Películas', icon: 'film' },
        { id: 'series', label: 'Series', icon: 'series' },
        { id: 'search', label: 'Buscar', icon: 'search' },
        { id: 'downloads', label: 'Descargas', icon: 'download' },
        { id: 'library', label: 'Biblioteca', icon: 'library' },
        { id: 'account', label: 'Cuenta', icon: 'user' },
        { id: 'settings', label: 'Ajustes', icon: 'settings' },
    ];

    V.shell = function () {
        var content = h('div.content');
        var clock = h('div.side-clock');
        var cache = {};
        var current = null, currentId = '';
        var navEls = {};

        var shell = {
            select: function (id, focusContent) {
                selectLater.cancel();
                if (id !== currentId) {
                    if (current && current.onHide) current.onHide();
                    currentId = id;
                    Object.keys(navEls).forEach(function (k) { navEls[k].classList.toggle('current', k === id); });
                    var keep = id === 'live' || id === 'movies' || id === 'series' || id === 'search';
                    current = (keep && cache[id]) || V[id](shell);
                    if (keep) cache[id] = current;
                    ui.clear(content).appendChild(current.el);
                    if (current.onShow) current.onShow();
                }
                if (focusContent) shell.focusContent();
            },
            focusContent: function () {
                if (!(current.focus && current.focus() !== false)) ui.focusFirst(content);
            },
        };

        var selectLater = util.debounce(function (id) { shell.select(id, false); }, 220);

        // The profile in use; OK opens «¿Quién está viendo?» to change it or manage the profiles.
        var profileItem = h('div.nav-item.profile-item.f', {
            tabIndex: -1,
            onclick: function () {
                ui.push(V.profiles({
                    canBack: true,
                    onPicked: function (p, changed) {
                        if (changed) U.app.profileChanged();
                        else ui.pop();
                    },
                }));
            },
        });
        function paintProfile() {
            if (!S.profile) return;
            ui.clear(profileItem).appendChild(profileAvatar(S.profile, 'small'));
            profileItem.appendChild(h('span', { text: S.profile.name }));
        }
        paintProfile();

        // Sections the open account has: no «Directo» without channels (media servers, folders), no
        // «Descargas» for folders (their files are already on the device or the home network).
        var lib = S.library || { channels: [], movies: [], series: [] };
        var nav = NAV.filter(function (n) {
            if (n.id === 'live') return lib.channels.length > 0;
            if (n.id === 'movies') return lib.movies.length > 0 || lib.channels.length === 0;
            if (n.id === 'series') return lib.series.length > 0 || lib.channels.length === 0;
            if (n.id === 'downloads') return !(S.source && S.source.noDownloads);
            return true;
        });
        var side = h('div.sidebar.nav-group', h('div.brand', { text: 'Umbra' }), profileItem,
            nav.map(function (n) {
                var item = h('div.nav-item.f', {
                    tabIndex: -1,
                    onclick: function () { shell.select(n.id, true); },
                    onfocus: function () { if (n.id !== currentId) selectLater(n.id); },
                }, ui.icon(n.icon), h('span', { text: T(n.label) }));
                item._navId = n.id;
                return (navEls[n.id] = item);
            }),
            clock);

        function tick() { clock.textContent = util.hm(Date.now()); }
        tick();
        var clockTimer = setInterval(tick, 20000);

        var screen = {
            el: h('div.page.shell', side, content),
            shell: shell,
            onShow: function (first) {
                paintProfile();
                if (first) shell.select('home', false);
                else if (current && current.onShow) current.onShow();
            },
            onClose: function () { clearInterval(clockTimer); },
            focus: function () { return ui.focus(navEls[currentId || 'home']); },
            onKey: function (key, e) {
                var a = document.activeElement;
                if (side.contains(a)) {
                    if (key === 'right') { shell.select(a._navId || currentId, true); return true; }
                    return false;
                }
                return !!(current && current.onKey && current.onKey(key, e) === true);
            },
            onBack: function () {
                if (!side.contains(document.activeElement)) { ui.focus(navEls[currentId]); return; }
                ui.confirm(T('¿Salir de Umbra?'), '', T('Salir')).then(function (yes) { if (yes) ui.exitApp(); });
            },
        };
        return screen;
    };

    // =====================================================================
    // Home
    // =====================================================================

    V.home = function (shell) {
        var SHELF = 16;
        var shelves = h('div.shelves');
        var greeting = h('h1'), sub = h('div.sub');
        var counts = { live: h('div.tile-count'), movies: h('div.tile-count'), series: h('div.tile-count'), library: h('div.tile-count') };
        var signature = null;

        function tile(id, icon, title) {
            return h('div.tile.f', { tabIndex: -1, onclick: function () { shell.select(id, true); } },
                ui.icon(icon), h('div.tile-title', { text: T(title) }), counts[id]);
        }

        var conn = h('div.conn-pill', { style: 'display:none' });
        var connAsked = 0;

        /** Free connections of the account (Xtream with a limit); asked again at most once a minute. */
        function showConnections() {
            var info = S.source && S.source.info;
            if (info && info.maxConnections > 0) {
                var free = Math.max(0, info.maxConnections - info.activeConnections);
                conn.textContent = info.maxConnections === 1
                    ? T(free === 1 ? 'Conexión libre' : 'Conexión en uso')
                    : T('{0} de {1} conexiones libres', free, info.maxConnections);
                conn.classList.toggle('busy', free === 0);
                conn.style.display = '';
            } else {
                conn.style.display = 'none';
            }
            if (!S.source || !S.source.isXtream || Date.now() - connAsked < 60000) return;
            connAsked = Date.now();
            S.source.refreshInfo().then(function () { connAsked = Date.now(); showConnections(); }, function () { /* keeps the last known */ });
        }

        var el = h('div.view.home.scroll-y', { 'data-pad': '150' },
            h('div.home-head', h('div', greeting, sub), conn),
            h('div.tiles.nav-group',
                S.library && S.library.channels.length > 0 ? tile('live', 'tv', 'TV en directo') : null,
                tile('movies', 'film', 'Películas'), tile('series', 'series', 'Series'),
                S.library && S.library.channels.length === 0 ? tile('library', 'library', 'Biblioteca') : null),
            shelves);

        function addShelf(title, items, nav, makeCard) {
            if (items.length === 0) return;
            shelves.appendChild(h('div.shelf',
                h('div.shelf-head', h('h2', { text: T(title) }),
                    nav ? h('div.link.f', { tabIndex: -1, text: T('Ver todo'), onclick: function () { shell.select(nav, true); } }) : null),
                h('div.shelf-row.scroll-x.nav-group', items.map(makeCard))));
        }

        function posters(title, items, nav) {
            addShelf(title, items, nav, function (item) {
                var card = posterCard(item);
                card.classList.add('f');
                card.tabIndex = -1;
                card.addEventListener('click', function () { openPoster(item); });
                return card;
            });
        }

        /**
         * «Seguir viendo»: movies and series, the most recent first. Holding OK on one takes it off the shelf;
         * «Limpiar» empties it.
         */
        function resumeShelf(entries) {
            if (entries.length === 0) return;
            var clear = h('div.link.f', {
                tabIndex: -1, text: T('Limpiar'),
                onclick: function () {
                    var n = S.continueCount();
                    ui.confirm(T('¿Vaciar «Seguir viendo»?'),
                        n === 1 ? T('Se olvidará por dónde ibas en 1 película o serie. No se borra ninguna favorita.')
                            : T('Se olvidará por dónde ibas en {0} películas y series. No se borra ninguna favorita.', n),
                        T('Vaciar')).then(function (yes) {
                        if (!yes) return;
                        S.clearContinueWatching();
                        signature = null;
                        refresh();
                        ui.focusFirst(el);
                        ui.toast(T('«Seguir viendo» está vacío'));
                    });
                },
            });
            var row = h('div.shelf-row.scroll-x.nav-group', entries.map(function (e) {
                var card = posterCard(e.item);
                if (e.note) card.appendChild(h('span.poster-note', { text: e.note }));
                card.classList.add('f');
                card.tabIndex = -1;
                card.addEventListener('click', function () { openPoster(e.item); });
                ui.onLong(card, function () {
                    ui.confirm(T('¿Quitar «{0}» de «Seguir viendo»?', e.item.name), '', T('Quitar')).then(function (yes) {
                        if (!yes) return;
                        if (e.item.kind === 'movie') S.forgetResume(S.key('movie', e.item.id));
                        else S.forgetSeries(S.key('series', e.item.id));
                        signature = null;
                        refresh();
                        ui.focusFirst(el);
                    });
                });
                return card;
            }));
            shelves.appendChild(h('div.shelf',
                h('div.shelf-head', h('h2', { text: T('Seguir viendo') }), clear),
                row,
                h('div.shelf-hint', { text: T('Mantén pulsado OK para quitar una película o serie.') })));
        }

        function channels(title, items) {
            addShelf(title, items, 'live', function (c) {
                return h('div.channel-card.f', { tabIndex: -1, onclick: function () { U.player.openChannels(items, c); } },
                    ui.picture(c.logo, 'logo-big', c.name), h('div.channel-card-name', { text: c.name }));
            });
        }

        function refresh() {
            var lib = S.library;
            if (!lib) return;
            var hour = new Date().getHours();
            greeting.textContent = T(hour >= 6 && hour < 13 ? 'Buenos días' : hour >= 13 && hour < 21 ? 'Buenas tardes' : 'Buenas noches');
            sub.textContent = S.account ? T('{0} · ¿Qué te apetece ver?', S.account.name) : T('¿Qué te apetece ver?');
            counts.live.textContent = plural(lib.channels.length, '1 canal', '{0:N0} canales');
            counts.movies.textContent = plural(lib.movies.length, '1 película', '{0:N0} películas');
            counts.series.textContent = plural(lib.series.length, '1 serie', '{0:N0} series');
            var saved = U.downloads ? U.downloads.ready().length : 0;
            counts.library.textContent = saved > 0 ? plural(saved, '1 vídeo', '{0:N0} vídeos') : T('Sin conexión');

            var chans = lib.channels.filter(function (c) { return !S.isHidden('live', c.cat); });
            var movies = lib.movies.filter(function (m) { return !S.isHidden('movie', m.cat); });
            var series = lib.series.filter(function (s) { return !S.isHidden('series', s.cat); });
            var newest = function (list) {
                return list.filter(function (i) { return i.added > 0; }).sort(function (a, b) { return b.added - a.added; }).slice(0, SHELF);
            };
            var resume = movies.filter(function (m) { return S.resumeOf(S.key('movie', m.id)) > 0; }).map(function (m) {
                return { item: m, note: '', at: S.resumeTimeOf(S.key('movie', m.id)) };
            });
            var progress = S.data.series;
            if (Object.keys(progress).length > 0) {
                series.forEach(function (s) {
                    var p = progress[S.key('series', s.id)];
                    if (p) resume.push({ item: s, note: p.label, at: p.at || 0 });
                });
            }
            resume.sort(function (a, b) { return b.at - a.at; });
            resume = resume.slice(0, SHELF);
            var recent = S.data.recentChannels.map(S.channelById).filter(function (c) { return c && !S.isHidden('live', c.cat); }).slice(0, SHELF);
            var favChannels = chans.filter(function (c) { return S.isFav('live', c.id); }).slice(0, SHELF);
            var favPosters = movies.filter(function (m) { return S.isFav('movie', m.id); })
                .concat(series.filter(function (s) { return S.isFav('series', s.id); })).slice(0, SHELF);
            var newMovies = newest(movies), newSeries = newest(series);
            var firstChannels = recent.length === 0 && favChannels.length === 0 ? chans.slice(0, SHELF) : [];

            // Rebuilding the shelves reloads their pictures, so only do it when their content changed.
            var sig = resume.map(function (e) { return e.item.kind + e.item.id + e.note; }).join(',') + '|' +
                [recent, favChannels, favPosters, newMovies, newSeries, firstChannels].map(function (list) {
                    return list.map(function (o) { return o.id; }).join(',');
                }).join('|') + '#' + U.L.lang;
            if (sig === signature) return;
            signature = sig;
            var hadFocus = shelves.contains(document.activeElement);
            ui.clear(shelves);
            resumeShelf(resume);
            channels('Vistos recientemente', recent);
            channels('Canales favoritos', favChannels);
            channels('Canales', firstChannels);
            posters('Tus favoritas', favPosters, null);
            posters('Películas recién añadidas', newMovies, 'movies');
            posters('Series recién actualizadas', newSeries, 'series');
            if (hadFocus) ui.focusFirst(el);
        }

        return { el: el, onShow: function () { refresh(); showConnections(); } };
    };

    // =====================================================================
    // Live TV
    // =====================================================================

    V.live = function () {
        var lib = S.library;
        var allCat = { id: '@all', name: T('Todos los canales'), kind: 'live', icon: 'tv', count: 0 };
        var favCat = { id: '@fav', name: T('Favoritos'), kind: 'live', icon: 'star', count: 0 };
        var recentCat = { id: '@recent', name: T('Vistos recientemente'), kind: 'live', icon: 'clock', count: 0 };
        var cats = [allCat, favCat, recentCat].concat(lib.liveCategories);
        var category = null, current = [], query = '', selected = null, programs = [], epgToken = null;

        var countText = h('div.sub');
        var emptyText = h('div.empty');
        var catEl = h('div.list'), chEl = h('div.list'), epgEl = h('div.list.epg-list');
        var filter = ui.field({ icon: 'search', placeholder: T('Buscar canal'), onInput: util.debounce(function (v) { query = util.fold(v.trim()); applyFilter(); }, 300) });

        var dLogo = h('div.detail-logo'), dName = h('div.detail-name'), dInfo = h('div.sub');
        var favBtn = ui.button('', 'star', toggleFav);
        var playBtn = ui.button(T('Ver ahora'), 'play', function () { if (selected) play(selected); }, 'primary');
        var epgStatus = h('div.empty.small');
        var pTitle = h('div.program-title'), pTime = h('div.sub'), pDesc = h('div.program-desc'), pHint = h('div.program-hint');
        var programBox = h('div.program-box', pTitle, pTime, pDesc, pHint);
        var detail = h('div.detail-card', { style: 'visibility:hidden' },
            h('div.detail-head', dLogo, h('div.detail-titles', dName, dInfo)),
            h('div.actions.nav-group', playBtn, favBtn),
            h('h3', { text: T('Programación') }), epgStatus, epgEl, programBox);

        function channelsFor(c) {
            var visible = function (x) { return !S.isHidden('live', x.cat); };
            if (c.id === '@all') return lib.channels.filter(visible);
            if (c.id === '@fav') return lib.channels.filter(function (x) { return S.isFav('live', x.id) && visible(x); });
            if (c.id === '@recent') return S.data.recentChannels.map(S.channelById).filter(function (x) { return x && visible(x); });
            if (S.isHiddenCat(c)) return [];
            return lib.channels.filter(function (x) { return x.cat === c.id; });
        }

        function updateCounts() {
            [allCat, favCat, recentCat].forEach(function (c) { c.count = channelsFor(c).length; });
        }

        var catList = new ui.VList(catEl, {
            rowHeight: 74,
            render: categoryRow,
            onFocus: function (c) { if (c !== category) pickLater(c); },
            onSelect: function (c) { enterCategory(c); },
            onLong: function (c) { lockCategory(c); },
        });

        var chList = new ui.VList(chEl, {
            rowHeight: 88,
            render: channelRow,
            onFocus: function (c) { showChannel(c); },
            onSelect: function (c) { play(c); },
            onLong: function (c) { selected = c; toggleFav(); },
        });

        var epgList = new ui.VList(epgEl, {
            rowHeight: 68,
            render: function (p) {
                return h('div.row.epg-row' + (p.isNow ? '.now' : p.isPast ? '.past' : ''),
                    h('span.epg-time', { text: util.hm(p.start) }),
                    h('span.row-name', { text: p.title }),
                    p.canCatchup ? h('span.row-tag', ui.icon('clock')) : null,
                    p.isNow ? h('div.epg-progress', h('div', { style: 'width:' + Math.round(p.progress * 100) + '%' })) : null);
            },
            onFocus: showProgram,
            onSelect: function (p) {
                if (p.canCatchup) playCatchup(p);
                else if (p.isNow && selected) play(selected);
            },
        });

        var pickLater = util.debounce(function (c) { setCategory(c); }, 220);

        function setCategory(c) {
            pickLater.cancel();
            category = c;
            applyFilter();
        }

        async function enterCategory(c) {
            pickLater.cancel();
            if (!c.id.startsWith('@') && !(await ui.tryUnlock(c))) return;
            setCategory(c);
            catList.refresh();
            if (current.length > 0) chList.focusIndex(0);
        }

        async function lockCategory(c) {
            if (c.id.charAt(0) === '@') return;
            await ui.toggleLock(c);
            updateCounts();
            catList.refresh();
            setCategory(c);
        }

        function applyFilter(keep) {
            if (!category) return;
            var list = channelsFor(category);
            if (query) list = list.filter(function (c) { return matches(c, query); });
            var index = keep && selected ? Math.max(0, list.indexOf(selected)) : 0;
            current = list;
            chList.setItems(list, index);
            countText.textContent = list.length === 1 ? T('{0} · 1 canal', category.name) : T('{0} · {1:N0} canales', category.name, list.length);
            emptyText.style.display = list.length === 0 ? '' : 'none';
            emptyText.textContent = query ? T('Ningún canal coincide con la búsqueda.')
                : S.isHiddenCat(category) ? T('Categoría bloqueada. Pulsa OK para introducir el PIN.')
                : category.id === '@fav' ? T('Aún no tienes canales favoritos.\nMantén pulsado OK sobre un canal para añadirlo.')
                : category.id === '@recent' ? T('Aquí aparecerán los últimos canales que veas.')
                : T('Esta categoría no tiene canales.');
            if (list.length > 0) showChannel(list[index]);
            else { selected = null; detail.style.visibility = 'hidden'; }
        }

        var loadEpgLater = util.debounce(loadEpg, 350);

        function showChannel(c) {
            if (c === selected && detail.style.visibility !== 'hidden') return;
            selected = c;
            detail.style.visibility = '';
            dName.textContent = c.name;
            dInfo.textContent = c.arch
                ? (c.days > 0 ? T('Canal {0} · Catch-up {1} días', c.num, c.days) : T('Canal {0} · Catch-up disponible', c.num))
                : T('Canal {0}', c.num);
            ui.clear(dLogo).appendChild(ui.picture(c.logo, 'logo-big', c.name));
            updateFav();
            programs = [];
            epgList.setItems([]);
            programBox.style.display = 'none';
            epgStatus.textContent = T('Cargando guía…');
            epgStatus.style.display = '';
            loadEpgLater();
        }

        function updateFav() {
            if (!selected) return;
            var on = S.isFav('live', selected.id);
            favBtn.lastChild.textContent = T(on ? 'Quitar de favoritos' : 'Añadir a favoritos');
            favBtn.classList.toggle('on', on);
        }

        function toggleFav() {
            if (!selected) return;
            var on = S.toggleFav('live', selected.id);
            ui.toast(T(on ? 'Añadido a favoritos' : 'Quitado de favoritos'));
            updateFav();
            updateCounts();
            catList.refresh();
            if (category && category.id === '@fav') applyFilter(true);
            else chList.refresh();
        }

        async function loadEpg() {
            var channel = selected;
            if (!channel || !S.source) return;
            if (epgToken) epgToken.cancel();
            var token = epgToken = U.http.token();
            try {
                var list = await S.source.epg(channel, token);
                if (token.cancelled || selected !== channel) return;
                var now = Date.now();
                list.forEach(function (p) {
                    U.refreshProgram(p, now);
                    p.canCatchup = p.isPast && (p.arch || channel.arch) && S.source.catchupUrl(channel, p) !== null;
                });
                programs = list;
                epgStatus.textContent = T('No hay guía de programación para este canal.');
                epgStatus.style.display = list.length === 0 ? '' : 'none';
                var at = -1;
                list.some(function (p, i) { if (p.isNow || !p.isPast) { at = i; return true; } return false; });
                epgList.setItems(list, Math.max(0, at));
                if (list.length > 0) showProgram(list[Math.max(0, at)]);
            } catch (err) {
                if (err && err.cancelled) return;
                U.log('No se pudo cargar la guía', err);
                epgStatus.textContent = T('No se pudo cargar la guía de programación.');
            }
        }

        function showProgram(p) {
            programBox.style.display = '';
            pTitle.textContent = p.title;
            pTime.textContent = U.dayText(p.start) + ' · ' + util.hm(p.start) + ' – ' + util.hm(p.end) + (p.isNow ? T(' · En emisión') : '');
            pDesc.textContent = p.desc && p.desc.trim() ? p.desc : T('Sin descripción.');
            pHint.textContent = p.canCatchup ? T('Pulsa OK para verlo desde el archivo') : '';
        }

        function play(channel) {
            U.player.openChannels(current.indexOf(channel) >= 0 ? current : lib.channels, channel);
        }

        function playCatchup(p) {
            if (!selected || !S.source) return;
            var url = S.source.catchupUrl(selected, p);
            if (!url) return;
            U.player.open([{
                title: selected.name + ' · ' + p.title,
                subtitle: 'Catch-up · ' + U.dayText(p.start) + ' ' + util.hm(p.start) + ' – ' + util.hm(p.end),
                url: url,
                isLive: false,
            }], 0);
        }

        var el = h('div.view.live',
            h('div.col.col-cats', h('h1', { text: T('TV en directo') }), catEl),
            h('div.col.col-channels', h('div.col-head', countText, filter.el), chEl, emptyText),
            h('div.col.col-detail', detail),
            h('div.hint', { text: T('Mantén pulsado OK: favorito (canal) o bloqueo con PIN (categoría)') }));

        updateCounts();
        catList.setItems(cats, 0);
        setCategory(allCat);

        return {
            el: el,
            focus: function () { return current.length > 0 ? chList.focusIndex(chList.index) : catList.focusIndex(catList.index); },
            onShow: function () {
                updateCounts();
                catList.refresh();
                if (category && (category.id === '@fav' || category.id === '@recent')) applyFilter(true);
                updateFav();
            },
            onKey: function (key) {
                if (key === 'red' && catEl.contains(document.activeElement)) { lockCategory(catList.current()); return true; }
                if (key === 'yellow' && chEl.contains(document.activeElement)) { toggleFav(); return true; }
                return false;
            },
        };
    };

    // =====================================================================
    // Movies / series catalogue
    // =====================================================================

    function browser(kind) {
        var lib = S.library;
        var isMovie = kind === 'movie';
        var all = isMovie ? lib.movies : lib.series;
        var virtual = [
            { id: '@all', name: T(isMovie ? 'Todas las películas' : 'Todas las series'), kind: kind, icon: isMovie ? 'film' : 'series', count: 0 },
            { id: '@fav', name: T('Favoritas'), kind: kind, icon: 'star', count: 0 },
        ];
        if (isMovie) virtual.push({ id: '@resume', name: T('Seguir viendo'), kind: kind, icon: 'play', count: 0 });
        virtual.push({ id: '@new', name: T(isMovie ? 'Añadidas recientemente' : 'Actualizadas recientemente'), kind: kind, icon: 'clock', count: 0 });
        var cats = virtual.concat(isMovie ? lib.movieCategories : lib.seriesCategories);
        var category = null, query = '', sort = 0;
        var SORTS = ['Orden del proveedor', 'Nombre (A-Z)', isMovie ? 'Añadidas recientemente' : 'Actualizadas recientemente', 'Mejor valoradas'];

        var countText = h('div.sub');
        var emptyText = h('div.empty');
        var catEl = h('div.list'), gridEl = h('div.grid');
        var filter = ui.field({ icon: 'search', placeholder: T('Buscar'), onInput: util.debounce(function (v) { query = util.fold(v.trim()); applyFilter(); }, 300) });
        var sortBtn = ui.button(T('Ordenar'), 'sort', function () {
            ui.choose(T('Ordenar'), SORTS.map(function (s, i) { return { label: T(s), value: i, checked: i === sort }; })).then(function (v) {
                if (v === undefined) return;
                sort = v;
                applyFilter();
            });
        });

        function itemsFor(c) {
            var visible = all.filter(function (i) { return !S.isHidden(kind, i.cat); });
            if (c.id === '@all') return visible;
            if (c.id === '@fav') return visible.filter(function (i) { return S.isFav(kind, i.id); });
            if (c.id === '@resume') return visible.filter(function (i) { return S.resumeOf(S.key('movie', i.id)) > 0; });
            if (c.id === '@new') {
                return visible.filter(function (i) { return i.added > 0; }).sort(function (a, b) { return b.added - a.added; }).slice(0, 300);
            }
            if (S.isHiddenCat(c)) return [];
            return all.filter(function (i) { return i.cat === c.id; });
        }

        function updateCounts() { virtual.forEach(function (c) { c.count = itemsFor(c).length; }); }

        var catList = new ui.VList(catEl, {
            rowHeight: 74,
            render: categoryRow,
            onFocus: function (c) { if (c !== category) pickLater(c); },
            onSelect: function (c) { enterCategory(c); },
            onLong: function (c) { lockCategory(c); },
        });

        var grid = new ui.VList(gridEl, {
            rowHeight: 384,
            colWidth: 204,
            margin: 0,
            render: function (item) { return h('div.poster-cell', posterCard(item)); },
            onSelect: openPoster,
        });

        var pickLater = util.debounce(function (c) { setCategory(c); }, 250);

        function setCategory(c) {
            pickLater.cancel();
            category = c;
            applyFilter();
        }

        async function enterCategory(c) {
            pickLater.cancel();
            if (c.id.charAt(0) !== '@' && !(await ui.tryUnlock(c))) return;
            setCategory(c);
            catList.refresh();
            if (grid.items.length > 0) grid.focusIndex(0);
        }

        async function lockCategory(c) {
            if (c.id.charAt(0) === '@') return;
            await ui.toggleLock(c);
            updateCounts();
            catList.refresh();
            setCategory(c);
        }

        function applyFilter(keep) {
            if (!category) return;
            var items = itemsFor(category);
            if (query) items = items.filter(function (i) { return matches(i, query); });
            if (sort === 1) {
                var collator = new Intl.Collator('es', { sensitivity: 'base' });
                items = items.slice().sort(function (a, b) { return collator.compare(a.name, b.name); });
            } else if (sort === 2) {
                items = items.slice().sort(function (a, b) { return b.added - a.added; });
            } else if (sort === 3) {
                items = items.slice().sort(function (a, b) { return b.rating - a.rating; });
            }
            var index = keep ? Math.min(grid.index, Math.max(0, items.length - 1)) : 0;
            grid.setItems(items, index);
            countText.textContent = items.length === 1
                ? T(isMovie ? '{0} · 1 película' : '{0} · 1 serie', category.name)
                : T(isMovie ? '{0} · {1:N0} películas' : '{0} · {1:N0} series', category.name, items.length);
            emptyText.style.display = items.length === 0 ? '' : 'none';
            emptyText.textContent = query ? T('No hay resultados para la búsqueda.')
                : S.isHiddenCat(category) ? T('Categoría bloqueada. Pulsa OK para introducir el PIN.')
                : category.id === '@fav' ? T('Aún no tienes favoritas.\nAbre una ficha y pulsa «Favorita».')
                : category.id === '@resume' ? T('Aquí aparecerán las películas que dejes a medias.')
                : T('No hay contenido en esta categoría.');
        }

        var el = h('div.view.browser',
            h('div.col.col-cats', h('h1', { text: T(isMovie ? 'Películas' : 'Series') }), catEl),
            h('div.col.col-grid', h('div.col-head', countText, filter.el, sortBtn), gridEl, emptyText),
            h('div.hint', { text: T('Mantén pulsado OK sobre una categoría para bloquearla con PIN') }));

        updateCounts();
        catList.setItems(cats, 0);
        setCategory(cats[0]);

        return {
            el: el,
            focus: function () { return grid.items.length > 0 ? grid.focusIndex(grid.index) : catList.focusIndex(catList.index); },
            onShow: function () {
                updateCounts();
                catList.refresh();
                if (category && (category.id === '@fav' || category.id === '@resume')) applyFilter(true);
                else grid.refresh();
            },
            onKey: function (key) {
                if (key === 'red' && catEl.contains(document.activeElement)) { lockCategory(catList.current()); return true; }
                return false;
            },
        };
    }

    V.movies = function () { return browser('movie'); };
    V.series = function () { return browser('series'); };

    // =====================================================================
    // Movie page
    // =====================================================================

    function formatDuration(raw) {
        var m = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(raw.trim());
        if (m) {
            var hours = +m[1], mins = +m[2];
            if (hours * 60 + mins >= 1) return hours >= 1 ? hours + ' h ' + mins + ' min' : mins + ' min';
        }
        return /^\d+$/.test(raw.trim()) ? raw.trim() + ' min' : raw;
    }

    function setBackdrop(box, url) {
        if (!url || !/^(https?:\/\/|\/)/i.test(url)) return;
        var img = new Image();
        img.onload = function () { ui.clear(box).appendChild(img); box.classList.add('loaded'); };
        img.src = url;
    }

    function detailPage(poster, info) {
        var backdrop = h('div.backdrop');
        var el = h('div.page.detail.scroll-y', { 'data-pad': '120' }, backdrop, h('div.detail-shade'),
            h('div.detail-body', h('div.detail-poster', poster), info));
        return { el: el, backdrop: backdrop };
    }

    V.movieDetail = function (movie) {
        var key = S.key('movie', movie.id);
        var title = h('h1.detail-title', { text: movie.name });
        var meta = h('div.meta', { text: movie.rating > 0 ? '★ ' + movie.rating.toFixed(1) : '' });
        var plot = h('div.plot'), facts = h('div.facts');
        var status = h('div.empty.small', { text: T('Cargando información…') });
        var posterBox = h('div');
        posterBox.appendChild(ui.picture(movie.img, 'poster-big', movie.name));

        var detail = null;

        function play(startMs) {
            if (!S.source) return;
            // The downloaded file when there is one, so it plays without using the connection.
            var url = (U.downloads && U.downloads.localFile(key)) || S.source.movieUrl(movie);
            U.player.open([{ title: title.textContent, url: url, resumeKey: key, startMs: startMs }], 0);
        }

        /** What is kept with the download so the library can show this page without the provider. */
        function infoOf(d) {
            return {
                plot: d.plot || '', genre: d.genre || '', director: d.director || '', cast: d.cast || '', releaseDate: d.date || '',
                duration: d.duration ? formatDuration(String(d.duration)) : '', country: d.country || '',
                rating: d.rating > 0 ? d.rating : movie.rating || 0, poster: util.firstNonEmpty(d.poster, movie.img), backdrop: d.backdrop || '',
                seriesPlot: '',
            };
        }

        var dlBtn = ui.button(T('Descargar'), 'download', function () {
            if (!U.downloads || !S.source) return;
            if (U.downloads.of(key)) { ui.push(V.downloadsScreen()); return; }
            var name = title.textContent;
            if (U.downloads.start({
                key: key, url: S.source.movieUrl(movie), title: name, image: movie.img, fileName: name, ext: movie.ext,
                isEpisode: false, info: detail ? infoOf(detail) : null,
            })) ui.toast(T('Añadida a descargas'));
        });

        function paintDownload() {
            if (!U.downloads || (S.source && S.source.noDownloads)) { dlBtn.style.display = 'none'; return; }
            var d = U.downloads.of(key);
            ui.clear(dlBtn);
            dlBtn.appendChild(ui.icon(d && d.state === 'completed' ? 'check' : 'download'));
            dlBtn.appendChild(h('span', { text: U.downloads.buttonText(d) }));
        }

        var resumeBtn = ui.button('', 'play', function () { play(S.resumeOf(key)); }, 'primary');
        var playBtn = ui.button('', 'play', function () { play(0); });
        var favBtn = ui.button('', 'star', function () {
            var on = S.toggleFav('movie', movie.id);
            ui.toast(T(on ? 'Añadida a favoritas' : 'Quitada de favoritas'));
            refresh();
        });
        var forgetBtn = ui.button(T('Quitar de «Seguir viendo»'), 'trash', function () {
            S.forgetResume(key);
            ui.toast(T('Quitada de «Seguir viendo»'));
            refresh();
            ui.focus(playBtn);
        });

        function refresh() {
            var resume = S.resumeOf(key);
            resumeBtn.style.display = resume > 0 ? '' : 'none';
            forgetBtn.style.display = resume > 0 ? '' : 'none';
            resumeBtn.lastChild.textContent = T('Continuar desde {0}', util.clock(resume));
            playBtn.classList.toggle('primary', !(resume > 0));
            playBtn.lastChild.textContent = T(resume > 0 ? 'Desde el principio' : 'Reproducir');
            var fav = S.isFav('movie', movie.id);
            favBtn.lastChild.textContent = T(fav ? 'En favoritas' : 'Favorita');
            favBtn.classList.toggle('on', fav);
        }

        function fact(label, value) {
            if (!value || !String(value).trim()) return;
            facts.appendChild(h('div.fact', h('span.fact-label', { text: T(label) }), h('span.fact-value', { text: value })));
        }

        var page = detailPage(posterBox, h('div.detail-info', title, meta,
            h('div.actions.nav-group', resumeBtn, playBtn, dlBtn, favBtn, forgetBtn), status, plot, facts));

        function show(d) {
            detail = d;
            // A download made before the details arrived gets them now.
            var saved = U.downloads && U.downloads.of(key);
            if (saved && !saved.info) U.downloads.setInfo(saved, infoOf(d));
            title.textContent = util.firstNonEmpty(d.name, movie.name);
            if (d.poster && d.poster !== movie.img) ui.clear(posterBox).appendChild(ui.picture(d.poster, 'poster-big', movie.name));
            setBackdrop(page.backdrop, d.backdrop);
            var parts = [];
            if (d.date && d.date.length >= 4) parts.push(d.date.slice(0, 4));
            if (d.duration) parts.push(formatDuration(d.duration));
            if (d.genre) parts.push(d.genre);
            if (d.rating > 0) parts.push('★ ' + d.rating.toFixed(1));
            meta.textContent = parts.join('   ·   ');
            plot.textContent = d.plot || '';
            ui.clear(facts);
            fact('Dirección', d.director);
            fact('Reparto', d.cast);
            fact('País', d.country);
            fact('Estreno', d.date);
        }

        refresh();
        if (S.source) {
            S.source.movieDetail(movie).then(function (d) {
                status.style.display = 'none';
                show(d);
            }, function (err) {
                U.log('No se pudo cargar la ficha de la película', err);
                status.textContent = T('No se pudo cargar la información de la película.');
            });
        }

        paintDownload();
        var offDownloads = U.downloads ? U.downloads.onChange(function () {
            if (!page.el.isConnected) { offDownloads(); return; }
            paintDownload();
        }) : null;

        return {
            el: page.el,
            onShow: function () { refresh(); paintDownload(); },
            onClose: function () { if (offDownloads) offDownloads(); },
            focus: function () { return ui.focus(S.resumeOf(key) > 0 ? resumeBtn : playBtn); },
        };
    };

    // =====================================================================
    // Series page
    // =====================================================================

    V.seriesDetail = function (series) {
        var detail = null, season = null;
        var title = h('h1.detail-title', { text: series.name });
        var meta = h('div.meta');
        var plot = h('div.plot', { text: series.plot || '' });
        var cast = h('div.facts');
        var status = h('div.empty.small', { text: T('Cargando temporadas…') });
        var seasonsEl = h('div.pills.nav-group');
        var episodesEl = h('div.episodes');
        var posterBox = h('div');
        posterBox.appendChild(ui.picture(series.img, 'poster-big', series.name));

        var playBtn = ui.button(T('Reproducir'), 'play', function () { var ep = nextEpisode(); if (ep) play(ep); }, 'primary');
        var favBtn = ui.button('', 'star', function () {
            var on = S.toggleFav('series', series.id);
            ui.toast(T(on ? 'Añadida a favoritas' : 'Quitada de favoritas'));
            updateFav();
        });

        function updateFav() {
            var fav = S.isFav('series', series.id);
            favBtn.lastChild.textContent = T(fav ? 'En favoritas' : 'Favorita');
            favBtn.classList.toggle('on', fav);
        }

        function allEpisodes() {
            var all = [];
            if (detail) detail.seasons.forEach(function (s) { all = all.concat(s.episodes); });
            return all;
        }

        /** The episode to continue: one with a resume point, otherwise the first one not watched after the last watched. */
        function nextEpisode() {
            var all = allEpisodes();
            if (all.length === 0) return null;
            var resumed = all.filter(function (e) { return S.resumeOf(S.episodeKey(e.id)) > 0; })[0];
            if (resumed) return resumed;
            var last = -1;
            all.forEach(function (e, i) { if (S.isWatched(S.episodeKey(e.id))) last = i; });
            return last >= 0 && last + 1 < all.length ? all[last + 1] : all[0];
        }

        function updatePlay() {
            var next = nextEpisode();
            playBtn.classList.toggle('disabled', !next);
            if (!next) return;
            var started = S.resumeOf(S.episodeKey(next.id)) > 0 ||
                allEpisodes().some(function (e) { return S.isWatched(S.episodeKey(e.id)); });
            playBtn.lastChild.textContent = T(started ? 'Continuar T{0} E{1}' : 'Reproducir T{0} E{1}', next.season, next.num);
        }

        function play(episode) {
            if (!detail || !S.source) return;
            var name = title.textContent;
            // The whole series is the playlist so the next episode (also across seasons) plays automatically.
            var all = allEpisodes();
            U.player.open(all.map(function (e) {
                var k = S.episodeKey(e.id);
                return {
                    title: T('{0} · T{1} E{2}', name, e.season, e.num),
                    subtitle: e.title,
                    url: (U.downloads && U.downloads.localFile(k)) || S.source.episodeUrl(e),
                    resumeKey: k,
                    startMs: S.resumeOf(k),
                    isEpisode: true,
                    seriesKey: S.key('series', series.id),
                    episodeLabel: T('T{0} E{1}', e.season, e.num),
                };
            }), all.indexOf(episode));
        }

        function durationText(secs) {
            if (!(secs > 0)) return '';
            return secs >= 3600 ? Math.floor(secs / 3600) + ' h ' + Math.floor(secs % 3600 / 60) + ' min' : Math.max(1, Math.floor(secs / 60)) + ' min';
        }

        // ----- Downloads -----

        var canDownload = !!U.downloads && !(S.source && S.source.noDownloads);

        /** What is kept with an episode's download so the library can show it without the provider. */
        function infoOf(ep) {
            var d = detail || {};
            return {
                plot: ep.plot || '', duration: durationText(ep.secs), genre: util.firstNonEmpty(d.genre, series.genre),
                director: d.director || '', cast: d.cast || '', releaseDate: util.firstNonEmpty(d.date, series.date), country: '',
                rating: d.rating > 0 ? d.rating : series.rating || 0, poster: util.firstNonEmpty(d.cover, series.img),
                backdrop: d.backdrop || '', seriesPlot: util.firstNonEmpty(d.plot, series.plot),
            };
        }

        function downloadOf(ep) { return canDownload ? U.downloads.of(S.episodeKey(ep.id)) : null; }

        function download(ep, quiet) {
            if (!S.source) return false;
            var name = title.textContent;
            var code = 'S' + util.pad2(ep.season) + 'E' + util.pad2(ep.num);
            return U.downloads.start({
                key: S.episodeKey(ep.id), url: S.source.episodeUrl(ep), title: T('{0} · T{1} E{2}', name, ep.season, ep.num), subtitle: ep.title,
                image: util.firstNonEmpty(ep.img, detail && detail.cover, series.img), group: name,
                fileName: ep.title && ep.title.trim() ? name + ' - ' + code + ' - ' + ep.title : name + ' - ' + code,
                ext: ep.ext, isEpisode: true, season: ep.season, episode: ep.num, info: infoOf(ep), quiet: quiet,
            });
        }

        /** Queues every episode of the season on screen that is not on the download list yet. */
        function downloadSeason() {
            var s = season || (detail && detail.seasons[0]);
            if (!s) return;
            var pending = s.episodes.filter(function (ep) { return !downloadOf(ep); });
            if (pending.length === 0) { ui.push(V.downloadsScreen()); return; }
            var added = pending.filter(function (ep) { return download(ep, true); }).length;
            if (added === 0) ui.alert(T('No se puede descargar'), T('Este contenido se emite como streaming y no como un archivo, así que no se puede guardar.'));
            else ui.toast(added === 1 ? T('1 episodio añadido a descargas') : T('{0} episodios añadidos a descargas', added));
        }

        var seasonDlBtn = ui.button(T('Descargar temporada'), 'download', downloadSeason);
        seasonDlBtn.style.display = 'none';

        /** Menu key (or holding OK) on an episode. */
        function episodeMenu(ep) {
            var d = downloadOf(ep);
            var options = [{ label: T('Reproducir'), value: 'play' }];
            if (S.resumeOf(S.episodeKey(ep.id)) > 0) options.push({ label: T('Reproducir desde el principio'), value: 'start' });
            if (canDownload) options.push(d ? { label: T('Ver en Descargas'), value: 'downloads', note: U.downloads.buttonText(d) } : { label: T('Descargar episodio'), value: 'download' });
            ui.choose(T('T{0} E{1} · {2}', ep.season, ep.num, ep.title), options).then(function (v) {
                if (v === 'play') play(ep);
                else if (v === 'start') { S.forgetResume(S.episodeKey(ep.id)); play(ep); }
                else if (v === 'downloads') ui.push(V.downloadsScreen());
                else if (v === 'download' && download(ep, false)) ui.toast(T('Añadido a descargas'));
            });
        }

        function downloadMark(ep) {
            var d = downloadOf(ep);
            if (!d) return null;
            if (d.state === 'completed') return h('span.episode-dl', ui.icon('download'));
            if (d.state === 'failed') return h('span.episode-dl.failed', { text: '!' });
            return h('span.episode-dl', { text: d.state === 'downloading' ? Math.round(U.downloads.percent(d) * 100) + ' %' : '…' });
        }

        function showSeason(s, focusIndex) {
            season = s;
            Array.prototype.forEach.call(seasonsEl.children, function (pill) { pill.classList.toggle('current', pill._season === s); });
            ui.clear(episodesEl);
            s.episodes.forEach(function (ep) {
                var k = S.episodeKey(ep.id);
                var resume = S.resumeOf(k), watched = S.isWatched(k);
                var progress = resume > 0 ? (ep.secs > 0 ? Math.min(1, Math.max(0.02, resume / 1000 / ep.secs)) : 0.05) : 0;
                var row = h('div.episode.f' + (watched ? '.watched' : ''), { tabIndex: -1, onclick: function () { play(ep); } },
                    h('span.episode-num', { text: 'E' + util.pad2(ep.num) }),
                    h('div.episode-text', h('div.episode-title', { text: ep.title }),
                        ep.plot ? h('div.episode-plot', { text: ep.plot }) : null,
                        progress > 0 ? h('div.epg-progress', h('div', { style: 'width:' + Math.round(progress * 100) + '%' })) : null),
                    h('span.episode-side', downloadMark(ep), watched ? ui.icon('check') : null, h('span', { text: durationText(ep.secs) })));
                ui.onLong(row, function () { episodeMenu(ep); });
                episodesEl.appendChild(row);
            });
            seasonDlBtn.style.display = canDownload && s.episodes.length > 0 ? '' : 'none';
            seasonDlBtn.lastChild.textContent = s.episodes.every(function (ep) { return downloadOf(ep); }) ? T('Ver descargas')
                : T(detail && detail.seasons.length > 1 ? 'Descargar temporada' : 'Descargar todo');
            if (focusIndex !== undefined && episodesEl.children[focusIndex]) ui.focus(episodesEl.children[focusIndex]);
        }

        var page = detailPage(posterBox, h('div.detail-info', title, meta,
            h('div.actions.nav-group', playBtn, seasonDlBtn, favBtn), plot, cast, status));
        page.el.appendChild(h('div.detail-episodes', seasonsEl, episodesEl));

        function show(d) {
            detail = d;
            // Downloads made before the details were known get them now.
            if (canDownload) {
                d.seasons.forEach(function (s) {
                    s.episodes.forEach(function (ep) { var dl = downloadOf(ep); if (dl && !dl.info) U.downloads.setInfo(dl, infoOf(ep)); });
                });
            }
            title.textContent = util.firstNonEmpty(d.name, series.name);
            if (d.cover && d.cover !== series.img) ui.clear(posterBox).appendChild(ui.picture(d.cover, 'poster-big', series.name));
            setBackdrop(page.backdrop, d.backdrop);
            plot.textContent = d.plot || '';
            ui.clear(cast);
            if (d.cast) cast.appendChild(h('div.fact', h('span.fact-label', { text: T('Reparto') }), h('span.fact-value', { text: d.cast })));
            if (d.director) cast.appendChild(h('div.fact', h('span.fact-label', { text: T('Dirección') }), h('span.fact-value', { text: d.director })));
            var parts = [];
            if (d.date && d.date.length >= 4) parts.push(d.date.slice(0, 4));
            if (d.genre) parts.push(d.genre);
            if (d.rating > 0) parts.push('★ ' + d.rating.toFixed(1));
            parts.push(d.seasons.length === 1 ? T('1 temporada') : T('{0} temporadas', d.seasons.length));
            meta.textContent = parts.join('   ·   ');
            status.style.display = d.seasons.length === 0 ? '' : 'none';
            status.textContent = T('Esta serie no tiene episodios disponibles.');
            ui.clear(seasonsEl);
            seasonsEl.style.display = d.seasons.length > 1 ? '' : 'none';
            d.seasons.forEach(function (s) {
                var pill = h('div.pill.f', {
                    tabIndex: -1, text: s.name && s.name.trim() ? s.name : T('Temporada {0}', s.number),
                    onclick: function () { showSeason(s); },
                });
                pill._season = s;
                seasonsEl.appendChild(pill);
            });
            var start = nextEpisode();
            var startSeason = d.seasons.filter(function (s) { return start && s.episodes.indexOf(start) >= 0; })[0] || d.seasons[0];
            if (startSeason) showSeason(startSeason);
            updatePlay();
            // The page opened before its episodes were known, with the focus on the only button available then.
            if (document.activeElement === favBtn && start) ui.focus(playBtn);
        }

        updateFav();
        updatePlay();
        if (S.source) {
            S.source.seriesDetail(series).then(show, function (err) {
                U.log('No se pudo cargar la serie', err);
                status.textContent = T('No se pudo cargar la información de la serie.');
            });
        }

        // Download states change while the page is open: the rows are painted again keeping the focus.
        var offDownloads = canDownload ? U.downloads.onChange(util.debounce(function () {
            if (!page.el.isConnected) { offDownloads(); return; }
            if (!season || ui.top() !== screen) return;
            var a = document.activeElement;
            var i = Array.prototype.indexOf.call(episodesEl.children, a);
            showSeason(season, i >= 0 ? i : undefined);
        }, 300)) : null;

        var screen = {
            el: page.el,
            onClose: function () { if (offDownloads) offDownloads(); },
            focus: function () { return ui.focus(playBtn.classList.contains('disabled') ? favBtn : playBtn); },
            onShow: function (first) {
                updateFav();
                if (first || !detail) return;
                updatePlay();
                // Back from the player: show the season of the episode to continue, with its new progress.
                var next = nextEpisode();
                var s = detail.seasons.filter(function (x) { return next && x.episodes.indexOf(next) >= 0; })[0] || season;
                if (s) showSeason(s, next ? Math.max(0, s.episodes.indexOf(next)) : 0);
            },
        };
        return screen;
    };

    // =====================================================================
    // Search
    // =====================================================================

    V.search = function () {
        var MAX = 60;
        var results = h('div.search-results.scroll-y', { 'data-pad': '120' });
        var hint = h('div.empty', { text: T('Busca en todo tu catálogo a la vez.') });
        var lastQuery = null;

        function section(title, total, nodes) {
            if (total === 0) return;
            var label = total > MAX ? T('{0} · {1:N0} (se muestran {2})', T(title), total, MAX) : T(title) + ' · ' + total;
            results.appendChild(h('h2', { text: label }));
            results.appendChild(h('div.wrap', nodes));
        }

        function run(text) {
            var lib = S.library;
            var raw = text.trim(), q = util.fold(raw);
            if (!lib || q === lastQuery) return;
            lastQuery = q;
            ui.clear(results);
            if (q.length < 2) {
                hint.style.display = '';
                hint.textContent = T(q.length === 0 ? 'Busca en todo tu catálogo a la vez.' : 'Escribe al menos 2 letras.');
                return;
            }
            var chans = lib.channels.filter(function (c) { return !S.isHidden('live', c.cat) && matches(c, q); });
            var movies = lib.movies.filter(function (m) { return !S.isHidden('movie', m.cat) && matches(m, q); });
            var series = lib.series.filter(function (s) { return !S.isHidden('series', s.cat) && matches(s, q); });
            var none = chans.length + movies.length + series.length === 0;
            hint.style.display = none ? '' : 'none';
            hint.textContent = T('No hay resultados para «{0}».', raw);
            var poster = function (item) {
                var card = posterCard(item);
                card.classList.add('f');
                card.tabIndex = -1;
                card.addEventListener('click', function () { openPoster(item); });
                return card;
            };
            section('Canales', chans.length, chans.slice(0, MAX).map(function (c) {
                return h('div.channel-card.f', { tabIndex: -1, onclick: function () { U.player.openChannels(chans, c); } },
                    ui.picture(c.logo, 'logo-big', c.name), h('div.channel-card-name', { text: c.name }));
            }));
            section('Películas', movies.length, movies.slice(0, MAX).map(poster));
            section('Series', series.length, series.slice(0, MAX).map(poster));
            results.scrollTop = 0;
        }

        var field = ui.field({ icon: 'search', placeholder: T('Canales, películas o series'), onInput: util.debounce(run, 350) });
        field.el.classList.add('search-field');
        return {
            el: h('div.view.search', h('h1', { text: T('Buscar') }), field.el, hint, results),
            focus: function () { return ui.focus(field.el); },
        };
    };

    // =====================================================================
    // Account
    // =====================================================================

    V.account = function () {
        var rows = h('div.rows');
        var status = h('div.sub');
        var pill = h('span.status-pill', { style: 'display:none' });
        var requested = false;

        function row(label, value) {
            rows.appendChild(h('div.info-row', h('span', { text: T(label) }), h('span.info-value', { text: value })));
        }

        function statusLabel(s) {
            var map = { active: 'Activa', expired: 'Caducada', banned: 'Bloqueada', disabled: 'Desactivada', '': 'Estado desconocido' };
            var k = String(s).toLowerCase();
            return k in map ? T(map[k]) : s;
        }

        function daysLeft(exp) {
            var days = Math.ceil((exp - Date.now()) / 86400000);
            return days < 0 ? T('caducada') : days === 1 ? T('queda 1 día') : T('quedan {0} días', days);
        }

        function render(info) {
            var a = S.account, lib = S.library;
            if (!a) return;
            ui.clear(rows);
            pill.style.display = info ? '' : 'none';
            if (info) {
                pill.textContent = statusLabel(info.status);
                pill.classList.toggle('off', !info.isActive);
            }
            if (a.type === 'xtream' || a.type === 'jellyfin') {
                row('Servidor', a.type === 'jellyfin' && S.source && S.source.base ? S.source.base : a.server);
                row('Usuario', a.username);
            } else if (a.type === 'plex') {
                row('Servidor', util.hostOf(S.source && S.source.base ? S.source.base : a.server) || 'plex.tv');
            } else if (a.type === 'folder') {
                row('Carpeta', S.accountDetail(a));
            } else {
                row('Lista', util.hostOf(a.m3uSource));
                if (a.epgUrl) row('Guía EPG', util.hostOf(a.epgUrl));
            }
            if (info) {
                row('Caduca', info.expires ? util.dateTime(info.expires) + ' · ' + daysLeft(info.expires) : T('Sin caducidad'));
                row('Cuenta de prueba', T(info.isTrial ? 'Sí' : 'No'));
                row('Conexiones', info.maxConnections > 0 ? T('{0} activas de {1}', info.activeConnections, info.maxConnections) : T('Ilimitadas'));
                if (info.formats) row('Formatos', info.formats);
                if (info.timezone) row('Zona horaria', info.timezone);
                if (info.message) row('Mensaje', info.message);
            }
            if (lib) row('Contenido actualizado', util.dateTime(lib.loadedAt));
        }

        function note(kind, n) { return n === 1 ? T(kind + ' · 1 categoría') : T(kind + ' · {0} categorías', n); }

        function figure(n, text) {
            return h('div.figure', h('div.figure-number', { text: n.toLocaleString(U.L.locale()) }), h('div.sub', { text: text }));
        }

        var a = S.account, lib = S.library;
        var el = h('div.view.account-view.scroll-y', { 'data-pad': '140' },
            h('h1', { text: T('Cuenta') }),
            h('div.account-head',
                h('span.avatar.big', { text: (a.name || '?').charAt(0).toUpperCase() }),
                h('div', h('div.detail-name', { text: a.name }), h('div.sub', { text: S.accountKind(a) })), pill),
            h('div.figures',
                lib.channels.length > 0 || a.type === 'xtream' || a.type === 'm3u' ? figure(lib.channels.length, note('canales', lib.liveCategories.length)) : null,
                figure(lib.movies.length, note('películas', lib.movieCategories.length)),
                figure(lib.series.length, note('series', lib.seriesCategories.length))),
            lib.warnings.length > 0 ? h('div.error-box', { text: lib.warnings.join('\n') }) : null,
            h('div.actions.nav-group',
                ui.button(T('Actualizar contenido'), 'refresh', function () { U.app.openAccount(S.account, true); }, 'primary'),
                ui.button(T('Cambiar de cuenta'), 'exit', function () { U.app.switchAccount(); })),
            status,
            h('h3', { text: T('DETALLES') }), rows);

        render(S.source && S.source.info);

        return {
            el: el,
            onShow: function () {
                if (requested || !S.source || !S.source.isXtream) return;
                requested = true;
                status.textContent = T('Consultando el estado de la cuenta…');
                S.source.refreshInfo().then(function (info) {
                    status.textContent = '';
                    render(info);
                }, function (err) {
                    status.textContent = T('No se pudo consultar el estado: {0}', U.friendly(err));
                });
            },
        };
    };

    // =====================================================================
    // Settings (Samsung TV). The Android app has its own, with downloads, backups and updates (views-android.js).
    // =====================================================================

    V.settings = function () {
        var st = S.settings;
        var el = h('div.view.settings-view.scroll-y', { 'data-pad': '140' });
        var painters = [];

        function save() { S.saveSettings(); }

        function option(title, note, valueText, onClick) {
            var value = h('span.setting-value', { text: valueText() });
            painters.push(function () { value.textContent = valueText(); });
            return h('div.setting.f', {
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

        /** What the profile in use plays by default: «Español · subtítulos desactivados»… */
        function tracksText() {
            var p = S.profile || {}, parts = [];
            if (p.audio) parts.push(U.trackLangLabel(p.audio));
            if (p.subtitles === 'off') parts.push(T('sin subtítulos (salvo los forzados)'));
            else if (p.subtitles) parts.push(T('subtítulos: {0}', U.trackLangLabel(p.subtitles)));
            return parts.length > 0 ? parts.join(' · ') : T('Los del vídeo');
        }

        var tracksRow = option('Audio y subtítulos preferidos',
            'Se recuerdan al elegirlos en el reproductor (botones amarillo y azul) y se aplican en los siguientes vídeos. OK para olvidarlos.',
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

        /** With no account open (settings reached from the sign-in screen) only the screens are painted again. */
        function languageChanged() {
            if (S.account) { U.app.languageChanged(); return; }
            U.L.set(st.language);
            ui.reset();
            ui.push(V.login());
            ui.push(V.standaloneSettings());
        }

        var model = U.native.info().model;
        [
            h('h1', { text: T('Ajustes') }),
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
            tracksRow,
            toggle('Reproducir el siguiente episodio automáticamente', '', 'autoPlayNextEpisode'),
            toggle('Abrir el último canal visto al entrar', '', 'autoPlayLastChannel'),
            h('h3', { text: T('GUÍA DE PROGRAMACIÓN') }),
            choice('Ajuste horario', 'Por si la guía sale adelantada o retrasada.', 'epgOffsetHours', offsets),
            h('h3', { text: T('CONTROL PARENTAL') }),
            option('PIN de bloqueo', 'Mantén pulsado OK sobre una categoría para bloquearla. El PIN inicial es 0000.',
                function () { return T('Cambiar PIN'); }, changePin),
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
            h('div.sub.about', {
                text: T('Umbra {0} para Samsung TV (Tizen) · Reproductor AVPlay', U.VERSION) + (model ? '   ·   ' + model : ''),
            }),
        ].forEach(function (node) { el.appendChild(node); });

        // Back from the profile screens: names and preferences may have changed.
        return { el: el, onShow: function () { painters.forEach(function (paint) { paint(); }); } };
    };

    /** Settings as a screen of its own (from the sign-in screen, with no account open). */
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
