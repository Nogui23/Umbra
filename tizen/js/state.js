/*
 * Session state shared by all screens: settings, saved accounts, profiles and the open account's content.
 * Port of src/Umbra.App/AppState.cs, src/Umbra.Core/Storage.cs and src/Umbra.Core/Profiles.cs.
 */
(function () {
    'use strict';

    var DEFAULT_UA = 'VLC/3.0.21 LibVLC/3.0.21';
    var SECRET_FIELDS = ['password', 'token'];

    var DEFAULTS = {
        language: 'es',
        streamFormat: 'ts',          // "ts" (MPEG-TS) or "m3u8" (HLS) for Xtream live channels
        autoPlayNextEpisode: true,
        autoPlayLastChannel: false,
        epgOffsetHours: 0,
        userAgent: DEFAULT_UA,
        cacheHours: 24,
        parentalPin: '0000',
        lastAccountId: null,
        lastProfileId: null,
        brightness: 100,             // player brightness, 40–100 %
        networkCachingMs: 1500,      // VLC network buffer
        downloadsParallel: 1,        // 1–3 at a time
        downloadsReconnect: false,   // reconnect when the server slows a download down
        downloadsNotify: true,       // notification when a download ends with Umbra in the background
        downloadsFolder: 0,          // 0: the device; 1…: USB drives / SD cards
        checkUpdates: true,          // once a day, ask GitHub for the latest version
        lastUpdateCheck: 0,
        offeredUpdate: '',  // the version already offered when the app opened (asked only once)
    };

    /** Colours offered for the profile circles, chosen to read well with white text on the dark interface. */
    var COLORS = ['#5E5CE6', '#BF5AF2', '#FF375F', '#FF9F0A', '#30D158', '#64D2FF', '#0A84FF', '#8E8E93'];

    function newId() {
        var s = '';
        for (var i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
        return s;
    }

    /**
     * What a profile did in a list. resumeAt says when each resume point was saved (to put the most recent first in
     * «Seguir viendo»); series holds the series being watched: { episode key, «T2 E5», when }.
     */
    function emptyData() {
        return { favorites: {}, resume: {}, resumeAt: {}, series: {}, watched: {}, recentChannels: [], lastChannelId: null };
    }

    /** Storage key of what a profile did in a list. */
    function dataKey(accountId, profileId) { return 'userdata.' + accountId + '@' + profileId; }

    /** Locked categories are shared by every profile of a list, so parental control cannot be skipped by switching. */
    function locksKey(accountId) { return 'locks.' + accountId; }

    var S = U.state = {
        DEFAULT_UA: DEFAULT_UA,
        PROFILE_COLORS: COLORS,
        settings: Object.assign({}, DEFAULTS),
        accounts: [],
        profiles: [],
        profile: null,
        account: null,
        source: null,
        library: null,
        data: emptyData(),
        locks: {},
        unlocked: {},

        load: function () {
            S.settings = Object.assign({}, DEFAULTS, U.store.get('settings', {}));
            S.accounts = U.store.get('accounts', []).filter(function (a) { return a && a.id; }).map(function (a) {
                SECRET_FIELDS.forEach(function (k) {
                    if (typeof a[k] === 'string' && a[k].indexOf('k1:') === 0) a[k] = U.native.call('unprotect', [a[k]], '');
                });
                return a;
            });
            S.accounts.sort(function (a, b) { return (b.lastUsed || 0) - (a.lastUsed || 0); });
            U.L.set(S.settings.language);
            loadProfiles();
        },

        saveSettings: function () {
            U.store.set('settings', S.settings);
            if (U.native) U.native.syncSettings();
        },

        /** In the Android app passwords and tokens are stored encrypted with a key of the Android Keystore (not on a Samsung TV). */
        saveAccounts: function () {
            U.store.set('accounts', S.accounts.map(function (a) {
                var copy = Object.assign({}, a);
                SECRET_FIELDS.forEach(function (k) {
                    if (copy[k] && U.native && U.native.available) copy[k] = U.native.call('protect', [String(copy[k])], copy[k]);
                });
                return copy;
            }));
        },

        newAccount: function (fields) {
            return Object.assign({
                id: newId(), name: '', type: 'xtream', server: '', username: '', password: '', m3uSource: '', epgUrl: '',
                token: '', userId: '', folder: '', lastUsed: 0,
            }, fields);
        },

        /** Downloads would leave no connection for a stream: the account's limit is not above the downloads at a time. */
        downloadsLeaveNoConnection: function () {
            var info = S.source && S.source.info;
            return !!(info && info.maxConnections > 0 && info.maxConnections <= (S.settings.downloadsParallel || 1));
        },

        /** Adds the account, or updates an existing one with the same login, and returns the stored instance. */
        upsertAccount: function (account) {
            var existing = S.accounts.filter(function (a) { return a.id === account.id; })[0] ||
                S.accounts.filter(function (a) { return sameLogin(a, account); })[0];
            if (!existing) {
                S.accounts.unshift(account);
                return account;
            }
            ['name', 'type', 'server', 'username', 'password', 'm3uSource', 'epgUrl', 'token', 'userId', 'folder'].forEach(function (k) { existing[k] = account[k]; });
            return existing;
        },

        removeAccount: function (account) {
            S.accounts = S.accounts.filter(function (a) { return a.id !== account.id; });
            S.saveAccounts();
            U.store.keys('userdata.' + account.id + '@').forEach(function (k) { U.store.remove(k); });
            U.store.remove('userdata.' + account.id);
            U.store.remove(locksKey(account.id));
            U.cache.remove('lib:' + account.id);
            if (S.settings.lastAccountId === account.id) {
                S.settings.lastAccountId = null;
                S.saveSettings();
            }
        },

        accountDetail: function (a) {
            switch (a.type) {
                case 'xtream': return a.username + ' · ' + U.util.hostOf(a.server);
                case 'jellyfin': return (a.username ? a.username + ' · ' : '') + U.util.hostOf(a.server);
                case 'plex': return U.util.hostOf(a.server) || 'plex.tv';
                case 'folder': return a.folder.replace(/^(smb:\/\/)[^@\/]*@/i, '$1');
                default: return U.util.hostOf(a.m3uSource);
            }
        },

        accountKind: function (a) {
            switch (a.type) {
                case 'xtream': return 'Xtream Codes';
                case 'jellyfin': return 'Jellyfin / Emby';
                case 'plex': return 'Plex';
                case 'folder': return U.L.t('Carpeta o NAS');
                default: return U.L.t('Lista M3U');
            }
        },

        setSession: function (account, source, library) {
            var same = S.account && S.account.id === account.id;
            S.account = account;
            S.source = source;
            S.library = library;
            if (!same) {
                loadData();
                S.unlocked = {};
            }
            account.lastUsed = Date.now();
            S.upsertAccount(account);
            S.saveAccounts();
            S.settings.lastAccountId = account.id;
            S.saveSettings();
        },

        endSession: function (forgetLastAccount) {
            S.account = null;
            S.source = null;
            S.library = null;
            S.data = emptyData();
            S.dataAccountId = null;
            S.locks = {};
            S.unlocked = {};
            if (forgetLastAccount) {
                S.settings.lastAccountId = null;
                S.saveSettings();
            }
        },

        saveData: function () {
            var id = S.account ? S.account.id : S.dataAccountId;
            if (id && S.profile) U.store.set(dataKey(id, S.profile.id), S.data);
        },

        /**
         * With no account open (the library reached from the sign-in screen), loads the progress of the account a
         * download belongs to, so it resumes where it was left and what is watched now is remembered.
         */
        useDataOf: function (accountId) {
            if (S.account || !accountId || !S.profile) return;
            if (S.dataAccountId === accountId && S.dataProfileId === S.profile.id) return;
            S.data = Object.assign(emptyData(), U.store.get(dataKey(accountId, S.profile.id), {}));
            S.dataAccountId = accountId;
            S.dataProfileId = S.profile.id;
        },

        key: function (kind, id) { return kind + ':' + id; },
        episodeKey: function (id) { return 'episode:' + id; },

        // ----- Profiles -----

        /** Makes another profile the one in use; what is open (a list) shows that person's data from now on. */
        switchProfile: function (profile) {
            if (S.profile && S.profile.id === profile.id) return;
            S.profile = profile;
            S.settings.lastProfileId = profile.id;
            S.saveSettings();
            if (S.account) loadData();
        },

        saveProfiles: function () { U.store.set('profiles', S.profiles); },

        addProfile: function (name, color, photo) {
            var used = S.profiles.map(function (p) { return p.color; });
            // Each new profile takes the next free colour, so circles are told apart.
            var free = COLORS.filter(function (c) { return used.indexOf(c) < 0; })[0] || COLORS[S.profiles.length % COLORS.length];
            var profile = { id: newId(), name: name, color: color || free, audio: '', subtitles: '', photo: photo || '' };
            S.profiles.push(profile);
            S.saveProfiles();
            return profile;
        },

        /** Deletes a profile and everything it did in every list. The last one cannot go. */
        newId: newId,

        removeProfile: function (profile) {
            if (S.profiles.length <= 1) return;
            if (profile.photo && U.native) U.native.call('deletePhoto', [profile.id]);
            S.profiles = S.profiles.filter(function (p) { return p.id !== profile.id; });
            S.saveProfiles();
            U.store.keys('userdata.').forEach(function (k) {
                if (k.slice(-(profile.id.length + 1)) === '@' + profile.id) U.store.remove(k);
            });
            if (S.profile && S.profile.id === profile.id) S.switchProfile(S.profiles[0]);
        },

        // ----- Favourites -----

        isFav: function (kind, id) { return S.data.favorites[kind + ':' + id] === 1; },

        /** Returns the new state. */
        toggleFav: function (kind, id) {
            var k = kind + ':' + id;
            if (S.data.favorites[k]) delete S.data.favorites[k];
            else S.data.favorites[k] = 1;
            S.saveData();
            return S.data.favorites[k] === 1;
        },

        // ----- Progress -----

        resumeOf: function (key) { return S.data.resume[key] || 0; },
        resumeTimeOf: function (key) { return S.data.resumeAt[key] || 0; },
        isWatched: function (key) { return S.data.watched[key] === 1; },

        saveResume: function (key, ms) {
            S.data.resume[key] = Math.round(ms);
            S.data.resumeAt[key] = Date.now();
            S.saveData();
        },

        markWatched: function (key) {
            delete S.data.resume[key];
            delete S.data.resumeAt[key];
            S.data.watched[key] = 1;
            S.saveData();
        },

        /** Forgets where a movie was left (it leaves «Seguir viendo»). */
        forgetResume: function (key) {
            delete S.data.resume[key];
            delete S.data.resumeAt[key];
            S.saveData();
        },

        /** The episode a series continues with in «Seguir viendo». */
        setSeriesProgress: function (seriesKey, episodeKey, label) {
            S.data.series[seriesKey] = { episode: episodeKey, label: label || '', at: Date.now() };
            S.saveData();
        },

        /** Takes a series off «Seguir viendo» (finished, or removed by hand). Its episodes keep their progress. */
        forgetSeries: function (seriesKey) {
            if (!S.data.series[seriesKey]) return;
            delete S.data.series[seriesKey];
            S.saveData();
        },

        /** Movies with a resume point plus series being watched: what the «Seguir viendo» shelf holds. */
        continueCount: function () {
            return Object.keys(S.data.resume).filter(function (k) { return k.indexOf('movie:') === 0; }).length +
                Object.keys(S.data.series).length;
        },

        /** Empties «Seguir viendo»: forgets where every movie was left and every series in progress. */
        clearContinueWatching: function () {
            Object.keys(S.data.resume).forEach(function (k) {
                if (k.indexOf('movie:') !== 0) return;
                delete S.data.resume[k];
                delete S.data.resumeAt[k];
            });
            S.data.series = {};
            S.saveData();
        },

        addRecentChannel: function (channel) {
            var list = S.data.recentChannels.filter(function (id) { return id !== channel.id; });
            list.unshift(channel.id);
            S.data.recentChannels = list.slice(0, 40);
            S.data.lastChannelId = channel.id;
            S.saveData();
        },

        channelById: function (id) { return S.library ? S.library._channelById[id] || null : null; },

        // ----- Parental control -----

        catKey: function (c) { return (c.kind + ':' + c.id).toLowerCase(); },
        isLocked: function (c) { return !!c && S.locks[S.catKey(c)] === 1; },

        /** True when the category is locked and has not been unlocked with the PIN in this session. */
        isHiddenCat: function (c) { return S.isLocked(c) && !S.unlocked[S.catKey(c)]; },

        isHidden: function (kind, categoryId) {
            if (!S.library) return false;
            var c = S.library._cats[kind][categoryId];
            return !!c && S.isHiddenCat(c);
        },

        unlock: function (c) { S.unlocked[S.catKey(c)] = true; },

        setLocked: function (c, locked) {
            var k = S.catKey(c);
            if (locked) {
                S.locks[k] = 1;
                delete S.unlocked[k];
            } else {
                delete S.locks[k];
            }
            if (S.account) U.store.set(locksKey(S.account.id), S.locks);
        },
    };

    /** Reads what the profile in use did in the open list, and the list's locked categories. */
    function loadData() {
        S.dataAccountId = null;
        S.data = Object.assign(emptyData(), U.store.get(dataKey(S.account.id, S.profile.id), {}));
        S.locks = U.store.get(locksKey(S.account.id), {}) || {};
    }

    /**
     * Loads the profiles. The first time there are none: one is made and takes over everything saved before
     * profiles existed (favourites, progress and locked categories of every list), so nothing is lost.
     */
    function loadProfiles() {
        S.profiles = (U.store.get('profiles', []) || []).filter(function (p) { return p && p.id; });
        if (S.profiles.length === 0) {
            var first = { id: newId(), name: U.L.t('Principal'), color: COLORS[0], audio: '', subtitles: '' };
            S.profiles.push(first);
            U.store.keys('userdata.').forEach(function (k) {
                if (k.indexOf('@') >= 0) return;
                var accountId = k.slice('userdata.'.length);
                var old = U.store.get(k, null);
                if (old) {
                    if (old.locked) U.store.set(locksKey(accountId), old.locked);
                    delete old.locked;
                    U.store.set(dataKey(accountId, first.id), old);
                }
                U.store.remove(k);
            });
            S.saveProfiles();
        }
        S.profile = S.profiles.filter(function (p) { return p.id === S.settings.lastProfileId; })[0] || S.profiles[0];
    }

    function sameLogin(a, b) {
        if (a.type !== b.type) return false;
        var low = function (v) { return String(v || '').toLowerCase(); };
        switch (a.type) {
            case 'xtream': case 'jellyfin': return low(a.server) === low(b.server) && a.username === b.username;
            case 'plex': return low(a.server) === low(b.server);
            case 'folder': return low(a.folder) === low(b.folder);
            default: return low(a.m3uSource) === low(b.m3uSource);
        }
    }
})();
