/*
 * Application flow: start, sign in, load the catalogue, open the shell.
 */
(function () {
    'use strict';

    var ui = U.ui, S = U.state, V = U.views;
    var T = function () { return U.L.t.apply(null, arguments); };

    // The version of the installed app (config.xml, which build.ps1 takes from Directory.Build.props); the page alone says «dev».
    U.VERSION = U.native.info().version || 'dev';

    var app = U.app = {};

    function inactiveMessage(status) {
        switch (String(status).toLowerCase()) {
            case 'expired': return T('Tu cuenta ha caducado. Contacta con tu proveedor.');
            case 'banned': return T('Tu cuenta está bloqueada por el proveedor.');
            case 'disabled': return T('Tu cuenta está desactivada.');
            default: return T('La cuenta no está activa (estado: {0}).', status);
        }
    }

    /** Downloads (or reads from the TV) the catalogue and opens the shell. Throws with a message for the user. */
    async function enter(account, source, force, loading) {
        var lib = await source.loadLibrary(force, function (text) { loading.setText(text); });
        if (lib.channels.length + lib.movies.length + lib.series.length === 0) {
            throw new U.SourceError(T('La cuenta no tiene contenido disponible.'));
        }
        S.setSession(account, source, lib);
        ui.reset();
        ui.push(V.shell());
        if (lib.warnings.length > 0) ui.toast(lib.warnings[0]);
        if (S.settings.autoPlayLastChannel && S.data.lastChannelId) {
            var channel = S.channelById(S.data.lastChannelId);
            if (channel && !S.isHidden('live', channel.cat)) U.player.openChannels(lib.channels, channel);
        }
    }

    /**
     * Signs in with the account typed or picked on the sign-in screen, which stays underneath.
     * Resolves with an error message, or null when the account was opened.
     */
    app.connect = async function (account, force) {
        var loading = V.loading();
        loading.setText(T('Conectando…'));
        ui.push(loading);
        try {
            var source = U.createSource(account, S.settings);
            if (source.isXtream) {
                var info = null;
                try {
                    info = await source.refreshInfo();
                } catch (err) {
                    if (!account.m3uSource) throw err;
                    // An Xtream-looking playlist link whose API does not answer: read it as a plain M3U instead.
                    U.log('La API Xtream no respondió; se usará la lista M3U', err);
                    account.type = 'm3u';
                    source = U.createSource(account, S.settings);
                }
                if (info && !info.isActive) throw new U.SourceError(inactiveMessage(info.status));
            }
            // Checked before the account is saved, so a wrong password or folder is not kept.
            if (typeof source.verify === 'function') await source.verify();
            account = S.upsertAccount(account);
            S.saveAccounts();
            source.account = account;
            await enter(account, source, force, loading);
            return null;
        } catch (err) {
            U.log('No se pudo conectar', err);
            ui.pop(loading);
            return U.friendly(err) || T('Algo no ha ido bien');
        }
    };

    /** Opens a saved account (start of the app, «Actualizar contenido»). Falls back to the sign-in screen. */
    app.openAccount = async function (account, force) {
        U.player.shutdown();
        ui.reset();
        var loading = V.loading();
        ui.push(loading);
        try {
            await enter(account, U.createSource(account, S.settings), force, loading);
        } catch (err) {
            U.log('No se pudo abrir la cuenta', err);
            ui.reset();
            ui.push(V.login(U.friendly(err)));
        }
    };

    app.switchAccount = function () {
        U.player.shutdown();
        S.endSession(true);
        ui.reset();
        ui.push(V.login());
    };

    /** The interface is rebuilt in the new language and comes back to Settings. */
    app.languageChanged = function () {
        U.L.set(S.settings.language);
        ui.reset();
        var shell = V.shell();
        ui.push(shell);
        shell.shell.select('settings', true);
    };

    /** The profile in use changed: the open list is shown again with that person's favourites and progress. */
    app.profileChanged = function () {
        U.player.shutdown();
        ui.reset();
        if (S.account) ui.push(V.shell());
        else ui.push(V.login());
    };

    function openStart() {
        var last = S.accounts.filter(function (a) { return a.id === S.settings.lastAccountId; })[0];
        if (last) app.openAccount(last, false);
        else {
            ui.reset();
            // With no account but things downloaded (or imported), the library comes first: it needs no connection.
            if (S.accounts.length === 0 && U.downloads && U.downloads.ready().length > 0) ui.push(V.library());
            else ui.push(V.login());
        }
    }

    /** First screen: «¿Quién está viendo?» when there are several profiles, then the last list (or sign-in). */
    app.start = function () {
        S.load();
        ui.init();
        U.native.syncSettings();
        // From now on the app sends the remote's keys and the lifecycle events to the page.
        U.native.call('ready');
        if (S.profiles.length > 1) ui.push(V.profiles({ onPicked: openStart }));
        else openStart();
        if (U.updates) setTimeout(U.updates.daily, 15000);
    };

    window.addEventListener('error', function (e) { U.log('Error no controlado: ' + (e && e.message)); });
    window.addEventListener('unhandledrejection', function (e) { U.log('Promesa rechazada', e && e.reason); });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', app.start);
    else app.start();
})();
