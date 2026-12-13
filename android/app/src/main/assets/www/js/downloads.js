/*
 * Downloads and the library: the list the app keeps (Downloads.kt), the «Descargas» screen, the library of what is
 * saved on the device (it plays without connection, also from the sign-in screen), exporting it to a .zip and
 * importing one, and a picker for files of the device or a USB drive.
 * Port of src/Umbra.App/Views/DownloadsView, LibraryView and LibraryDetailView.
 */
(function () {
    'use strict';

    var ui = U.ui, h = ui.h, util = U.util, S = U.state, V = U.views;
    var T = function () { return U.L.t.apply(null, arguments); };
    var N = U.native;

    var LOCAL_ACCOUNT = 'library';

    // =====================================================================
    // The list
    // =====================================================================

    var items = [];
    var listeners = [];
    var suspended = false;

    function load() { items = N.json('dlList', [], []) || []; }

    function changed() {
        listeners.slice().forEach(function (fn) {
            try { fn(); } catch (e) { U.log('Error al refrescar las descargas', e); }
        });
    }

    function size(bytes) {
        if (!(bytes > 0)) return '0 MB';
        var units = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0, v = bytes;
        while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
        var text = v >= 100 || i < 2 ? Math.round(v).toString() : v.toFixed(1);
        try { text = (+text).toLocaleString(U.L.locale(), { maximumFractionDigits: 1 }); } catch (e) { /* plain number */ }
        return text + ' ' + units[i];
    }

    var D = U.downloads = {
        size: size,
        items: function () { return items; },

        onChange: function (fn) {
            listeners.push(fn);
            return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
        },

        find: function (accountId, key) {
            return items.filter(function (i) { return i.accountId === accountId && i.key === key; })[0] || null;
        },

        /** The download of a movie or episode of the open account. */
        of: function (key) { return S.account ? D.find(S.account.id, key) : null; },

        /** The downloaded file when there is one, so it plays without using the connection. */
        localFile: function (key) {
            var item = D.of(key);
            return item && item.state === 'completed' ? item.filePath : null;
        },

        /** What can be watched: finished downloads. */
        ready: function () { return items.filter(function (i) { return i.state === 'completed'; }); },

        runningCount: function () { return items.filter(function (i) { return i.state === 'downloading' || i.state === 'queued'; }).length; },

        suspend: function (on) {
            if (suspended === !!on) return;
            suspended = !!on;
            N.call('dlSuspend', [suspended]);
        },

        isSuspended: function () { return suspended; },

        percent: function (item) {
            if (item.state === 'completed') return 1;
            return item.total > 0 ? Math.max(0, Math.min(1, item.received / item.total)) : 0;
        },

        /**
         * Queues a movie or episode. opts: { key, url, title, subtitle, image, group, fileName, ext, isEpisode, info,
         * quiet }. False when it is already on the list or cannot be saved (with a message unless quiet).
         */
        start: function (opts) {
            if (!S.account || !S.source) return false;
            if (!N.available) {
                if (!opts.quiet) ui.alert(T('No se puede descargar'), T('Las descargas solo funcionan en la app de Android.'));
                return false;
            }
            if (S.source.noDownloads) {
                if (!opts.quiet) ui.alert(T('No hace falta descargarlo'), T('Los vídeos de una carpeta ya están en el dispositivo o en tu red.'));
                return false;
            }
            if (D.find(S.account.id, opts.key)) return false;
            if (!N.call('dlCanDownload', [opts.url], false)) {
                if (!opts.quiet) ui.alert(T('No se puede descargar'), T('Este contenido se emite como streaming y no como un archivo, así que no se puede guardar.'));
                return false;
            }
            var request = {
                accountId: S.account.id, key: opts.key, url: opts.url, title: opts.title, subtitle: opts.subtitle || '',
                image: opts.image || '', group: opts.group || '', fileName: opts.fileName || opts.title, ext: opts.ext || '',
                isEpisode: !!opts.isEpisode, season: opts.season || 0, episode: opts.episode || 0,
            };
            if (opts.info) request.info = opts.info;
            N.call('dlEnqueue', [JSON.stringify(request)]);
            // Shown at once; the app sends the real item a moment later.
            items.push(Object.assign({ id: 'pending:' + opts.key, state: 'queued', total: 0, received: 0, error: '', added: Date.now(), filePath: '' }, request));
            changed();
            setTimeout(function () { load(); changed(); }, 400);
            // The connection limit decides whether downloads must wait while a stream plays: ask for it if unknown.
            var source = S.source;
            if (source.isXtream && !source.info) source.refreshInfo().catch(function (err) { U.log('No se pudo consultar el límite de conexiones', err); });
            return true;
        },

        setInfo: function (item, info) {
            if (!item || !info || item.id.indexOf('pending:') === 0) return;
            item.info = info;
            N.call('dlSetInfo', [item.id, JSON.stringify(info)]);
        },

        pause: function (item) { N.call('dlPause', [item.id]); },
        resume: function (item) { N.call('dlResume', [item.id]); },
        remove: function (item) {
            N.call('dlRemove', [item.id]);
            items = items.filter(function (i) { return i !== item; });
            changed();
        },

        stateText: function (item) {
            var got = size(item.received), all = item.total > 0 ? size(item.total) : '';
            switch (item.state) {
                case 'downloading':
                    return (all ? T('{0} de {1}', got, all) : got) + (item.speed > 0 ? '   ·   ' + size(item.speed) + '/s' : '');
                case 'queued': return suspended ? T('En pausa mientras ves un vídeo') : T('En cola');
                case 'paused': return T('En pausa') + (item.received > 0 ? '   ·   ' + (all ? T('{0} de {1}', got, all) : got) : '');
                case 'completed': return T('Completada') + '   ·   ' + size(item.total || item.received);
                default: return T('Error: {0}', item.error || T('no se pudo descargar'));
            }
        },

        /** «Descargar», «Descargando 45 %»… for the button of a movie page. */
        buttonText: function (item) {
            if (!item) return T('Descargar');
            switch (item.state) {
                case 'completed': return T('Descargada');
                case 'downloading': return T('Descargando {0}', Math.round(D.percent(item) * 100) + ' %');
                case 'queued': return T('En cola');
                case 'paused': return T('Descarga en pausa');
                default: return T('Error en la descarga');
            }
        },
    };

    if (N.available) {
        load();
        N.on('downloads', function (list) {
            items = Array.isArray(list) ? list : [];
            changed();
        });
        N.on('downloadFinished', function (item) {
            if (!item) return;
            items = items.map(function (i) { return i.id === item.id ? item : i; });
            changed();
            if (item.state === 'completed') ui.toast(T('Descarga completada: {0}', item.title));
        });
    }

    // =====================================================================
    // «Descargas»
    // =====================================================================

    V.downloads = function () {
        var listEl = h('div.dl-list');
        var sub = h('div.sub');
        var empty = h('div.empty', { text: T('No hay descargas. Abre una película o una serie y elige «Descargar».'), style: 'display:none' });

        function ordered() {
            // What is still moving first, then what is finished, newest first.
            var rank = { downloading: 0, queued: 1, paused: 2, failed: 3, completed: 4 };
            return items.slice().sort(function (a, b) {
                return (rank[a.state] - rank[b.state]) || (b.added - a.added);
            });
        }

        var list = new ui.VList(listEl, {
            rowHeight: 132,
            render: function (item) {
                var pct = D.percent(item);
                return h('div.dl-row' + (item.state === 'failed' ? '.failed' : ''),
                    ui.picture(util.firstNonEmpty(item.image, item.info && item.info.poster), 'dl-img', item.title),
                    h('div.dl-text',
                        h('div.dl-title', { text: item.title + (item.subtitle ? ' · ' + item.subtitle : '') }),
                        h('div.dl-status', { text: D.stateText(item) }),
                        item.state !== 'completed' ? h('div.progress', h('div', { style: 'width:' + Math.round(pct * 100) + '%' })) : null),
                    h('span.dl-badge', { text: item.state === 'completed' ? '' : Math.round(pct * 100) + ' %' }),
                    item.state === 'completed' ? h('span.dl-badge', ui.icon('check')) : null);
            },
            onSelect: function (item) { actions(item); },
            onLong: function (item) { actions(item); },
        });

        function paint() {
            var all = ordered();
            var current = list.current();
            var index = current ? Math.max(0, all.map(function (i) { return i.id; }).indexOf(current.id)) : 0;
            list.items = all;
            list.index = Math.min(index, Math.max(0, all.length - 1));
            list.refresh();
            empty.style.display = all.length === 0 ? '' : 'none';
            var moving = all.filter(function (i) { return i.state === 'downloading' || i.state === 'queued'; }).length;
            var done = all.filter(function (i) { return i.state === 'completed'; });
            var parts = [];
            if (moving > 0) parts.push(moving === 1 ? T('1 en curso') : T('{0} en curso', moving));
            if (done.length > 0) parts.push(T('{0} completadas', done.length) + ' · ' + size(done.reduce(function (s, i) { return s + (i.total || 0); }, 0)));
            var folders = N.json('dlFolders', [], []);
            var folder = folders[S.settings.downloadsFolder] || folders[0];
            if (folder && folder.free > 0) parts.push(T('{0} libres', size(folder.free)));
            sub.textContent = parts.join('   ·   ') || T('Lo que descargues aparecerá aquí.');
        }

        async function actions(item) {
            var options = [];
            if (item.state === 'completed') options.push({ label: T('Reproducir'), value: 'play' });
            if (item.state === 'downloading' || item.state === 'queued') options.push({ label: T('Pausar'), value: 'pause' });
            if (item.state === 'paused') options.push({ label: T('Reanudar'), value: 'resume' });
            if (item.state === 'failed') options.push({ label: T('Reintentar'), value: 'resume' });
            options.push({ label: T(item.state === 'completed' ? 'Eliminar del dispositivo' : 'Cancelar y eliminar'), value: 'remove' });
            var v = await ui.choose(item.title, options);
            if (v === 'play') playLibrary([item], item);
            else if (v === 'pause') D.pause(item);
            else if (v === 'resume') D.resume(item);
            else if (v === 'remove') {
                var yes = await ui.confirm(T('¿Eliminar «{0}»?', item.title),
                    T(item.state === 'completed' ? 'El archivo se borrará del dispositivo.' : 'Se borrará lo que se haya descargado.'), T('Eliminar'));
                if (yes) D.remove(item);
            }
        }

        var el;
        var off = D.onChange(function () { if (!el.isConnected) { off(); return; } paint(); });
        el = h('div.view.downloads-view',
            h('h1', { text: T('Descargas') }),
            h('div.col-head', sub),
            listEl, empty);
        paint();

        return {
            el: el,
            onHide: function () { },
            onClose: off,
            focus: function () { return items.length > 0 ? list.focusIndex(list.index) : false; },
        };
    };

    /** «Descargas» as a screen of its own, opened from a movie or series page. */
    V.downloadsScreen = function () {
        var view = V.downloads();
        var screen = {
            el: h('div.page.library-page', view.el),
            onClose: view.onClose,
            focus: view.focus,
            onBack: function () { ui.pop(screen); },
        };
        return screen;
    };

    // =====================================================================
    // Library
    // =====================================================================

    /** Episodes are titled «Serie · T1 E2»: the series is what comes before the last separator. */
    function seriesOf(item) {
        var cut = item.title.lastIndexOf(' · ');
        return cut > 0 ? item.title.slice(0, cut) : item.title;
    }

    function fileName(path) { return String(path || '').slice(String(path || '').lastIndexOf('/') + 1); }

    /** File names carry «S01E02», so their order is the order of the episodes. */
    function episodesOf(list, series) {
        return list.filter(function (i) { return i.isEpisode && seriesOf(i) === series; }).sort(function (a, b) {
            return fileName(a.filePath).toLowerCase() < fileName(b.filePath).toLowerCase() ? -1 : 1;
        });
    }

    function sizeOf(list) { return size(list.reduce(function (s, i) { return s + (i.total || i.received || 0); }, 0)); }

    function count(n, one, many) { return n === 1 ? T(one) : T(many, n); }

    /** Plays item; with a list, the rest follow as the next episodes. Progress is the one of the account it came from. */
    function playLibrary(list, item, fromStart) {
        S.useDataOf(item.accountId || LOCAL_ACCOUNT);
        var playable = list.filter(function (i) { return i.state === 'completed' && i.filePath; });
        U.player.open(playable.map(function (i) {
            return {
                title: i.title, subtitle: i.subtitle || '', url: i.filePath, isEpisode: !!i.isEpisode, resumeKey: i.key,
                startMs: fromStart && i === item ? 0 : S.resumeOf(i.key),
            };
        }), Math.max(0, playable.indexOf(item)));
    }

    D.play = playLibrary;

    function libraryTiles() {
        var ready = D.ready();
        var movies = ready.filter(function (i) { return !i.isEpisode; }).sort(function (a, b) { return b.added - a.added; }).map(function (i) {
            return { name: i.title, img: util.firstNonEmpty(i.info && i.info.poster, i.image), caption: sizeOf([i]), items: [i], isSeries: false };
        });
        var groups = {};
        ready.filter(function (i) { return i.isEpisode; }).forEach(function (i) { (groups[seriesOf(i)] = groups[seriesOf(i)] || []).push(i); });
        var series = Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, U.L.locale(), { sensitivity: 'base' }); }).map(function (name) {
            var eps = episodesOf(groups[name], name);
            var poster = eps.map(function (e) { return e.info && e.info.poster; }).filter(Boolean)[0];
            return { name: name, img: util.firstNonEmpty(poster, eps[0].image), caption: count(eps.length, '1 episodio', '{0} episodios') + ' · ' + sizeOf(eps), items: eps, isSeries: true };
        });
        return { ready: ready, movies: movies, series: series };
    }

    /**
     * What is saved on the device and ready to watch: movies and, grouped by series, episodes. Inside the shell it
     * is a section; opened from the sign-in screen (no account) it is a screen of its own.
     */
    V.library = function (shell) {
        var standalone = !shell;
        var selecting = false, selected = {};
        var tiles = [];
        var gridEl = h('div.grid.library-grid');
        var sub = h('div.sub');
        var empty = h('div.empty', { style: 'display:none' },
            h('div', { text: T('Lo que descargas, listo para ver sin conexión.') }),
            h('div.sub', { text: T('Abre una película o una serie de una cuenta y elige «Descargar», o importa una biblioteca exportada.') }));
        var exportBtn = ui.button(T('Exportar'), 'upload', function () { toggleSelect(); });
        var importBtn = ui.button(T('Importar'), 'download', function () { importLibrary(); });
        var doneBtn = ui.button('', 'check', function () { exportSelected(); }, 'primary');
        var cancelBtn = ui.button(T('Cancelar'), null, function () { toggleSelect(); });
        var accountsBtn = standalone ? ui.button(T('Cuentas'), 'user', function () { goAccounts(); }) : null;
        var settingsBtn = standalone ? ui.button(T('Ajustes'), 'settings', function () { ui.push(V.standaloneSettings()); }) : null;
        var actionsEl = h('div.actions.nav-group');

        function goAccounts() {
            if (ui.stack.length > 1) ui.pop(screen);
            else { ui.reset(); ui.push(V.login()); }
        }

        function isSelected(tile) { return tile.items.every(function (i) { return selected[i.id]; }); }

        var grid = new ui.VList(gridEl, {
            rowHeight: 384,
            colWidth: 204,
            render: function (tile) {
                return h('div.poster-cell', h('div.poster-card',
                    ui.picture(tile.img, 'poster-img', tile.name),
                    selecting ? h('span.select-mark' + (isSelected(tile) ? '.on' : ''), isSelected(tile) ? ui.icon('check') : null) : null,
                    tile.isSeries ? h('span.poster-rating', { text: String(tile.items.length) }) : null,
                    h('div.poster-name', { text: tile.name }),
                    h('div.poster-sub', { text: tile.caption })));
            },
            onSelect: function (tile) { open(tile); },
            onLong: function (tile) { menu(tile); },
        });

        function open(tile) {
            if (selecting) {
                var on = !isSelected(tile);
                tile.items.forEach(function (i) { if (on) selected[i.id] = true; else delete selected[i.id]; });
                grid.refresh();
                paintActions();
                return;
            }
            if (tile.isSeries) ui.push(V.librarySeries(tile.name));
            else ui.push(V.libraryDetail(tile.items[0]));
        }

        async function menu(tile) {
            if (selecting) return;
            var v = await ui.choose(tile.name, [
                { label: T(tile.isSeries ? 'Ver episodios' : 'Reproducir'), value: 'open' },
                { label: T('Eliminar del dispositivo'), value: 'remove' },
            ]);
            if (v === 'open') {
                if (tile.isSeries) ui.push(V.librarySeries(tile.name));
                else playLibrary(tile.items, tile.items[0]);
            } else if (v === 'remove') {
                var yes = await ui.confirm(T('¿Eliminar «{0}»?', tile.name),
                    tile.isSeries ? count(tile.items.length, 'Se borrará del dispositivo 1 episodio.', 'Se borrarán del dispositivo {0} episodios.')
                        : T('El archivo se borrará del dispositivo.'), T('Eliminar'));
                if (yes) tile.items.forEach(function (i) { D.remove(i); });
            }
        }

        function toggleSelect() {
            selecting = !selecting;
            selected = {};
            grid.refresh();
            paintActions();
            if (selecting && tiles.length > 0) grid.focusIndex(grid.index);
            else if (tiles.length > 0) ui.focus(exportBtn);
            else ui.focus(importBtn);
        }

        function selectedIds() {
            return D.ready().filter(function (i) { return selected[i.id]; }).map(function (i) { return i.id; });
        }

        function paintActions() {
            var n = selectedIds().length;
            ui.clear(actionsEl);
            if (selecting) {
                doneBtn.lastChild.textContent = n > 0 ? T('Exportar {0}', n) : T('Elige qué exportar');
                doneBtn.classList.toggle('disabled', n === 0);
                actionsEl.appendChild(doneBtn);
                actionsEl.appendChild(cancelBtn);
            } else {
                if (accountsBtn) actionsEl.appendChild(accountsBtn);
                if (tiles.length > 0) actionsEl.appendChild(exportBtn);
                actionsEl.appendChild(importBtn);
                if (settingsBtn) actionsEl.appendChild(settingsBtn);
            }
        }

        function paint() {
            var t = libraryTiles();
            tiles = t.movies.concat(t.series);
            var keep = {};
            t.ready.forEach(function (i) { if (selected[i.id]) keep[i.id] = true; });
            selected = keep;
            if (selecting && t.ready.length === 0) selecting = false;
            var parts = [];
            if (t.movies.length > 0) parts.push(count(t.movies.length, '1 película', '{0} películas'));
            var eps = t.series.reduce(function (s, x) { return s + x.items.length; }, 0);
            if (eps > 0) parts.push(count(eps, '1 episodio', '{0} episodios'));
            if (parts.length > 0) parts.push(sizeOf(t.ready));
            sub.textContent = parts.join('   ·   ');
            var hadFocus = gridEl.contains(document.activeElement);
            grid.setItems(tiles, Math.min(grid.index, Math.max(0, tiles.length - 1)));
            if (hadFocus && tiles.length === 0) ui.focus(importBtn);
            empty.style.display = tiles.length === 0 ? '' : 'none';
            paintActions();
        }

        async function exportSelected() {
            var ids = selectedIds();
            if (ids.length === 0) return;
            var result = await libraryTask(T('Exportando la biblioteca…'), 'export', function () {
                N.call('libExport', [JSON.stringify(ids), '']);
            });
            if (!result) return;
            selecting = false;
            selected = {};
            paint();
            await ui.alert(T('Biblioteca exportada'), T('Se ha guardado en {0}. Cópiala a otro dispositivo e impórtala desde su biblioteca.', result.path));
        }

        async function importLibrary() {
            var path = await V.pickFile(T('Importar biblioteca'), 'zip', T('Elige un archivo .zip exportado desde Umbra (en este dispositivo, en Windows o en otro Android).'));
            if (!path) return;
            var result = await libraryTask(T('Importando la biblioteca…'), 'import', function () { N.call('libImport', [path]); });
            if (!result) return;
            var text = result.count === 1 ? T('Se ha añadido 1 vídeo a la biblioteca.') : T('Se han añadido {0} vídeos a la biblioteca.', result.count);
            if (result.skipped > 0) text += ' ' + (result.skipped === 1 ? T('1 ya estaba.') : T('{0} ya estaban.', result.skipped));
            await ui.alert(T('Biblioteca importada'), text);
        }

        var view;
        var off = D.onChange(function () { if (!view.isConnected) { off(); return; } paint(); });
        view = h('div.view.library-view' + (standalone ? '.full' : ''),
            h('div.library-head', h('div', h('h1', { text: T('Biblioteca') }), sub), actionsEl),
            gridEl, empty);
        paint();

        var screen = {
            el: standalone ? h('div.page.library-page', view) : view,
            onClose: off,
            onShow: function (first) { if (!first) paint(); },
            focus: function () {
                if (tiles.length > 0) return grid.focusIndex(grid.index);
                return ui.focus(actionsEl.firstChild);
            },
            onBack: function () {
                if (selecting) { toggleSelect(); return; }
                if (ui.stack.length > 1) { ui.pop(screen); return; }
                ui.confirm(T('¿Salir de Umbra?'), '', T('Salir')).then(function (yes) { if (yes) ui.exitApp(); });
            },
        };
        if (!standalone) {
            // In the shell, Back is handled by the shell (goes to the side bar), except to leave selection.
            screen.onKey = function (key) {
                if (key === 'back' && selecting) { toggleSelect(); return true; }
                return false;
            };
            delete screen.onBack;
        }
        return screen;
    };

    /**
     * Runs an export or import and shows its progress. Resolves with the 'library' event of the end ({ path, count,
     * skipped }) or null after showing the error.
     */
    function libraryTask(title, op, run) {
        return new Promise(function (resolve) {
            var bar = h('div');
            var text = h('div.sheet-message', { text: '0 %' });
            var screen = {
                el: h('div.sheet-layer', h('div.sheet', h('div.sheet-title', { text: title }), text, h('div.progress', bar))),
                overlay: true,
                onBack: function () { ui.toast(T('Espera a que termine')); },
                focus: function () { return true; },
            };
            var off = N.on('library', function (e) {
                if (!e || e.op !== op) return;
                if (e.state === 'progress') {
                    var p = Math.round((e.progress || 0) * 100);
                    bar.style.width = p + '%';
                    text.textContent = p + ' %';
                    return;
                }
                off();
                ui.pop(screen);
                if (e.state === 'done') { resolve(e); return; }
                ui.alert(T(op === 'export' ? 'No se pudo exportar' : 'No se pudo importar'), e.error || '').then(function () { resolve(null); });
            });
            ui.push(screen);
            run();
        });
    }

    function libraryPage(posterUrl, name, backdropUrl, info) {
        var backdrop = h('div.backdrop');
        if (backdropUrl) {
            var img = new Image();
            img.onload = function () { ui.clear(backdrop).appendChild(img); backdrop.classList.add('loaded'); };
            img.src = backdropUrl;
        }
        var el = h('div.page.detail.scroll-y', { 'data-pad': '120' }, backdrop, h('div.detail-shade'),
            h('div.detail-body', h('div.detail-poster', ui.picture(posterUrl, 'poster-big', name)), info));
        return el;
    }

    function metaOf(info, extra) {
        var parts = [];
        if (info) {
            if (info.releaseDate && info.releaseDate.length >= 4) parts.push(info.releaseDate.slice(0, 4));
            if (info.duration) parts.push(info.duration);
            if (info.genre) parts.push(info.genre);
            if (info.rating > 0) parts.push('★ ' + (+info.rating).toFixed(1));
        }
        if (extra) parts.push(extra);
        return parts.join('   ·   ');
    }

    /** The page of a downloaded movie or episode, built only from what was saved with it. */
    V.libraryDetail = function (item) {
        var info = item.info || null;
        var resumeBtn = ui.button('', 'play', function () { playLibrary([item], item); }, 'primary');
        var playBtn = ui.button('', 'play', function () { playLibrary([item], item, true); });
        var removeBtn = ui.button(T('Eliminar'), 'trash', function () {
            ui.confirm(T('¿Eliminar «{0}»?', item.title), T('El archivo se borrará del dispositivo.'), T('Eliminar')).then(function (yes) {
                if (!yes) return;
                D.remove(item);
                ui.pop(screen);
            });
        });
        var facts = h('div.facts');
        function fact(label, value) {
            if (value && String(value).trim()) facts.appendChild(h('div.fact', h('span.fact-label', { text: T(label) }), h('span.fact-value', { text: value })));
        }
        if (info) {
            fact('Dirección', info.director);
            fact('Reparto', info.cast);
            fact('País', info.country);
            fact('Estreno', info.releaseDate);
        }

        function refresh() {
            S.useDataOf(item.accountId || LOCAL_ACCOUNT);
            var resume = S.resumeOf(item.key);
            resumeBtn.style.display = resume > 0 ? '' : 'none';
            resumeBtn.lastChild.textContent = T('Continuar desde {0}', util.clock(resume));
            playBtn.classList.toggle('primary', !(resume > 0));
            playBtn.lastChild.textContent = T(resume > 0 ? 'Desde el principio' : 'Reproducir');
        }

        var el = libraryPage(util.firstNonEmpty(info && info.poster, item.image), item.title, info && info.backdrop,
            h('div.detail-info',
                h('h1.detail-title', { text: item.title }),
                item.subtitle ? h('div.detail-sub', { text: item.subtitle }) : null,
                h('div.meta', { text: metaOf(info, size(item.total || item.received)) }),
                h('div.actions.nav-group', resumeBtn, playBtn, removeBtn),
                h('div.plot', { text: info ? util.firstNonEmpty(info.plot, info.seriesPlot) : '' }),
                info ? null : h('div.empty.small', { text: T('No se guardó la información de este vídeo.') }),
                facts));
        refresh();
        var screen = {
            el: el,
            onShow: refresh,
            focus: function () { return ui.focus(S.resumeOf(item.key) > 0 ? resumeBtn : playBtn); },
            onBack: function () { ui.pop(screen); },
        };
        return screen;
    };

    /** The downloaded episodes of one series. */
    V.librarySeries = function (series) {
        var episodesEl = h('div.episodes');
        var meta = h('div.meta'), plot = h('div.plot');
        var playBtn = ui.button(T('Reproducir'), 'play', function () { var ep = next(); if (ep) playLibrary(list(), ep); }, 'primary');

        function list() { return episodesOf(D.ready(), series); }

        function next() {
            var all = list();
            if (all.length === 0) return null;
            S.useDataOf(all[0].accountId || LOCAL_ACCOUNT);
            var resumed = all.filter(function (e) { return S.resumeOf(e.key) > 0; })[0];
            if (resumed) return resumed;
            var last = -1;
            all.forEach(function (e, i) { if (S.isWatched(e.key)) last = i; });
            return last >= 0 && last + 1 < all.length ? all[last + 1] : all[0];
        }

        function paint(focusIndex) {
            var all = list();
            if (all.length === 0) { ui.pop(screen); return; }
            var info = all.map(function (e) { return e.info; }).filter(Boolean)[0];
            meta.textContent = metaOf(info ? { releaseDate: info.releaseDate, genre: info.genre, rating: info.rating } : null,
                count(all.length, '1 episodio', '{0} episodios') + '   ·   ' + sizeOf(all));
            plot.textContent = info ? util.firstNonEmpty(info.seriesPlot, '') : '';
            var n = next();
            playBtn.lastChild.textContent = n ? T(S.resumeOf(n.key) > 0 ? 'Continuar: {0}' : 'Reproducir: {0}', n.title.slice(seriesOf(n).length + 3)) : T('Reproducir');
            ui.clear(episodesEl);
            all.forEach(function (ep) {
                var resume = S.resumeOf(ep.key), watched = S.isWatched(ep.key);
                var row = h('div.episode.f' + (watched ? '.watched' : ''), { tabIndex: -1, onclick: function () { playLibrary(all, ep); } },
                    h('span.episode-num', { text: ep.title.slice(seriesOf(ep).length + 3) || '·' }),
                    h('div.episode-text', h('div.episode-title', { text: ep.subtitle || ep.title }),
                        ep.info && ep.info.plot ? h('div.episode-plot', { text: ep.info.plot }) : null,
                        resume > 0 ? h('div.epg-progress', h('div', { style: 'width:5%' })) : null),
                    h('span.episode-side', watched ? ui.icon('check') : null, h('span', { text: size(ep.total || ep.received) })));
                ui.onLong(row, function () {
                    ui.choose(ep.title, [{ label: T('Reproducir desde el principio'), value: 'start' }, { label: T('Eliminar del dispositivo'), value: 'remove' }]).then(function (v) {
                        if (v === 'start') playLibrary(all, ep, true);
                        else if (v === 'remove') {
                            ui.confirm(T('¿Eliminar «{0}»?', ep.title), T('El archivo se borrará del dispositivo.'), T('Eliminar')).then(function (yes) {
                                if (yes) { D.remove(ep); paint(); }
                            });
                        }
                    });
                });
                episodesEl.appendChild(row);
            });
            if (focusIndex !== undefined && episodesEl.children[focusIndex]) ui.focus(episodesEl.children[focusIndex]);
        }

        var first = list()[0] || {};
        var poster = list().map(function (e) { return e.info && e.info.poster; }).filter(Boolean)[0] || first.image;
        var backdrop = list().map(function (e) { return e.info && e.info.backdrop; }).filter(Boolean)[0];
        var el = libraryPage(poster, series, backdrop, h('div.detail-info',
            h('h1.detail-title', { text: series }), meta, h('div.actions.nav-group', playBtn), plot));
        el.appendChild(h('div.detail-episodes', episodesEl));

        var screen = {
            el: el,
            onShow: function (isFirst) {
                if (isFirst) { paint(); return; }
                var n = next();
                paint(n ? Math.max(0, list().indexOf(n)) : 0);
            },
            focus: function () { return ui.focus(playBtn); },
            onBack: function () { ui.pop(screen); },
        };
        return screen;
    };

    // =====================================================================
    // File picker
    // =====================================================================

    /**
     * Storage permission. Fire OS 5–7: the usual dialog, asked before a picker opens. Fire OS 8 (Android 11+):
     * "All files access", needed only for files Umbra did not write (a .zip copied from Windows…), so the pickers
     * offer it with a row instead of asking every time.
     */
    var ALL_FILES = (N.info().sdk || 0) >= 30;
    U.storage = {
        limited: function () { return ALL_FILES && !!N.call('needsStoragePermission', [], false); },

        ask: function () {
            return new Promise(function (resolve) {
                var off = N.on('permission', function (e) {
                    off();
                    var ok = !!(e && e.storage);
                    if (!ok && e && e.manual) {
                        ui.alert(T('Acceso a todos los archivos'), T('Este dispositivo no tiene la pantalla para permitirlo. Con la depuración ADB activada, ejecuta en el ordenador:\n\nadb shell appops set --uid {0} MANAGE_EXTERNAL_STORAGE allow', 'io.github.nogui23.umbra'))
                            .then(function () { resolve(false); });
                        return;
                    }
                    resolve(ok);
                });
                N.call('askStoragePermission');
            });
        },

        ensure: function () {
            if (ALL_FILES) {
                // Android 11–12: at least photos and videos, with the usual dialog.
                if (!N.call('needsMediaPermission', [], false)) return Promise.resolve(true);
                return new Promise(function (resolve) {
                    var off = N.on('permission', function () { off(); resolve(true); });
                    N.call('askMediaPermission');
                });
            }
            if (!N.call('needsStoragePermission', [], false)) return Promise.resolve(true);
            return U.storage.ask();
        },

        /** Row for the top of a picker on Android 11+ without the permission; then() refreshes the list. */
        row: function (makeRow, then) {
            if (!U.storage.limited()) return null;
            return makeRow('lock', T('Permitir ver todos los archivos'), function () { U.storage.ask().then(then); });
        },
    };

    /**
     * Lets the user choose a file of the device or a USB drive. extensions: «zip» or «json,txt». Resolves with its
     * path, or null when cancelled.
     */
    V.pickFile = function (title, extensions, note) {
        return new Promise(function (resolve) {
            var pathEl = h('div.picker-path');
            var listEl = h('div.picker-list.scroll-y.nav-group');
            var screen;
            var stack = [];
            var done = function (v) { ui.pop(screen); resolve(v); };

            function row(icon, name, countText, onClick) {
                return h('div.picker-row.f', { tabIndex: -1, onclick: onClick }, ui.icon(icon), h('span.row-name', { text: name }),
                    countText ? h('span.row-count', { text: countText }) : null);
            }

            function showRoots() {
                stack = [];
                pathEl.textContent = T('Elige dónde buscar');
                ui.clear(listEl);
                var askRow = U.storage.row(function (icon, name, onClick) { return row(icon, name, '', onClick); }, showRoots);
                if (askRow) listEl.appendChild(askRow);
                var roots = N.json('fileRoots', [], []);
                roots.forEach(function (r) {
                    var label = T(r.label, r.n);
                    listEl.appendChild(row('folder', label, '', function () { open(r.path, label); }));
                });
                if (roots.length === 0) listEl.appendChild(h('div.empty.small', { text: T('No hay carpetas disponibles.') }));
                ui.focusFirst(listEl);
            }

            function open(path, label) {
                var r = N.json('listFiles', [path, extensions], null);
                if (!r || !r.ok) {
                    ui.toast(T('No se puede abrir esta carpeta'));
                    return;
                }
                stack.push(path);
                pathEl.textContent = label ? label + ' · ' + path : path;
                ui.clear(listEl);
                listEl.appendChild(row('back', T('Atrás'), '', back));
                var entries = r.entries || [];
                entries.forEach(function (e) {
                    if (e.dir) listEl.appendChild(row('folder', e.name, '', function () { open(e.path); }));
                    else listEl.appendChild(row('download', e.name, size(e.size), function () { done(e.path); }));
                });
                if (entries.length === 0) listEl.appendChild(h('div.empty.small', { text: T('No hay archivos válidos en esta carpeta.') }));
                ui.focus(listEl.children[Math.min(1, listEl.children.length - 1)]);
            }

            function back() {
                stack.pop();
                if (stack.length === 0) { showRoots(); return; }
                var path = stack.pop();
                open(path);
            }

            screen = {
                el: h('div.sheet-layer', h('div.sheet.picker',
                    h('div.sheet-title', { text: title }),
                    note ? h('div.sheet-message', { text: note }) : null,
                    pathEl, listEl,
                    h('div.sheet-actions', ui.button(T('Cancelar'), null, function () { done(null); })))),
                overlay: true,
                focus: function () { return ui.focusFirst(listEl); },
                onBack: function () { if (stack.length > 0) back(); else done(null); },
            };
            ui.push(screen);
            U.storage.ensure().then(showRoots);
        });
    };
})();
