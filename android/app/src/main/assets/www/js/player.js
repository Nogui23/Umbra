/*
 * Video player. In the Android app it uses VLC (hardware decoding, every format the Windows version plays), drawn
 * under the page; in a desktop browser it falls back to the <video> element so the interface can be tried out.
 * Port of src/Umbra.App/Player/PlayerView.xaml.cs.
 *
 * item: { title, url, subtitle?, isLive?, isEpisode?, resumeKey?, startMs?, channel? }
 */
(function () {
    'use strict';

    var ui = U.ui, h = ui.h, util = U.util;
    var T = function () { return U.L.t.apply(null, arguments); };
    var S = U.state;

    /** Same picture formats as Windows; «Automático» (the video keeps its own shape) is the default. */
    var ASPECTS = [
        { label: 'Automático', css: 'contain' },
        { label: '16:9', css: 'fill' },
        { label: '4:3', css: 'fill' },
        { label: '21:9', css: 'contain' },
        { label: 'Ajustar a la pantalla', css: 'fill' },
    ];
    var DEFAULT_ASPECT = 0;
    var SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

    // =====================================================================
    // Engines
    // =====================================================================

    function hasNative() {
        return !!(U.native && U.native.available);
    }

    function isLocal(url) {
        return /^\//.test(String(url || '')) || /^file:/i.test(String(url || ''));
    }

    /**
     * VLC of the Android app, drawn under the page (the page is transparent where the video is). Events come back
     * as U.native.emit('player', { event, gen, a }); those of a video that was replaced carry an old gen.
     */
    var nativeEngine = {
        gen: 0,
        cb: null,
        playing: false,
        subsOff: false,

        init: function () {
            var self = this;
            if (this.ready || !hasNative()) return;
            this.ready = true;
            U.native.on('player', function (e) {
                if (!e || e.gen !== self.gen || !self.cb) return;
                var cb = self.cb;
                switch (e.event) {
                    case 'buffering': cb.buffering(+e.a || 0); break;
                    case 'playing': self.playing = true; cb.playing(); break;
                    case 'paused': self.playing = false; break;
                    case 'time': cb.time(+e.a || 0); break;
                    case 'ended': self.playing = false; cb.ended(); break;
                    case 'error': self.playing = false; cb.error(String(e.a || 'ERROR')); break;
                    case 'seeked': if (self.onSeeked) { var done = self.onSeeked; self.onSeeked = null; done(); } break;
                }
            });
        },

        load: function (url, startMs, cb) {
            this.init();
            this.gen++;
            this.cb = cb;
            this.playing = false;
            this.subsOff = false;
            var st = S.settings;
            U.native.call('pLoad', [url, startMs > 5000 ? startMs : 0, st.userAgent || S.DEFAULT_UA, st.networkCachingMs || 1500, this.gen]);
        },

        setAspect: function (i) { U.native.call('pAspect', [i]); },
        isPlaying: function () { return !!U.native.call('pIsPlaying', [], false); },
        play: function () { U.native.call('pPlay'); return true; },
        pause: function () { U.native.call('pPause'); return true; },

        stop: function () {
            this.gen++;
            this.cb = null;
            this.playing = false;
            U.native.call('pStop');
        },

        seek: function (ms, done) {
            this.onSeeked = done;
            U.native.call('pSeek', [Math.floor(ms)]);
            var self = this;
            setTimeout(function () { if (self.onSeeked === done) { self.onSeeked = null; done(); } }, 3000);
        },

        time: function () { return +U.native.call('pTime', [], 0) || 0; },
        duration: function () { return +U.native.call('pLength', [], 0) || 0; },

        /** type: 'AUDIO' | 'TEXT' → [{ index, label, current, lang }] */
        tracks: function (type) {
            var list = U.native.json('pTracks', [type], []) || [];
            var self = this;
            return list.map(function (t, i) {
                var name = String(t.label || '');
                // VLC names tracks like «Pista 1 - [Español]»: the part in brackets is the language.
                var bracket = /\[([^\]]+)\]\s*$/.exec(name);
                var lang = t.lang || (bracket ? bracket[1] : '');
                var parts = [];
                var clean = name.replace(/^(Track|Pista)\s+\d+\s*-?\s*/i, '').trim();
                parts.push(clean || (lang ? String(lang).toUpperCase() : T('Pista {0}', i + 1)));
                if (type === 'AUDIO') {
                    if (t.codec && clean.toLowerCase().indexOf(String(t.codec).toLowerCase()) < 0) parts.push(String(t.codec).toUpperCase());
                    if (t.channels > 0) parts.push(t.channels + ' ch');
                }
                return { index: t.index, name: name, label: parts.join(' · '), current: !!t.current && !(type === 'TEXT' && self.subsOff), lang: U.trackLang(lang) };
            });
        },

        selectTrack: function (type, index) {
            if (type === 'TEXT') this.subsOff = index < 0;
            U.native.call('pSelect', [type, index]);
            return true;
        },

        silentSubtitles: function (off) {
            if (off) this.selectTrack('TEXT', -1);
            else this.subsOff = false;
        },

        setRate: function (r) { U.native.call('pRate', [r]); },
        setVolume: function (v) { U.native.call('pVolume', [Math.round(v)]); },
        // The app stops the video when it goes to the background; it is opened again on return.
        suspend: function () { return false; },
        restore: function () { return false; },
    };

    function htmlEngine(video) {
        var cb = null, gen = 0;
        var on = function (name, fn) {
            video.addEventListener(name, function () { if (cb) fn(); });
        };
        on('playing', function () { cb.playing(); });
        on('waiting', function () { cb.buffering(0); });
        on('timeupdate', function () { cb.time(video.currentTime * 1000); });
        on('ended', function () { cb.ended(); });
        on('error', function () { cb.error(video.error ? 'MEDIA_ERR_' + video.error.code : 'error'); });
        return {
            load: function (url, startMs, callbacks) {
                var mine = ++gen;
                cb = callbacks;
                video.src = url;
                if (startMs > 5000) {
                    var once = function () {
                        video.removeEventListener('loadedmetadata', once);
                        if (mine === gen) video.currentTime = startMs / 1000;
                    };
                    video.addEventListener('loadedmetadata', once);
                }
                var p = video.play();
                if (p && p.catch) p.catch(function () { /* reported through the error event */ });
            },
            setAspect: function (i) { video.style.objectFit = ASPECTS[i].css; },
            isPlaying: function () { return !video.paused && !video.ended; },
            play: function () { var p = video.play(); if (p && p.catch) p.catch(function () { }); return true; },
            pause: function () { video.pause(); return true; },
            stop: function () {
                gen++;
                cb = null;
                video.pause();
                video.removeAttribute('src');
                try { video.load(); } catch (e) { /* nothing loaded */ }
            },
            seek: function (ms, done) { video.currentTime = ms / 1000; done(); },
            time: function () { return video.currentTime * 1000; },
            duration: function () { return isFinite(video.duration) ? video.duration * 1000 : 0; },
            tracks: function () { return []; },
            selectTrack: function () { return false; },
            silentSubtitles: function () { },
            setRate: function (r) { video.playbackRate = r; },
            setVolume: function (v) { video.volume = Math.max(0, Math.min(1, v / 100)); },
            suspend: function () { video.pause(); return true; },
            restore: function () { return true; },
        };
    }

    /** on: the screen may dim / go to sleep (nothing playing). */
    function setScreenSaver(on) {
        if (hasNative()) U.native.call('keepScreenOn', [!on]);
    }

    // =====================================================================
    // Player screen
    // =====================================================================

    var P = null;   // the open player, or null
    var preferred = {};   // the way of opening that worked last: { live, vod } -> plan key

    function Player() {
        var self = this;
        this.items = [];
        this.index = 0;
        this.retries = 0;
        this.ended = false;
        this.failed = false;
        this.paused = false;
        this.length = 0;
        this.lastTime = 0;
        this.lastSave = 0;
        this.seekTarget = null;
        this.seekLanding = null;
        this.seekStreak = 0;
        this.osd = false;
        this.interactive = false;
        this.channelsOpen = false;
        this.subsOff = false;
        this.aspect = DEFAULT_ASPECT;
        this.rate = 1;          // playback speed, kept for the next videos while the player stays open
        this.now = null;
        this.digits = '';
        this.timers = {};
        this.epgToken = null;

        this.video = h('video.p-video', { playsInline: true });
        this.html = htmlEngine(this.video);
        this.engine = hasNative() ? nativeEngine : this.html;
        if (hasNative()) this.video.style.display = 'none';
        this.plan = [];
        this.attempt = 0;
        this.started = false;
        this.errors = [];

        this.titleEl = h('div.p-title');
        this.subtitleEl = h('div.p-sub');
        this.clockEl = h('div.p-clock');
        this.timeEl = h('span.p-time', { text: '0:00' });
        this.lengthEl = h('span.p-time', { text: '0:00' });
        this.seekFill = h('div.bar-fill');
        this.seekBar = h('div.bar', this.seekFill);
        this.seekEl = h('div.p-seek.f', { tabIndex: -1 }, this.timeEl, this.seekBar, this.lengthEl);
        this.dragging = false;
        this.nowStart = h('span.p-time');
        this.nowEnd = h('span.p-time');
        this.nowFill = h('div.bar-fill');
        this.liveEl = h('div.p-live', h('span.p-badge', { text: T('EN DIRECTO') }), this.nowStart, h('div.bar', this.nowFill), this.nowEnd);

        var btn = function (icon, label, fn) {
            return h('div.p-btn.f', { tabIndex: -1, title: label, onclick: fn }, ui.icon(icon), h('span', { text: label }));
        };
        this.channelsBtn = btn('list', T('Canales'), function () { self.setChannels(true); });
        this.prevBtn = btn('prev', T('Anterior'), function () { self.step(-1); });
        this.rewindBtn = btn('rewind', '−10 s', function () { self.seekBy(-10000); });
        this.playIcon = h('span.p-playicon', ui.icon('pause'));
        this.playBtn = h('div.p-btn.f.p-play', { tabIndex: -1, onclick: function () { self.togglePause(); } }, this.playIcon);
        this.forwardBtn = btn('forward', '+30 s', function () { self.seekBy(30000); });
        this.nextBtn = btn('next', T('Siguiente'), function () { self.step(1); });
        // Names for css/phone.css, which puts these big in the middle of the screen.
        this.prevBtn.classList.add('p-prev');
        this.rewindBtn.classList.add('p-rewind');
        this.forwardBtn.classList.add('p-forward');
        this.nextBtn.classList.add('p-next');
        this.audioBtn = btn('audio', T('Audio'), function () { self.chooseTrack('AUDIO'); });
        this.subsBtn = btn('subs', T('Subtítulos'), function () { self.chooseTrack('TEXT'); });
        this.aspectBtn = btn('aspect', T('Imagen'), function () { self.cycleAspect(); });
        this.speedLabel = h('span', { text: '1×' });
        this.speedBtn = h('div.p-btn.f', { tabIndex: -1, title: T('Velocidad'), onclick: function () { self.chooseSpeed(); } }, ui.icon('speed'), this.speedLabel);
        this.brightLabel = h('span', { text: T('Brillo') });
        this.brightBtn = h('div.p-btn.f', { tabIndex: -1, title: T('Brillo'), onclick: function () { self.chooseBrightness(); } }, ui.icon('sun'), this.brightLabel);
        this.dimEl = h('div.p-dim');
        this.sleepLabel = h('span', { text: T('Temporizador') });
        this.sleepBtn = h('div.p-btn.f', { tabIndex: -1, onclick: function () { self.chooseSleep(); } }, ui.icon('moon'), this.sleepLabel);
        this.sleepAt = 0;          // when the sleep timer stops playback (ms), 0 when off
        this.sleepAtEnd = false;   // stop when the current video ends
        this.tracksApplied = false;

        this.statusText = h('div.p-status-text');
        this.spinner = h('div.spinner');
        this.retryBtn = ui.button(T('Reintentar'), 'refresh', function () { self.retries = 0; self.playCurrent(); }, 'primary');
        this.statusDetail = h('div.p-status-detail');
        this.statusEl = h('div.p-status', this.spinner, this.statusText, this.statusDetail, this.retryBtn);
        this.captionEl = h('div.p-caption');
        this.numberEl = h('div.p-number');
        this.badgeEl = h('div.p-paused', ui.icon('play'));   // paused: what a tap does now (resume)

        this.channelListEl = h('div.p-channel-list');
        this.channelPanel = h('div.p-channels', h('div.p-channels-title', { text: T('Canales') }), this.channelListEl);
        this.channelList = new ui.VList(this.channelListEl, {
            rowHeight: 88,
            render: function (item) {
                var c = item.channel;
                return h('div.row.channel-row',
                    h('span.row-num', { text: c.num > 0 ? String(c.num) : '' }),
                    ui.picture(c.logo, 'logo', c.name),
                    h('span.row-name', { text: c.name }));
            },
            onSelect: function (item, i) {
                self.setChannels(false);
                if (i !== self.index) { self.index = i; self.retries = 0; self.playCurrent(); }
            },
        });

        this.osdEl = h('div.p-osd',
            h('div.p-top', h('div.p-titles', this.titleEl, this.subtitleEl), this.clockEl),
            h('div.p-bottom', this.seekEl, this.liveEl,
                h('div.p-buttons', this.channelsBtn, this.prevBtn, this.rewindBtn, this.playBtn, this.forwardBtn, this.nextBtn,
                    h('div.p-gap'), this.audioBtn, this.subsBtn, this.aspectBtn, this.speedBtn, this.brightBtn, this.sleepBtn)));

        this.el = h('div.player', this.video, this.dimEl, this.captionEl, this.badgeEl, this.statusEl, this.osdEl, this.channelPanel, this.numberEl);
        this.el.addEventListener('mousemove', function () { self.showOsd(); });

        // A tap (or click) anywhere that is not a control pauses or resumes; with the channel list open it closes it.
        this.el.addEventListener('click', function (e) {
            var t = e.target;
            while (t && t !== self.el) {
                if (t === self.channelPanel || t === self.seekEl || t.classList.contains('p-btn') || t.classList.contains('btn')) return;
                t = t.parentNode;
            }
            if (!t) return;   // the drawing of the pause button, already changed by its own click
            if (self.channelsOpen) { self.setChannels(false); return; }
            self.togglePause();
        });
        this.bindSeekDrag();

        this.screen = {
            el: this.el,
            video: true,
            onKey: function (key, e) { return self.onKey(key, e); },
            onBack: function () { self.close(); },
            focus: function () { return true; },
        };

        this.onVisibility = function () { self.visibilityChanged(); };
        if (hasNative()) {
            this.offVisibility = U.native.on('visibility', function (v) { self.visibilityChanged(!!(v && v.hidden)); });
        } else {
            document.addEventListener('visibilitychange', this.onVisibility);
        }
        this.applyBrightness();
    }

    Player.prototype.current = function () { return this.items[this.index]; };

    Player.prototype.timer = function (name, ms, fn) {
        clearTimeout(this.timers[name]);
        if (fn) this.timers[name] = setTimeout(fn, ms);
    };

    Player.prototype.load = function (items, index) {
        this.saveProgress();
        this.items = items;
        this.index = Math.max(0, Math.min(items.length - 1, index));
        this.retries = 0;
        var allChannels = items.every(function (i) { return !!i.channel; });
        this.hasChannels = allChannels && items.length > 1;
        this.channelList.setItems(this.hasChannels ? items : [], this.index);
        this.channelsBtn.style.display = this.hasChannels ? '' : 'none';
        if (!this.hasChannels) this.setChannels(false);
        this.playCurrent();
    };

    Player.prototype.playCurrent = function () {
        var self = this;
        if (this.items.length === 0 || this.closed) return;
        this.timer('retry');
        this.report('stop');
        var item = this.current();
        this.ended = false;
        this.failed = false;
        this.paused = false;
        this.length = 0;
        this.lastTime = 0;
        this.lastSave = 0;
        this.seekTarget = null;
        this.seekLanding = null;
        this.tracksApplied = false;
        this.titleEl.textContent = item.title;
        this.setSubtitle(item.subtitle || '');
        this.seekEl.style.display = item.isLive ? 'none' : '';
        this.liveEl.style.display = item.isLive ? '' : 'none';
        this.rewindBtn.style.display = this.forwardBtn.style.display = this.speedBtn.style.display = item.isLive ? 'none' : '';
        if (item.isLive && this.sleepAtEnd) { this.sleepAtEnd = false; this.paintSleep(); }   // a live channel has no end
        this.prevBtn.style.display = this.nextBtn.style.display = this.items.length > 1 ? '' : 'none';
        this.seekFill.style.width = '0%';
        this.timeEl.textContent = this.lengthEl.textContent = '0:00';
        this.captionEl.textContent = '';
        this.now = null;
        this.updateLiveRow();
        this.setPaused(false);
        this.showStatus(T('Cargando…'), true);

        // A downloaded file plays from the device; a stream needs a connection, which the downloads may be using.
        if (!isLocal(item.url) && U.downloads && U.downloads.runningCount() > 0 && S.downloadsLeaveNoConnection()) {
            U.downloads.suspend(true);
            ui.toast(T('Descargas en pausa mientras ves el vídeo'));
        } else if (isLocal(item.url) && U.downloads) {
            U.downloads.suspend(false);
        }

        var start = item.startMs > 5000 && this.retries === 0 ? item.startMs : 0;
        if (start > 0) ui.toast(T('Continuando desde {0}', util.clock(start)));
        this.startMs = start;
        this.plan = this.buildPlan(item);
        this.errors = [];
        this.loadAttempt(0);
        U.log('Reproduciendo: ' + item.title);
        setScreenSaver(false);

        if (item.channel) {
            S.addRecentChannel(item.channel);
            this.channelList.index = this.index;
            this.loadNowPlaying(item.channel);
        }
        if (item.isLive) this.liveTick();
        else this.timer('live');
        this.showOsd();
    };

    /**
     * Ways of opening an item, best first: the TV player with the normal address, then with the other addresses the
     * server offers (its own stream address, the other live format), and finally the browser's own player, which
     * uses a different network stack. The way that worked last time goes first.
     */
    Player.prototype.buildPlan = function (item) {
        var self = this, plan = [], seen = {};
        var add = function (engine, url) {
            var key = (engine === nativeEngine ? 'vlc ' : 'html ') + url;
            if (!url || seen[key]) return;
            seen[key] = true;
            plan.push({ engine: engine, url: url, key: key.replace(item.url, '*').replace(/\/\d+\./, '/#.') });
        };
        var alts = [];
        try { if (S.source && S.source.alternates) alts = S.source.alternates(item.url, !!item.isLive) || []; } catch (e) { alts = []; }
        if (hasNative()) {
            add(nativeEngine, item.url);
            alts.forEach(function (u) { add(nativeEngine, u); });
            // The WebView's own player (another network stack) for HLS addresses, as a last resort.
            if (/\.m3u8(\?|$)/i.test(item.url)) add(this.html, item.url);
            alts.forEach(function (u) { if (/\.m3u8(\?|$)/i.test(u)) add(self.html, u); });
        } else {
            add(this.html, item.url);
        }
        var liked = preferred[item.isLive ? 'live' : 'vod'];
        if (liked) plan.sort(function (a, b) { return (a.key === liked ? 0 : 1) - (b.key === liked ? 0 : 1); });
        return plan;
    };

    Player.prototype.loadAttempt = function (i) {
        var self = this;
        var item = this.current();
        var step = this.plan[i];
        this.attempt = i;
        this.started = false;
        if (this.engine !== step.engine) {
            this.engine.stop();
            this.engine = step.engine;
        }
        this.video.style.display = this.engine === this.html ? '' : 'none';
        this.engine.setAspect(this.aspect);
        // A server that accepts the connection and then sends nothing would leave "Cargando…" on screen for ever.
        this.timer('open', item.isLive ? 20000 : 30000, function () {
            if (!self.started) { self.engine.stop(); self.onError('TIMEOUT'); }
        });
        this.engine.load(step.url, this.startMs, {
            playing: function () { self.onPlaying(); },
            buffering: function (p) { self.onBuffering(p); },
            time: function (t) { self.onTime(t); },
            ended: function () { self.onEnded(); },
            error: function (msg) { self.onError(msg); },
            subtitle: function (text, ms) { self.onCaption(text, ms); },
        });
    };

    /** The audio and subtitles the profile chose last time, when this video has them in that language. */
    Player.prototype.applyTrackPrefs = function () {
        var self = this, prof = S.profile;
        if (this.tracksApplied || !prof) return;
        this.tracksApplied = true;
        // The TV knows the tracks once the video is ready; ask a moment later.
        setTimeout(function () {
            if (self.closed) return;
            var audios = self.engine.tracks('AUDIO');
            var a = prof.audio ? audios.filter(function (t) { return t.lang === prof.audio; })[0] : null;
            if (a && !a.current) self.engine.selectTrack('AUDIO', a.index);
            var audioLang = (a || audios.filter(function (t) { return t.current; })[0] || {}).lang || '';
            var subs = self.engine.tracks('TEXT');
            // The whole track of the chosen language, not the one with only the lines in another language.
            var s = prof.subtitles && prof.subtitles !== 'off'
                ? subs.filter(function (t) { return t.lang === prof.subtitles && !U.isForcedTrack(t); })[0]
                  || subs.filter(function (t) { return t.lang === prof.subtitles; })[0]
                : null;
            // Subtitles off, never chosen, or not in this video: the lines in another language are still shown
            // when the video has a forced track for its audio.
            if (!s) s = U.pickForcedTrack(subs, audioLang);
            if (s) {
                self.subsOff = false;
                self.engine.silentSubtitles(false);
                if (!s.current) self.engine.selectTrack('TEXT', s.index);
            } else if (prof.subtitles === 'off') {
                self.subsOff = true;
                self.engine.silentSubtitles(true);
                self.captionEl.textContent = '';
            }
        }, 600);
    };

    Player.prototype.markStarted = function () {
        if (this.started) return;
        this.started = true;
        this.timer('open');
        var step = this.plan[this.attempt];
        if (step) preferred[this.current().isLive ? 'live' : 'vod'] = step.key;
    };

    Player.prototype.liveTick = function () {
        var self = this;
        this.timer('live', 20000, function () {
            self.updateLiveRow();
            self.liveTick();
        });
    };

    Player.prototype.setSubtitle = function (text) {
        this.subtitleEl.textContent = text;
        this.subtitleEl.style.display = text ? '' : 'none';
    };

    Player.prototype.loadNowPlaying = async function (channel) {
        if (this.epgToken) this.epgToken.cancel();
        var token = this.epgToken = U.http.token();
        if (!S.source) return;
        try {
            var list = await S.source.epg(channel, token);
            if (token.cancelled || this.closed || this.current().channel !== channel) return;
            var now = Date.now();
            var current = list.filter(function (p) { return p.start <= now && now < p.end; })[0];
            var next = list.filter(function (p) { return p.start >= now; })[0];
            var parts = [];
            if (current) parts.push(current.title);
            if (next) parts.push(T('Después, a las {0}: {1}', util.hm(next.start), next.title));
            this.setSubtitle(parts.join('   ·   '));
            this.now = current || null;
            this.updateLiveRow();
        } catch (err) {
            if (!(err && err.cancelled)) U.log('No se pudo cargar el programa actual', err);
        }
    };

    /** Live TV shows how far the programme on air is instead of a seek bar. */
    Player.prototype.updateLiveRow = function () {
        if (this.items.length === 0 || !this.current().isLive) return;
        var now = Date.now();
        var item = this.current();
        if (this.now && now >= this.now.end && item.channel) {
            this.now = null;
            this.loadNowPlaying(item.channel);
        }
        var p = this.now;
        this.liveEl.classList.toggle('no-program', !p);
        if (!p) return;
        this.nowStart.textContent = util.hm(p.start);
        this.nowEnd.textContent = util.hm(p.end);
        var total = p.end - p.start;
        this.nowFill.style.width = (total > 0 ? Math.min(100, Math.max(0, (now - p.start) / total * 100)) : 0) + '%';
    };

    // ----- Engine events -----

    Player.prototype.onPlaying = function () {
        var playingItem = this.current();
        if (playingItem && !playingItem.isLive && this.rate !== 1) this.engine.setRate(this.rate);
        if (this.engine.setVolume && !this.sleepAt) this.engine.setVolume(100);
        this.markStarted();
        this.applyTrackPrefs();
        this.hideStatus();
        this.retries = 0;
        this.setPaused(false);
        if (!this.length) this.length = this.engine.duration();
        if (this.length > 0) this.lengthEl.textContent = util.clock(this.length);
        this.report('start');
        this.showOsd();
    };

    Player.prototype.onBuffering = function (pct) {
        if (this.failed) return;
        if (pct < 100) this.showStatus(pct > 0 ? T('Cargando… {0}%', Math.round(pct)) : T('Cargando…'), true);
        else this.hideStatus();
    };

    Player.prototype.onTime = function (time) {
        if (time > 0) this.markStarted();
        if (this.seekLanding) {
            // Right after a seek the player can still report the old time for a while: the bar stays where the
            // user left it instead of jumping back.
            if (Math.abs(time - this.seekLanding.at) > this.seekLanding.margin && Date.now() - this.seekLanding.since < 10000) return;
            this.seekLanding = null;
        }
        if (this.statusEl.classList.contains('show') && !this.failed && !this.ended) this.hideStatus();
        this.lastTime = time;
        var item = this.current();
        if (!item || item.isLive) return;
        if (!this.length) {
            this.length = this.engine.duration();
            if (this.length > 0) this.lengthEl.textContent = util.clock(this.length);
        }
        if (this.seekTarget === null) this.paintSeek(time);
        // The TV can be switched off at any moment, so the resume point is saved while playing.
        if (Math.abs(time - this.lastSave) > 30000) {
            this.lastSave = time;
            this.saveProgress();
        }
    };

    Player.prototype.paintSeek = function (time) {
        this.timeEl.textContent = util.clock(time);
        if (this.length > 0) this.seekFill.style.width = Math.min(100, Math.max(0, time / this.length * 100)) + '%';
    };

    Player.prototype.onCaption = function (text, ms) {
        var self = this;
        if (this.subsOff) return;
        this.captionEl.innerHTML = '';
        String(text).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').split('\n').forEach(function (line, i) {
            if (i > 0) self.captionEl.appendChild(document.createElement('br'));
            self.captionEl.appendChild(document.createTextNode(line));
        });
        this.timer('caption', Math.max(800, ms || 3000), function () { self.captionEl.textContent = ''; });
    };

    Player.prototype.onEnded = function () {
        var item = this.current();
        if (item.isLive) {
            // Live streams should not end: reconnect.
            this.scheduleRetry(T('La emisión se ha interrumpido. Reconectando…'));
            return;
        }
        this.ended = true;
        this.saveProgress();
        if (this.sleepAtEnd) {
            this.sleepAtEnd = false;
            this.paintSleep();
            this.setPaused(true, true);
            this.showStatus(T('Temporizador: reproducción detenida'), false);
            this.showOsd();
            return;
        }
        if (item.isEpisode && S.settings.autoPlayNextEpisode && this.index + 1 < this.items.length) {
            this.index++;
            this.playCurrent();
            ui.toast(T('Siguiente episodio'));
            return;
        }
        this.setPaused(true, true);
        this.showStatus(T('Fin de la reproducción.'), false);
        this.showOsd();
    };

    Player.prototype.onError = function (detail) {
        U.log('Error de reproducción', { message: detail });
        var item = this.current();
        this.timer('open');
        detail = String(detail || 'ERROR');
        if (!this.started) {
            // It never got to play: try the next way of opening it before giving up.
            var step = this.plan[this.attempt];
            this.errors.push((step && step.engine === this.html && hasNative() ? 'HTML ' : '') + detail);
            if (this.attempt + 1 < this.plan.length) {
                this.showStatus(T('Probando otra conexión… ({0}/{1})', this.attempt + 2, this.plan.length), true);
                this.loadAttempt(this.attempt + 1);
                return;
            }
        } else if (item.isLive && this.retries < 3) {
            this.scheduleRetry(T('No se pudo abrir el canal. Reintentando…'));
            return;
        } else {
            this.errors = [detail];
        }
        this.failed = true;
        this.engine.stop();
        var unsupported = this.errors.some(function (e) { return /NOT_SUPPORTED|MEDIA_ERR_3/.test(e); });
        var noAnswer = this.errors.every(function (e) { return /TIMEOUT|Unknown error/i.test(e); });
        var text = isLocal(item.url)
            ? T('No se pudo abrir el archivo. Puede que se haya borrado o que la memoria USB no esté conectada.')
            : noAnswer
                ? T('El servidor de vídeo no responde. Si la lista funciona en otros dispositivos, prueba a cambiar el DNS de la red de este dispositivo (por ejemplo, 8.8.8.8) en el router.')
                : unsupported
                    ? T('No se pudo reproducir. Puede que este formato de vídeo o audio no sea compatible.')
                    : T('No se pudo conectar con el servidor de vídeo. Comprueba tu conexión y que la lista sigue activa.');
        this.showStatus(text, false, true);
        this.statusDetail.textContent = T('Detalle: {0}', this.errors.filter(function (e, i, a) { return a.indexOf(e) === i; }).join(' · '));
        this.showOsd();
        ui.focus(this.retryBtn);
    };

    Player.prototype.scheduleRetry = function (message) {
        var self = this;
        this.retries++;
        this.showStatus(message, true);
        this.timer('retry', 3000, function () { self.playCurrent(); });
    };

    Player.prototype.showStatus = function (text, busy, retry) {
        this.statusText.textContent = text;
        this.statusDetail.textContent = '';
        this.spinner.style.display = busy ? '' : 'none';
        this.retryBtn.style.display = retry ? '' : 'none';
        this.statusEl.classList.add('show');
    };

    Player.prototype.hideStatus = function () {
        this.statusEl.classList.remove('show');
        this.retryBtn.style.display = 'none';
    };

    Player.prototype.setPaused = function (paused, quiet) {
        this.paused = paused;
        ui.clear(this.playIcon).appendChild(ui.icon(paused ? 'play' : 'pause'));
        this.badgeEl.classList.toggle('show', paused && !quiet && !this.current().isLive);
        setScreenSaver(paused);
        this.report('progress');
    };

    /**
     * Tells a media server (Jellyfin / Emby) what is playing, so it keeps its own «continue watching» and the
     * device shows in its dashboard. Downloaded files are not reported.
     */
    Player.prototype.report = function (stage) {
        var item = this.items[this.index], source = S.source;
        if (!item || item.isLive || !item.resumeKey || !source || typeof source.report !== 'function' || isLocal(item.url)) return;
        if (stage === 'start') {
            if (this.reported === item) return;
            this.reported = item;
        } else if (this.reported !== item) {
            return;
        }
        source.report(item.resumeKey.slice(item.resumeKey.indexOf(':') + 1), stage, this.lastTime, this.paused);
        if (stage === 'stop') this.reported = null;
    };

    // ----- Progress -----

    Player.prototype.saveProgress = function () {
        if (this.items.length === 0) return;
        var item = this.current();
        if (!item || item.isLive || !item.resumeKey) return;
        var time = this.lastTime, length = this.length;
        var watched = this.ended || (length > 0 && time > length * 0.94);
        if (watched) S.markWatched(item.resumeKey);
        else if (time > 30000) S.saveResume(item.resumeKey, time);
        this.report('progress');

        // The series stays in «Seguir viendo» pointing at the episode to watch next, and leaves it after the last one.
        if (!item.seriesKey) return;
        if (watched) {
            var next = this.index + 1 < this.items.length ? this.items[this.index + 1] : null;
            if (next && next.seriesKey === item.seriesKey && next.resumeKey) S.setSeriesProgress(item.seriesKey, next.resumeKey, next.episodeLabel);
            else S.forgetSeries(item.seriesKey);
        } else if (time > 30000) {
            S.setSeriesProgress(item.seriesKey, item.resumeKey, item.episodeLabel);
        }
    };

    // ----- Controls -----

    Player.prototype.togglePause = function () {
        if (this.failed) return;
        if (this.ended) { this.playCurrent(); return; }
        if (this.paused) {
            if (this.engine.play()) this.setPaused(false);
        } else if (this.engine.pause()) {
            this.setPaused(true);
        }
        this.showOsd();
    };

    Player.prototype.seekBy = function (deltaMs, repeat) {
        var self = this;
        var item = this.current();
        if (item.isLive || this.failed) return;
        if (!this.length) this.length = this.engine.duration();
        if (!(this.length > 0)) return;
        // Holding the key down moves faster and faster.
        this.seekStreak = repeat ? this.seekStreak + 1 : 0;
        var factor = this.seekStreak > 24 ? 6 : this.seekStreak > 8 ? 3 : 1;
        var base = this.seekTarget !== null ? this.seekTarget : this.lastTime;
        this.seekTarget = Math.min(Math.max(0, this.length - 2000), Math.max(0, base + deltaMs * factor));
        this.ended = false;
        this.paintSeek(this.seekTarget);
        this.showOsd();
        this.timer('seek', 450, function () { self.commitSeek(); });
    };

    /** Goes to seekTarget (set by the keys or by dragging the bar). */
    Player.prototype.commitSeek = function () {
        var self = this;
        var target = this.seekTarget;
        this.timer('seek');
        this.seekStreak = 0;
        if (target === null || this.closed) return;
        this.showStatus(T('Cargando…'), true);
        // A stream lands on the nearest key frame, a few seconds off; the old time is about the whole jump away.
        var margin = Math.min(10000, Math.max(1500, Math.abs(target - this.lastTime) / 2));
        this.engine.seek(target, function () {
            self.lastTime = target;
            self.seekTarget = null;
            self.seekLanding = { at: target, margin: margin, since: Date.now() };
            if (self.paused && self.engine.isPlaying()) self.setPaused(false);
        });
    };

    /**
     * Touch screens (and the mouse): touching the seek bar jumps there and dragging moves along it; the video goes
     * to the chosen place when the finger is lifted. The bar previews the time meanwhile.
     */
    Player.prototype.bindSeekDrag = function () {
        var self = this, bar = this.seekEl;
        var place = function (x) {
            var r = self.seekBar.getBoundingClientRect();
            var f = r.width > 0 ? Math.min(1, Math.max(0, (x - r.left) / r.width)) : 0;
            self.seekTarget = Math.min(Math.max(0, self.length - 2000), f * self.length);
            self.paintSeek(self.seekTarget);
            self.showOsd();
        };
        var start = function (x) {
            var item = self.current();
            if (!item || item.isLive || self.failed) return false;
            if (!self.length) self.length = self.engine.duration();
            if (!(self.length > 0)) return false;
            self.timer('seek');
            self.dragging = true;
            self.ended = false;
            bar.classList.add('dragging');
            place(x);
            return true;
        };
        var move = function (x) { if (self.dragging) place(x); };
        var end = function () {
            if (!self.dragging) return;
            self.dragging = false;
            bar.classList.remove('dragging');
            self.commitSeek();
        };
        var cancel = function () {
            if (!self.dragging) return;
            self.dragging = false;
            bar.classList.remove('dragging');
            self.seekTarget = null;
            self.paintSeek(self.lastTime);
        };

        if (window.PointerEvent) {
            bar.addEventListener('pointerdown', function (e) {
                if (e.button > 0 || !start(e.clientX)) return;
                e.preventDefault();
                try { bar.setPointerCapture(e.pointerId); } catch (err) { /* the move events still come while over the bar */ }
            });
            bar.addEventListener('pointermove', function (e) { if (self.dragging) { e.preventDefault(); move(e.clientX); } });
            bar.addEventListener('pointerup', end);
            bar.addEventListener('pointercancel', cancel);
            return;
        }
        // Old WebViews without pointer events.
        bar.addEventListener('touchstart', function (e) {
            if (e.touches.length === 1 && start(e.touches[0].clientX)) e.preventDefault();
        });
        bar.addEventListener('touchmove', function (e) {
            if (self.dragging && e.touches.length) { e.preventDefault(); move(e.touches[0].clientX); }
        });
        bar.addEventListener('touchend', end);
        bar.addEventListener('touchcancel', cancel);
        bar.addEventListener('mousedown', function (e) {
            if (e.button !== 0 || !start(e.clientX)) return;
            e.preventDefault();
            var mm = function (ev) { move(ev.clientX); };
            var mu = function () {
                document.removeEventListener('mousemove', mm);
                document.removeEventListener('mouseup', mu);
                end();
            };
            document.addEventListener('mousemove', mm);
            document.addEventListener('mouseup', mu);
        });
    };

    Player.prototype.step = function (delta) {
        if (this.items.length < 2) return;
        this.saveProgress();
        this.index = (this.index + delta + this.items.length) % this.items.length;
        this.retries = 0;
        this.playCurrent();
    };

    Player.prototype.cycleAspect = function () {
        this.aspect = (this.aspect + 1) % ASPECTS.length;
        this.engine.setAspect(this.aspect);
        ui.toast(T('Imagen: {0}', T(ASPECTS[this.aspect].label)));
    };

    Player.prototype.chooseTrack = async function (type) {
        var self = this;
        var isText = type === 'TEXT';
        var tracks = this.engine.tracks(type);
        var options = tracks.map(function (t) {
            return { label: t.label, value: t.index, checked: t.current && !(isText && self.subsOff) };
        });
        if (isText && tracks.length > 0) options.unshift({ label: T('Desactivados'), value: -1, checked: this.subsOff });
        if (options.length === 0) {
            ui.toast(T(isText ? 'No hay subtítulos en este contenido' : 'No hay pistas de audio'));
            return;
        }
        this.timer('hide');
        var value = await ui.choose(T(isText ? 'Subtítulos' : 'Pista de audio'), options);
        this.showOsd();
        if (value === undefined) return;
        var chosen = tracks.filter(function (t) { return t.index === value; })[0];
        if (S.profile) {
            // A forced track is what «off» shows anyway: choosing it means no other subtitles.
            if (isText) S.profile.subtitles = value === -1 || U.isForcedTrack(chosen) ? 'off' : (chosen && chosen.lang) || S.profile.subtitles;
            else if (chosen && chosen.lang) S.profile.audio = chosen.lang;
            S.saveProfiles();
        }
        if (isText) {
            this.subsOff = value === -1;
            this.engine.silentSubtitles(this.subsOff);
            if (this.subsOff) { this.captionEl.textContent = ''; return; }
        }
        this.engine.selectTrack(type, value);
    };

    // ----- Speed and brightness -----

    Player.prototype.chooseSpeed = async function () {
        var self = this;
        var label = function (r) { return String(r).replace('.', U.L.lang === 'en' ? '.' : ',') + '×'; };
        this.timer('hide');
        var value = await ui.choose(T('Velocidad'), SPEEDS.map(function (r) {
            return { label: r === 1 ? T('Normal ({0})', label(r)) : label(r), value: r, checked: Math.abs(r - self.rate) < 0.01 };
        }));
        this.showOsd();
        if (value === undefined) return;
        this.rate = value;
        if (!this.current().isLive) this.engine.setRate(value);
        this.speedLabel.textContent = label(value);
        ui.toast(T('Velocidad {0}', label(value)));
    };

    /** Darkens the picture with a black layer (40 % to 100 % brightness), for watching at night. */
    Player.prototype.applyBrightness = function () {
        var b = Math.max(40, Math.min(100, S.settings.brightness || 100));
        this.dimEl.style.opacity = String((100 - b) / 100);
        this.brightLabel.textContent = b === 100 ? T('Brillo') : b + ' %';
        this.brightBtn.classList.toggle('on', b < 100);
    };

    Player.prototype.chooseBrightness = async function () {
        var current = S.settings.brightness || 100;
        this.timer('hide');
        var value = await ui.choose(T('Brillo'), [100, 90, 80, 70, 60, 50, 40].map(function (b) {
            return { label: b + ' %', value: b, checked: b === current };
        }));
        this.showOsd();
        if (value === undefined) return;
        S.settings.brightness = value;
        S.saveSettings();
        this.applyBrightness();
        ui.toast(T('Brillo {0} %', value));
    };

    /** The Menu key of the remote: every option of the player in one list. */
    Player.prototype.chooseOption = async function () {
        var item = this.current();
        if (!item) return;
        var options = [
            { label: T('Audio'), value: 'audio' },
            { label: T('Subtítulos'), value: 'subs' },
            { label: T('Imagen: {0}', T(ASPECTS[this.aspect].label)), value: 'aspect' },
        ];
        if (!item.isLive) options.push({ label: T('Velocidad'), value: 'speed', note: this.speedLabel.textContent });
        options.push({ label: T('Brillo'), value: 'bright', note: (S.settings.brightness || 100) + ' %' });
        options.push({ label: T('Temporizador de apagado'), value: 'sleep', note: this.sleepLabel.textContent });
        if (this.hasChannels) options.unshift({ label: T('Canales'), value: 'channels' });
        this.timer('hide');
        var value = await ui.choose(T('Opciones'), options);
        this.showOsd();
        switch (value) {
            case 'channels': this.setChannels(true); break;
            case 'audio': this.chooseTrack('AUDIO'); break;
            case 'subs': this.chooseTrack('TEXT'); break;
            case 'aspect': this.cycleAspect(); break;
            case 'speed': this.chooseSpeed(); break;
            case 'bright': this.chooseBrightness(); break;
            case 'sleep': this.chooseSleep(); break;
        }
    };

    // ----- Sleep timer -----

    Player.prototype.chooseSleep = async function () {
        var item = this.current();
        var options = [{ label: T('Desactivado'), value: 0, checked: !this.sleepAt && !this.sleepAtEnd }];
        [15, 30, 45, 60, 90, 120].forEach(function (m) { options.push({ label: T('{0} min', m), value: m }); });
        if (item && !item.isLive) options.push({ label: T(item.isEpisode ? 'Al terminar este episodio' : 'Al terminar el vídeo'), value: -1, checked: this.sleepAtEnd });
        this.timer('hide');
        var value = await ui.choose(T('Temporizador de apagado'), options);
        this.showOsd();
        if (value === undefined) return;
        this.setSleep(value);
    };

    /** minutes > 0: stop after that time; -1: at the end of the video; 0: off. */
    Player.prototype.setSleep = function (minutes) {
        var self = this;
        this.sleepAtEnd = minutes === -1;
        this.sleepAt = minutes > 0 ? Date.now() + minutes * 60000 : 0;
        this.timer('sleep');
        if (this.engine.setVolume) this.engine.setVolume(100);
        if (this.sleepAt) this.sleepTick();
        this.paintSleep();
        ui.toast(minutes > 0 ? T('Se parará dentro de {0} min', minutes) : T(minutes === -1 ? 'Se parará al terminar' : 'Temporizador desactivado'));
    };

    Player.prototype.sleepTick = function () {
        var self = this;
        if (!this.sleepAt) return;
        this.paintSleep();
        var left = this.sleepAt - Date.now();
        if (left <= 0) { this.sleepNow(); return; }
        // The last half minute the volume fades out, so it does not stop with a jump.
        if (left < 30000 && this.engine.setVolume) this.engine.setVolume(100 * left / 30000);
        this.timer('sleep', left < 31000 ? 1000 : Math.min(15000, left - 30000), function () { self.sleepTick(); });
    };

    Player.prototype.paintSleep = function () {
        var left = this.sleepAt ? Math.max(0, Math.ceil((this.sleepAt - Date.now()) / 60000)) : 0;
        this.sleepLabel.textContent = this.sleepAtEnd ? T('al final') : this.sleepAt ? T('{0} min', left) : T('Temporizador');
        this.sleepBtn.classList.toggle('on', !!this.sleepAt || this.sleepAtEnd);
    };

    /** Time is up: pause (live TV stops, to free the connection) and say so. */
    Player.prototype.sleepNow = function () {
        this.sleepAt = 0;
        this.sleepAtEnd = false;
        this.paintSleep();
        this.saveProgress();
        if (this.current().isLive) {
            this.close();
            ui.toast(T('Temporizador: reproducción detenida'));
            return;
        }
        if (!this.paused && this.engine.pause()) this.setPaused(true);
        if (this.engine.setVolume) this.engine.setVolume(100);
        this.showStatus(T('Temporizador: reproducción en pausa'), false);
        this.showOsd();
    };

    Player.prototype.setChannels = function (open) {
        if (open && !this.hasChannels) return;
        this.channelsOpen = open;
        this.channelPanel.classList.toggle('show', open);
        if (open) {
            this.timer('hide');
            this.channelList.focusIndex(this.index);
        } else {
            this.showOsd();
        }
    };

    Player.prototype.showOsd = function (focusDefault) {
        var self = this;
        this.clockEl.textContent = util.hm(Date.now());
        if (!this.osd) {
            this.osd = true;
            this.osdEl.classList.add('show');
        }
        // The controls also appear by themselves (new channel, pause); they only take the arrow keys once the
        // user asks for them, so that zapping with up/down keeps working while they are on screen.
        if (focusDefault === true && !this.channelsOpen && !this.failed) {
            this.interactive = true;
            var item = this.current();
            ui.focus(item && !item.isLive && this.length > 0 ? this.seekEl : this.playBtn);
        }
        this.timer('hide', 5000, function () { self.hideOsd(); });
    };

    Player.prototype.hideOsd = function () {
        var self = this;
        if (this.paused || this.failed || this.channelsOpen || this.dragging || ui.top() !== this.screen) {
            this.timer('hide', 5000, function () { self.hideOsd(); });
            return;
        }
        this.osd = false;
        this.interactive = false;
        this.osdEl.classList.remove('show');
    };

    /** Typing a channel number on the remote jumps to that channel. */
    Player.prototype.typeDigit = function (d) {
        var self = this;
        if (this.digits.length >= 5) return;
        this.digits += d;
        this.numberEl.textContent = this.digits;
        this.numberEl.classList.add('show');
        this.timer('digits', 1600, function () {
            var n = parseInt(self.digits, 10);
            self.digits = '';
            self.numberEl.classList.remove('show');
            var i = -1;
            self.items.some(function (item, k) {
                if (item.channel && item.channel.num === n) { i = k; return true; }
                return false;
            });
            if (i >= 0) {
                if (i !== self.index) { self.index = i; self.retries = 0; self.playCurrent(); }
                return;
            }
            var lib = S.library;
            var channel = lib ? lib.channels.filter(function (c) { return c.num === n && !S.isHidden('live', c.cat); })[0] : null;
            if (channel) U.player.openChannels(lib.channels, channel);
            else ui.toast(T('No hay ningún canal {0}', n));
        });
    };

    /** Returns true when the key was handled here (otherwise the normal navigation runs). */
    Player.prototype.onKey = function (key, e) {
        var item = this.current();
        if (!item) return true;
        var live = !!item.isLive;
        var repeat = !!(e && e.repeat);

        // Keys that always do the same thing.
        switch (key) {
            case 'playpause': if (!repeat) this.togglePause(); return true;
            case 'play': if (this.paused || this.ended) this.togglePause(); return true;
            case 'pause': if (!this.paused && !this.ended) this.togglePause(); return true;
            case 'stop': this.close(); return true;
            case 'rewind': this.seekBy(-10000, repeat); return true;
            case 'forward': this.seekBy(30000, repeat); return true;
            case 'chup': if (!repeat) this.step(1); return true;
            case 'chdown': if (!repeat) this.step(-1); return true;
            case 'chlist': case 'green': if (!repeat) this.setChannels(!this.channelsOpen); return true;
            case 'yellow': if (!repeat) this.chooseTrack('AUDIO'); return true;
            case 'blue': if (!repeat) this.chooseTrack('TEXT'); return true;
            case 'red': if (!repeat) this.cycleAspect(); return true;
            case 'menu': if (!repeat) this.chooseOption(); return true;
            case 'info': if (!repeat) this.showOsd(true); return true;
        }
        if (/^[0-9]$/.test(key)) {
            if (live && !repeat) this.typeDigit(key);
            return true;
        }

        if (this.channelsOpen) {
            if (key === 'back' || key === 'left') { this.setChannels(false); return true; }
            if (key === 'right') return true;
            return false;
        }

        if (this.failed) {
            this.showOsd();
            return false;
        }

        if (!this.osd || !this.interactive) {
            if (key === 'back') return false;
            if (key === 'left' || key === 'right') {
                if (live) this.showOsd(true);
                else this.seekBy(key === 'left' ? -10000 : 30000, repeat);
            } else if ((key === 'up' || key === 'down') && live && this.items.length > 1) {
                if (!repeat) this.step(key === 'up' ? -1 : 1);
            } else if (key === 'enter' && live && this.hasChannels) {
                if (!repeat) this.setChannels(true);
            } else {
                this.showOsd(true);
            }
            return true;
        }

        // Controls on screen.
        this.showOsd();
        if (key === 'back') {
            if (this.paused) return false;
            this.osd = false;
            this.interactive = false;
            this.osdEl.classList.remove('show');
            return true;
        }
        if (document.activeElement === this.seekEl) {
            if (key === 'left') { this.seekBy(-10000, repeat); return true; }
            if (key === 'right') { this.seekBy(30000, repeat); return true; }
            if (key === 'enter') { if (!repeat) this.togglePause(); return true; }
        }
        if (!this.el.contains(document.activeElement)) {
            ui.focus(this.playBtn);
            return true;
        }
        return false;
    };

    /** Home button or another app in front: stop using the decoder, come back where it was. */
    Player.prototype.visibilityChanged = function (hiddenFlag) {
        if (this.closed) return;
        var item = this.current();
        var hidden = hiddenFlag === undefined ? document.hidden : hiddenFlag;
        if (hidden === this.wasHidden) return;
        this.wasHidden = hidden;
        if (hidden) {
            this.saveProgress();
            this.hiddenAt = this.lastTime;
            if (!this.engine.suspend()) this.engine.stop();
            setScreenSaver(true);
        } else if (item) {
            if (item.isLive || !this.engine.restore()) {
                if (!item.isLive && this.hiddenAt > 5000) {
                    this.items[this.index] = Object.assign({}, item, { startMs: this.hiddenAt });
                }
                this.retries = 0;
                this.playCurrent();
            } else {
                setScreenSaver(false);
            }
        }
    };

    Player.prototype.close = function () {
        if (this.closed) return;
        this.saveProgress();
        this.report('stop');
        this.closed = true;
        if (P === this) P = null;
        var self = this;
        Object.keys(this.timers).forEach(function (k) { clearTimeout(self.timers[k]); });
        if (this.epgToken) this.epgToken.cancel();
        document.removeEventListener('visibilitychange', this.onVisibility);
        if (this.offVisibility) this.offVisibility();
        this.engine.stop();
        setScreenSaver(true);
        if (U.downloads) U.downloads.suspend(false);   // the stream is stopped: the connection is free again
        ui.pop(this.screen);
    };

    // =====================================================================

    U.player = {
        isOpen: function () { return !!P; },

        /** Plays items starting at index; reuses the player if it is open. */
        open: function (items, index) {
            if (!items || items.length === 0) return;
            if (!P) {
                P = new Player();
                ui.push(P.screen);
            }
            P.load(items, index || 0);
        },

        /** Plays a live channel with list as the zapping list. */
        openChannels: function (list, channel) {
            var source = S.source;
            if (!source) return;
            var index = list.indexOf(channel);
            if (index < 0) { list = [channel]; index = 0; }
            U.player.open(list.map(function (c) {
                return { title: c.name, url: source.liveUrl(c), isLive: true, channel: c };
            }), index);
        },

        /** Stops playback at once (used when the account changes). */
        shutdown: function () {
            if (P) P.close();
        },
    };
})();
