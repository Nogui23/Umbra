/*
 * Interface base for the TV: DOM helpers, screen stack, remote-control navigation, virtual lists, dialogs.
 * Everything is driven with the arrow keys, OK, Back and Menu of the remote; a mouse also works.
 */
(function () {
    'use strict';

    var ui = U.ui = {};
    var T = function () { return U.L.t.apply(null, arguments); };

    // ----- DOM helpers -----

    /** h('div.card.big', { text, onclick, attrs… }, child, [children]) */
    function h(spec, props) {
        var parts = spec.split('.');
        var el = document.createElement(parts[0] || 'div');
        if (parts.length > 1) el.className = parts.slice(1).join(' ');
        var start = 1;
        if (props && typeof props === 'object' && !(props instanceof Node) && !Array.isArray(props)) {
            start = 2;
            Object.keys(props).forEach(function (k) {
                var v = props[k];
                if (v === undefined || v === null) return;
                if (k === 'text') el.textContent = v;
                else if (k === 'html') el.innerHTML = v;
                else if (k === 'style') el.style.cssText = v;
                else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
                else if (k in el && k !== 'list') el[k] = v;
                else el.setAttribute(k, v);
            });
        }
        for (var i = start; i < arguments.length; i++) append(el, arguments[i]);
        return el;
    }

    function append(el, child) {
        if (child === null || child === undefined || child === false) return;
        if (Array.isArray(child)) child.forEach(function (c) { append(el, c); });
        else el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
    }

    function clear(el) {
        while (el.firstChild) el.removeChild(el.firstChild);
        return el;
    }

    ui.h = h;
    ui.clear = clear;

    var ICONS = {
        home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
        tv: 'M3 5h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm5 15h8v1.5H8z',
        film: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm1 2v2h2V6zm0 5v2h2v-2zm0 5v2h2v-2zM17 6v2h2V6zm0 5v2h2v-2zm0 5v2h2v-2z',
        series: 'M12 3l9 5-9 5-9-5zm-9 9.2l9 5 9-5v2.3l-9 5-9-5z',
        search: 'M10 3a7 7 0 1 0 4.4 12.5l4.6 4.6 1.5-1.5-4.6-4.6A7 7 0 0 0 10 3zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10z',
        user: 'M12 3a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 11c4.4 0 8 2.2 8 5v2H4v-2c0-2.8 3.6-5 8-5z',
        settings: 'M3 6h11v2H3zm15 0h3v2h-3zm-3-2h2v6h-2zM3 11h3v2H3zm7 0h11v2H10zM7 9h2v6H7zm-4 7h9v2H3zm13 0h5v2h-5zm-3-2h2v6h-2z',
        star: 'M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.6L12 17.4l-5.9 3.3 1.3-6.6L2.5 9.5l6.6-.8z',
        play: 'M7 4l13 8-13 8z',
        pause: 'M6 4h4v16H6zm8 0h4v16h-4z',
        prev: 'M6 5h2v14H6zm3 7l10-7v14z',
        next: 'M16 5h2v14h-2zM5 5l10 7-10 7z',
        rewind: 'M12 5l-8 7 8 7zm9 0l-8 7 8 7z',
        forward: 'M3 5l8 7-8 7zm9 0l8 7-8 7z',
        lock: 'M7 10V7a5 5 0 0 1 10 0v3h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm2 0h6V7a3 3 0 0 0-6 0z',
        list: 'M3 5h2v2H3zm4 0h14v2H7zm-4 6h2v2H3zm4 0h14v2H7zm-4 6h2v2H3zm4 0h14v2H7z',
        audio: 'M4 9h4l5-4v14l-5-4H4zm12.5-1.5a6 6 0 0 1 0 9l-1.4-1.4a4 4 0 0 0 0-6.2z',
        subs: 'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm2 6v2h6v-2zm8 0v2h6v-2zm-8 4v2h4v-2zm6 0v2h8v-2z',
        aspect: 'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2v10h16V7zm2 2h4v2H8v2H6zm8 6h4v-4h-2v2h-2z',
        check: 'M5 12.5l4.5 4.5L19 7.5 17.5 6l-8 8-3-3z',
        plus: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z',
        refresh: 'M12 4V1L7.5 5 12 9V6a6 6 0 1 1-5.7 8H4.2A8 8 0 1 0 12 4z',
        edit: 'M4 17.2V20h2.8l9.9-9.9-2.8-2.8zm14.7-9.1l-2.8-2.8 1.4-1.4a1 1 0 0 1 1.4 0l1.4 1.4a1 1 0 0 1 0 1.4z',
        trash: 'M9 3h6l1 2h4v2H4V5h4zM6 9h12l-1 12H7z',
        exit: 'M10 4h9a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-9v-2h8V6h-8zm1 4l-1.4 1.4L11.2 11H3v2h8.2l-1.6 1.6L11 16l4-4z',
        back: 'M11 5l1.4 1.4L7.8 11H20v2H7.8l4.6 4.6L11 19l-7-7z',
        clock: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zm0 2a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm-1 2h2v4.6l3 3-1.4 1.4-3.6-3.6z',
        sort: 'M4 6h16v2H4zm0 5h11v2H4zm0 5h6v2H4z',
        moon: 'M14.5 3a8.5 8.5 0 1 0 6.6 13.8A7 7 0 0 1 14.5 3z',
        speed: 'M12 4a9 9 0 0 1 9 9 9 9 0 0 1-1.2 4.5l-1.7-1A7 7 0 1 0 5 13c0 1.3.3 2.5 1 3.5l-1.8 1A9 9 0 0 1 12 4zm4.2 3.4l1.4 1.4-4.2 5.6a1.8 1.8 0 1 1-2.6-2.6z',
        sun: 'M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm-1-6h2v3h-2zm0 19h2v3h-2zM1 11h3v2H1zm19 0h3v2h-3zM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4zm12.1 12.1l1.4-1.4 2.1 2.1-1.4 1.4zM4.2 18.4l2.1-2.1 1.4 1.4-2.1 2.1zM16.3 6.3l2.1-2.1 1.4 1.4-2.1 2.1z',
        download: 'M11 3h2v9.2l3.3-3.3 1.4 1.4L12 16l-5.7-5.7 1.4-1.4 3.3 3.3zM4 18h16v2H4z',
        library: 'M4 3h3v18H4zm5 0h3v18H9zm5.3.6l2.9-.8 4.6 17.4-2.9.8z',
        folder: 'M3 5a1 1 0 0 1 1-1h6l2 2h8a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
        cloud: 'M7 18a5 5 0 0 1-.6-10A6.5 6.5 0 0 1 18.8 9.6 4.3 4.3 0 0 1 18 18z',
        update: 'M12 2l4 4h-3v7h-2V6H8zm-8 13h2v4h12v-4h2v6H4z',
        upload: 'M11 21h2v-9.2l3.3 3.3 1.4-1.4L12 8l-5.7 5.7 1.4 1.4 3.3-3.3zM4 3h16v2H4z',
        photo: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 12h14l-4.5-6-3.5 4.5-2.5-3z',
        users: 'M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm0 10c4 0 7 2 7 4.5V20H2v-1.5C2 16 5 14 9 14zm7.5-9.5a3.5 3.5 0 0 1 0 7c-.6 0-1.1-.1-1.6-.4A6 6 0 0 0 16 8a6 6 0 0 0-1.1-3.1c.5-.3 1-.4 1.6-.4zM18 14c2.6.4 4 1.9 4 3.8V20h-4v-1.5c0-1.7-.8-3.2-2.1-4.3z',
    };

    /** Inline SVG icon; extra class "outline" draws only the contour. */
    ui.icon = function (name, cls) {
        var ns = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('class', 'icon' + (cls ? ' ' + cls : ''));
        var path = document.createElementNS(ns, 'path');
        path.setAttribute('d', ICONS[name] || '');
        path.setAttribute('fill-rule', 'evenodd');
        svg.appendChild(path);
        return svg;
    };

    var pictureFailures = {};   // servers whose pictures failed even through the proxy (logged once each)

    /**
     * Picture with a placeholder (first letter) that stays when there is no image or it fails to load.
     * Android: the page is https, so the WebView may refuse a picture from a server on the home network over http
     * (Jellyfin, Plex…) or with a certificate it does not trust. The data of those servers already comes through
     * the app's proxy; a picture that fails is asked again the same way.
     */
    ui.picture = function (url, cls, name) {
        var box = h('div.pic' + (cls ? '.' + cls : ''));
        var initial = String(name || '').trim().charAt(0).toUpperCase();
        if (initial) box.appendChild(h('span.pic-initial', { text: initial }));
        if (url && /^(https?:\/\/|\/)/i.test(url)) {
            var img = new Image();
            var retried = false;
            img.onload = function () { box.classList.add('loaded'); };
            img.onerror = function () {
                if (!retried && onTv && /^https?:\/\//i.test(url)) {
                    retried = true;
                    img.src = U.http.viaProxy(url, { timeout: 20000, userAgent: false });
                    return;
                }
                if (retried) {
                    var server = (url.match(/^https?:\/\/[^\/?#]+/i) || [''])[0];
                    if (!pictureFailures[server]) {
                        pictureFailures[server] = true;
                        U.log('No se pudieron cargar las imágenes de ' + server);
                    }
                }
                if (img.parentNode) img.parentNode.removeChild(img);
            };
            img.src = url;
            box.appendChild(img);
        }
        return box;
    };

    ui.button = function (label, iconName, onClick, cls) {
        return h('div.btn.f' + (cls ? '.' + cls : ''), { tabIndex: -1, onclick: onClick },
            iconName ? ui.icon(iconName) : null, label === null || label === undefined ? null : h('span', { text: label }));
    };

    // ----- Scale: the interface is laid out for 1920×1080, which is what the TV gives a web app -----

    ui.scale = 1;
    ui.width = 1920;          // size of the layout: 1920×1080 but on phones
    ui.height = 1080;
    ui.phone = false;

    var onTv = !!(U.native && U.native.available);
    var fitWidth = 0;
    var fitHeight = 1080;
    var fitBottom = 0;        // window pixels between the bottom of the interface and the bottom of the window

    function typing() {
        var a = document.activeElement;
        return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
    }

    /**
     * The window, in page pixels, and the part of it that cannot be seen: { w, h, left, top, right, bottom }.
     * Android: the app measures the WebView and what the system bars and the camera cutout hide of it (phones draw
     * the app under the cutout, and some leave the navigation bar over it: Xiaomi). The page may still have the size
     * of a moment ago, so the smaller of both is taken. TV and tablets: the whole window, nothing hidden.
     */
    function viewport() {
        var v = {
            w: window.innerWidth || document.documentElement.clientWidth,
            h: window.innerHeight || document.documentElement.clientHeight,
            left: 0, top: 0, right: 0, bottom: 0,
        };
        var area = onTv ? U.native.json('safeArea', [], null) : null;
        var dpr = window.devicePixelRatio || 1;
        if (area && area.width > 0 && area.height > 0) {
            v.w = Math.min(v.w || Infinity, area.width / dpr);
            v.h = Math.min(v.h || Infinity, area.height / dpr);
            ['left', 'top', 'right', 'bottom'].forEach(function (k) { v[k] = Math.max(0, (area[k] || 0) / dpr); });
        }
        return v;
    }

    // Phones: page pixels per layout pixel, and the smallest layout css/phone.css is written for. The narrow side of
    // a phone is below 530 page pixels; the smallest TV page is 540 high and tablets start at 600.
    var PHONE_SCALE = 0.6, PHONE_MIN_WIDTH = 1060, PHONE_MIN_HEIGHT = 600, PHONE_BELOW = 530;
    var isTv = onTv && U.native.info().tv === true;

    /**
     * Size of the layout for a visible area of aw × ah pixels. On a phone 1920×1080 would leave 8-pixel texts and
     * bands at the sides, so it gets a smaller layout with the shape of its screen (class «phone»: css/phone.css).
     */
    function layoutFor(v, aw, ah) {
        if (!onTv || isTv || Math.min(v.w, v.h) >= PHONE_BELOW || aw < ah * 1.3) return { w: 1920, h: 1080, phone: false };
        var s = Math.min(PHONE_SCALE, aw / PHONE_MIN_WIDTH, ah / PHONE_MIN_HEIGHT);
        return { w: Math.round(aw / s), h: Math.round(ah / s), phone: true };
    }

    function applyLayout(root, size) {
        if (size.w === ui.width && size.h === ui.height && size.phone === ui.phone) return;
        ui.width = size.w;
        ui.height = size.h;
        ui.phone = size.phone;
        root.classList.toggle('phone', size.phone);
        root.style.width = size.phone ? size.w + 'px' : '';
        root.style.height = size.phone ? size.h + 'px' : '';
        // The lists place their rows by hand: how many fit has changed.
        Array.prototype.forEach.call(root.querySelectorAll('.vlist'), function (el) { if (el._vlist) el._vlist.refresh(); });
    }

    /**
     * Scales the interface (1920×1080, or the layout of a phone) to the visible part of the window and centres it there (tablets are 16:10,
     * phones 20:9: the spare space is split on both sides). It is measured again whenever the window changes size
     * (the window settling in landscape after start, the system bars hiding, split screen on a tablet), except while
     * typing: the on-screen keyboard (and the navigation bar that comes with it) must not make the interface shrink.
     */
    ui.fit = function () {
        var root = document.getElementById('root');
        var v = viewport();
        if (!v.w || !v.h) return;
        if (onTv && fitWidth && Math.abs(v.w - fitWidth) < 1 && typing()) return;
        fitWidth = v.w;
        fitHeight = v.h;
        var aw = Math.max(1, v.w - v.left - v.right), ah = Math.max(1, v.h - v.top - v.bottom);
        var size = layoutFor(v, aw, ah);
        var s = Math.min(aw / size.w, ah / size.h);
        if (!isFinite(s) || s <= 0 || Math.abs(s - 1) < 0.01) s = 1;
        ui.scale = s;
        var x = Math.max(0, Math.round(v.left + (aw - size.w * s) / 2));
        var y = Math.max(0, Math.round(v.top + (ah - size.h * s) / 2));
        fitBottom = Math.max(0, v.h - y - size.h * s);
        root.style.transform = (x || y ? 'translate(' + x + 'px,' + y + 'px) ' : '') + (s === 1 ? '' : 'scale(' + s + ')');
        applyLayout(root, size);
    };

    var refit = 0;
    /** Fits now and once more a moment later: some WebViews report the new size of the window late. */
    function fitSoon() {
        ui.fit();
        clearTimeout(refit);
        refit = setTimeout(ui.fit, 300);
    }

    // ----- Focus -----

    function isVisible(el) {
        return !!el && el.offsetParent !== null && !el.classList.contains('disabled');
    }

    function focusables(root) {
        var all = root.querySelectorAll('.f'), out = [];
        for (var i = 0; i < all.length; i++) if (isVisible(all[i])) out.push(all[i]);
        return out;
    }

    /** Scrolls the containers of the element so that it is fully on screen. */
    function ensureVisible(el) {
        var p = el.parentElement;
        while (p && p !== document.body) {
            var y = p.classList.contains('scroll-y'), x = p.classList.contains('scroll-x');
            if (y || x) {
                var pr = p.getBoundingClientRect(), r = el.getBoundingClientRect();
                var s = ui.scale;
                if (y) {
                    var padY = (+p.getAttribute('data-pad') || 40) * s;
                    if (r.top < pr.top + padY) p.scrollTop -= (pr.top + padY - r.top) / s;
                    else if (r.bottom > pr.bottom - padY) p.scrollTop += (r.bottom - (pr.bottom - padY)) / s;
                }
                if (x) {
                    var padX = (+p.getAttribute('data-pad') || 60) * s;
                    if (r.left < pr.left + padX) p.scrollLeft -= (pr.left + padX - r.left) / s;
                    else if (r.right > pr.right - padX) p.scrollLeft += (r.right - (pr.right - padX)) / s;
                }
            }
            p = p.parentElement;
        }
    }

    ui.focus = function (el) {
        if (!el) return false;
        if (el._vnode && el._vnode.list) { el._vnode.list.focusIndex(el._vnode.index); return true; }
        try { el.focus({ preventScroll: true }); } catch (e) { return false; }
        if (!el._vnode) ensureVisible(el);
        return document.activeElement === el;
    };

    ui.focusFirst = function (root) {
        var current = root.querySelector('.f.current');
        if (isVisible(current) && ui.focus(current)) return true;
        var list = focusables(root);
        return list.length > 0 && ui.focus(list[0]);
    };

    document.addEventListener('focusin', function (e) {
        var el = e.target;
        if (!el || !el.classList || !el.classList.contains('f')) return;
        var group = el.closest('.nav-group');
        if (group) group._lastFocus = el;
        if (!el._vnode) ensureVisible(el);
    });

    function overlap(a1, a2, b1, b2) { return Math.min(a2, b2) - Math.max(a1, b1); }

    /** Nearest focusable element in a direction, by geometry. */
    function nearest(from, dir, root) {
        var c = from.getBoundingClientRect();
        var list = focusables(root);
        var best = null, bestScore = Infinity;
        var eps = 2 * ui.scale;
        for (var i = 0; i < list.length; i++) {
            var el = list[i];
            if (el === from) continue;
            var r = el.getBoundingClientRect();
            var main, cross, ov;
            if (dir === 'left' || dir === 'right') {
                main = dir === 'right' ? r.left - c.right : c.left - r.right;
                ov = overlap(c.top, c.bottom, r.top, r.bottom);
                cross = ov > 0 ? 0 : Math.min(Math.abs(r.top - c.bottom), Math.abs(c.top - r.bottom));
            } else {
                main = dir === 'down' ? r.top - c.bottom : c.top - r.bottom;
                ov = overlap(c.left, c.right, r.left, r.right);
                cross = ov > 0 ? 0 : Math.min(Math.abs(r.left - c.right), Math.abs(c.left - r.right));
            }
            // Only elements that lie entirely beyond the edge of the current one in that direction.
            if (main < -eps) continue;
            if (main < 0) main = 0;
            // Elements in line with the current one win; the rest pay for every pixel they are off to the side.
            var score = main + cross * 3 + (ov > 0 ? 0 : 60 * ui.scale);
            if (ov > 0) {
                // Among aligned ones prefer the one whose near edge/centre is closest.
                var cc = (dir === 'left' || dir === 'right') ? Math.abs((r.top + r.bottom) / 2 - (c.top + c.bottom) / 2)
                    : Math.abs((r.left + r.right) / 2 - (c.left + c.right) / 2);
                score += cc * 0.05;
            }
            if (score < bestScore) { bestScore = score; best = el; }
        }
        return best;
    }

    /** Moves the focus; when it enters another group it goes to that group's current (or last used) element. */
    function move(dir) {
        var top = ui.top();
        if (!top) return false;
        var root = top.el;
        var from = document.activeElement;
        if (!from || !root.contains(from) || !isVisible(from)) return ui.focusFirst(root);

        var vl = from._vnode && from._vnode.list;
        if (vl && vl.move(dir)) return true;

        var target = nearest(from, dir, root);
        if (!target) return false;
        var group = target.closest('.nav-group');
        if (group && !group.contains(from)) {
            if (group._vlist) return group._vlist.focusIndex(group._vlist.index);
            var cur = group.querySelector('.f.current');
            if (isVisible(cur)) target = cur;
            else if (group._lastFocus && group.contains(group._lastFocus) && isVisible(group._lastFocus)) target = group._lastFocus;
        }
        return ui.focus(target);
    }

    ui.move = move;

    // ----- Screens -----

    var stack = [];
    ui.stack = stack;
    ui.top = function () { return stack.length > 0 ? stack[stack.length - 1] : null; };

    function sync() {
        var covered = false, video = false;
        for (var i = stack.length - 1; i >= 0; i--) {
            var s = stack[i];
            s.el.classList.toggle('under', covered);
            if (!covered && s.video) video = true;
            if (!s.overlay) covered = true;
        }
        document.body.classList.toggle('video', video);
        document.documentElement.classList.toggle('video', video);
    }

    /**
     * screen: { el, overlay?, video?, onShow(first)?, onHide()?, onClose()?, onKey(key, event)?, onBack()?, focus()? }
     */
    ui.push = function (screen) {
        var prev = ui.top();
        if (prev) {
            prev.lastFocus = document.activeElement;
            if (prev.onHide) prev.onHide();
        }
        document.getElementById('layers').appendChild(screen.el);
        stack.push(screen);
        sync();
        if (screen.onShow) screen.onShow(true);
        if (!(screen.focus && screen.focus() !== false)) ui.focusFirst(screen.el);
        return screen;
    };

    ui.pop = function (screen) {
        screen = screen || ui.top();
        var i = stack.indexOf(screen);
        if (i < 0) return;
        var wasTop = i === stack.length - 1;
        stack.splice(i, 1);
        if (screen.el.parentNode) screen.el.parentNode.removeChild(screen.el);
        if (screen.onClose) screen.onClose();
        sync();
        var top = ui.top();
        if (!wasTop || !top) return;
        var last = top.lastFocus;
        var vn = last && last._vnode;
        if (top.onShow) top.onShow(false);
        // A list may have rebuilt its rows while refreshing: go back to the same position, not the same element.
        if (vn && top.el.contains(vn.list.el) && isVisible(vn.list.el) && vn.list.focusIndex(Math.min(vn.index, vn.list.index))) return;
        if (!(last && top.el.contains(last) && isVisible(last) && ui.focus(last))) {
            if (!(top.focus && top.focus() !== false)) ui.focusFirst(top.el);
        }
    };

    /** Closes every screen (used when the session changes). */
    ui.reset = function () {
        while (stack.length > 0) {
            var s = stack.pop();
            if (s.el.parentNode) s.el.parentNode.removeChild(s.el);
            if (s.onClose) s.onClose();
        }
        sync();
    };

    // ----- Keys -----

    var KEYS = {
        37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'enter',
        10009: 'back', 27: 'back', 461: 'back',
        10252: 'playpause', 415: 'play', 19: 'pause', 413: 'stop', 412: 'rewind', 417: 'forward',
        427: 'chup', 428: 'chdown', 33: 'chup', 34: 'chdown',
        403: 'red', 404: 'green', 405: 'yellow', 406: 'blue',
        457: 'info', 10073: 'chlist',
        65376: 'imedone', 65385: 'imecancel',
    };

    function keyName(e) {
        if (e.umbraKey) return e.umbraKey;
        var code = e.keyCode;
        if (code >= 48 && code <= 57) return String(code - 48);
        if (code >= 96 && code <= 105) return String(code - 96);
        if (code === 32) return 'playpause';
        if (code === 8) return 'back';
        return KEYS[code] || '';
    }

    function isEditing() {
        var a = document.activeElement;
        return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
    }

    function finishEditing() {
        var input = document.activeElement;
        var field = input.closest('.field');
        input.blur();
        if (U.native) U.native.call('hideKeyboard');
        if (field) ui.focus(field);
    }

    var longTimer = 0, longTarget = null, longFired = false;

    function onKeyDown(e) {
        var key = keyName(e);

        if (isEditing()) {
            // The on-screen keyboard of the TV owns the keys while a text box is being edited.
            var code = e.keyCode;
            // Backspace / Delete erase text here: they are not "Back" (keyCode 8 is Back only outside a text box).
            if (code === 8 || code === 46) return;
            if (key === 'imedone' || key === 'imecancel' || key === 'back' || code === 13 || code === 10009 || code === 27) {
                e.preventDefault();
                finishEditing();
            } else if (code === 38 || code === 40) {
                e.preventDefault();
                finishEditing();
                move(code === 38 ? 'up' : 'down');
            }
            return;
        }
        if (!key) return;

        var top = ui.top();
        if (!top) return;
        e.preventDefault();
        if (top.onKey && top.onKey(key, e) === true) return;

        if (key === 'left' || key === 'right' || key === 'up' || key === 'down') {
            move(key);
        } else if (key === 'chup' || key === 'chdown') {
            var a = document.activeElement;
            if (a && a._vnode && a._vnode.list) a._vnode.list.page(key === 'chup' ? -1 : 1);
        } else if (key === 'enter') {
            var el = document.activeElement;
            if (!el || !top.el.contains(el)) { ui.focusFirst(top.el); return; }
            if (el._onLong) {
                if (e.repeat) return;
                longTarget = el;
                longFired = false;
                clearTimeout(longTimer);
                longTimer = setTimeout(function () {
                    longFired = true;
                    if (longTarget && longTarget._onLong) longTarget._onLong();
                }, 650);
            } else if (!e.repeat) {
                el.click();
            }
        } else if (key === 'back') {
            if (e.repeat) return;
            if (top.onBack) top.onBack();
            else ui.pop(top);
        } else if (key === 'menu') {
            // The menu key of the Fire TV remote does what holding OK does (favourite, lock, remove…).
            var target = document.activeElement;
            if (!e.repeat && target && top.el.contains(target) && target._onLong) target._onLong();
        }
    }

    /** Keys sent by the Android app by name (Back, Menu, media keys). */
    ui.nativeKey = function (name, down, repeat) {
        var fake = { keyCode: name === 'back' ? 27 : 0, umbraKey: name, repeat: !!repeat, preventDefault: function () { } };
        if (down) onKeyDown(fake);
    };

    function onKeyUp(e) {
        if (e.keyCode !== 13 || !longTarget) return;
        clearTimeout(longTimer);
        var el = longTarget;
        longTarget = null;
        if (!longFired && document.activeElement === el) el.click();
    }

    /** Makes holding OK on the element call fn (a short press still clicks). */
    ui.onLong = function (el, fn) {
        el._onLong = fn;
        el.addEventListener('contextmenu', function (e) { e.preventDefault(); fn(); });
    };

    ui.init = function () {
        document.addEventListener('keydown', onKeyDown);
        document.addEventListener('keyup', onKeyUp);
        // Giving the focus to an element makes the browser scroll whatever contains it, also the fixed parts of
        // the layout (Chromium 63 has no focus({ preventScroll })). Only the real scroll areas may move.
        document.addEventListener('scroll', function (e) {
            var t = e.target;
            if (t === document || t === document.documentElement || t === document.body) {
                if (window.pageXOffset || window.pageYOffset) window.scrollTo(0, 0);
                return;
            }
            if (!t.classList || t.classList.contains('scroll-y') || t.classList.contains('scroll-x') || t.classList.contains('vlist')) return;
            // On a phone the side bar and the profiles scroll too when they do not fit (css/phone.css).
            if (ui.phone && /auto|scroll/.test(getComputedStyle(t).overflowY)) return;
            if (t.scrollTop) t.scrollTop = 0;
            if (t.scrollLeft) t.scrollLeft = 0;
        }, true);
        window.addEventListener('resize', fitSoon);
        if (onTv) {
            U.native.on('safearea', fitSoon);
            // What changed while typing (the keyboard closed, the phone turned) is applied when the text box is left.
            document.addEventListener('focusout', function () { setTimeout(ui.fit, 0); });
        }
        fitSoon();
        if (U.native) U.native.on('key', function (k) { ui.nativeKey(k.name, k.down, k.repeat); });
    };

    // ----- Virtual list / grid: only the rows on screen exist in the page -----

    /**
     * opts: { rowHeight, colWidth?, render(item, index) → element, onFocus(item, index)?, onSelect(item, index)?,
     *         onLong(item, index)?, margin? }
     */
    function VList(el, opts) {
        var self = this;
        this.el = el;
        this.opts = opts;
        this.items = [];
        this.index = 0;
        this.nodes = {};
        this.inner = h('div.vlist-inner');
        el.classList.add('vlist');
        el.classList.add('nav-group');
        el.appendChild(this.inner);
        el._vlist = this;
        var pending = false;
        el.addEventListener('scroll', function () {
            if (pending) return;
            pending = true;
            requestAnimationFrame(function () { pending = false; self.update(); });
        });
    }

    VList.prototype.cols = function () {
        if (!this.opts.colWidth) return 1;
        return Math.max(1, Math.floor((this.el.clientWidth || 1200) / this.opts.colWidth));
    };

    VList.prototype.setItems = function (items, index) {
        var hadFocus = this.el.contains(document.activeElement);
        this.items = items || [];
        this.index = Math.max(0, Math.min(this.items.length - 1, index || 0));
        this.drop();
        if (!index) this.el.scrollTop = 0;
        this.reveal(this.index);
        this.update();
        if (hadFocus && this.items.length > 0) this.focusIndex(this.index);
    };

    VList.prototype.drop = function () {
        clear(this.inner);
        this.nodes = {};
    };

    /** Re-creates the rows on screen (after their content changed). */
    VList.prototype.refresh = function () {
        var hadFocus = this.el.contains(document.activeElement);
        this.drop();
        this.update();
        if (hadFocus && this.items.length > 0) this.focusIndex(this.index);
    };

    VList.prototype.update = function () {
        var o = this.opts, n = this.items.length, cols = this.cols();
        var rowH = o.rowHeight;
        var rows = Math.ceil(n / cols);
        this.inner.style.height = (rows * rowH) + 'px';
        var top = this.el.scrollTop, vh = this.el.clientHeight || 1080;
        var first = Math.max(0, Math.floor(top / rowH) - 2) * cols;
        var last = Math.min(n, (Math.ceil((top + vh) / rowH) + 2) * cols);
        var self = this, keys = Object.keys(this.nodes), i;
        for (i = 0; i < keys.length; i++) {
            var k = +keys[i];
            if (k < first || k >= last) {
                // The focused row is kept so the focus is never lost while scrolling with a pointer.
                if (this.nodes[k] === document.activeElement) continue;
                this.inner.removeChild(this.nodes[k]);
                delete this.nodes[k];
            }
        }
        for (i = first; i < last; i++) {
            if (!this.nodes[i]) this.inner.appendChild(this.nodes[i] = this.make(i, cols));
            this.nodes[i].classList.toggle('current', i === self.index);
        }
    };

    VList.prototype.make = function (i, cols) {
        var self = this, o = this.opts, item = this.items[i];
        var node = o.render(item, i);
        node.classList.add('f');
        node.classList.add('vitem');
        node.tabIndex = -1;
        node._vnode = { list: this, index: i };
        node.style.top = (Math.floor(i / cols) * o.rowHeight) + 'px';
        node.style.height = o.rowHeight + 'px';
        if (o.colWidth) {
            node.style.left = ((i % cols) * o.colWidth) + 'px';
            node.style.width = o.colWidth + 'px';
        }
        node.addEventListener('focus', function () {
            var changed = self.index !== i;
            if (changed && self.nodes[self.index]) self.nodes[self.index].classList.remove('current');
            self.index = i;
            node.classList.add('current');
            if (o.onFocus) o.onFocus(item, i);
        });
        node.addEventListener('click', function () {
            if (document.activeElement !== node) self.focusIndex(i);
            if (o.onSelect) o.onSelect(item, i);
        });
        if (o.onLong) ui.onLong(node, function () { o.onLong(item, i); });
        return node;
    };

    /** Scrolls just enough to show the row of the item. */
    VList.prototype.reveal = function (i) {
        var o = this.opts, cols = this.cols();
        var y = Math.floor(i / cols) * o.rowHeight;
        var vh = this.el.clientHeight || 1080;
        var margin = Math.min(o.margin === undefined ? o.rowHeight : o.margin, Math.max(0, (vh - o.rowHeight) / 2));
        var top = this.el.scrollTop;
        if (y < top + margin) this.el.scrollTop = Math.max(0, y - margin);
        else if (y + o.rowHeight > top + vh - margin) this.el.scrollTop = y + o.rowHeight - vh + margin;
    };

    VList.prototype.focusIndex = function (i) {
        if (this.items.length === 0) return false;
        i = Math.max(0, Math.min(this.items.length - 1, i));
        this.reveal(i);
        var old = this.nodes[this.index];
        if (old && i !== this.index) old.classList.remove('current');
        this.index = i;
        this.update();
        var node = this.nodes[i];
        if (!node) return false;
        node.focus({ preventScroll: true });
        return true;
    };

    VList.prototype.move = function (dir) {
        var n = this.items.length, cols = this.cols(), i = this.index, t;
        if (dir === 'up') {
            if (i - cols < 0) return false;
            t = i - cols;
        } else if (dir === 'down') {
            if (i + cols < n) t = i + cols;
            else if (Math.floor(i / cols) < Math.floor((n - 1) / cols)) t = n - 1;
            else return false;
        } else if (dir === 'left') {
            if (i % cols === 0) return false;
            t = i - 1;
        } else {
            if (i % cols === cols - 1 || i === n - 1) return false;
            t = i + 1;
        }
        return this.focusIndex(t);
    };

    VList.prototype.page = function (sign) {
        var rows = Math.max(1, Math.floor((this.el.clientHeight || 1080) / this.opts.rowHeight) - 1);
        this.focusIndex(this.index + sign * rows * this.cols());
    };

    VList.prototype.current = function () { return this.items[this.index]; };

    ui.VList = VList;

    // ----- On-screen keyboard (Android): the text box being typed in stays above it -----

    var keyboardCovers = 0;   // height of the keyboard, in layout pixels (of ui.height)
    var lifted = 0;

    function liftAboveKeyboard() {
        var layers = document.getElementById('layers');
        if (!layers) return;
        var shift = 0;
        var a = document.activeElement;
        if (keyboardCovers > 0 && a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) {
            // Measured from the layer itself, so that a lift still moving does not count.
            var box = (a.closest('.field') || a).getBoundingClientRect(), base = layers.getBoundingClientRect().top;
            var top = (box.top - base) / ui.scale, bottom = (box.bottom - base) / ui.scale;
            var limit = ui.height - keyboardCovers - 32;
            // Just enough to show the whole box, never above the top of the screen.
            if (bottom > limit) shift = Math.max(0, Math.min(bottom - limit, top - 24));
        }
        if (shift === lifted) return;
        lifted = shift;
        layers.style.transform = shift ? 'translateY(' + (-shift) + 'px)' : '';
    }

    if (U.native && U.native.available) {
        U.native.on('ime', function (e) {
            var fraction = e && e.fraction > 0 ? e.fraction : 0;
            // The keyboard is measured from the bottom of the window; the interface ends fitBottom above it.
            keyboardCovers = fraction > 0 ? Math.max(0, fraction * fitHeight - fitBottom) / ui.scale : 0;
            liftAboveKeyboard();
        });
        document.addEventListener('focusin', function () { setTimeout(liftAboveKeyboard, 0); });
        document.addEventListener('focusout', function () { setTimeout(liftAboveKeyboard, 0); });
    }

    // ----- Text fields -----

    /**
     * A text box that is entered with OK (which opens the TV keyboard) and left with Done / Back.
     * opts: { label?, value?, placeholder?, password?, icon?, onInput(value)? }
     */
    ui.field = function (opts) {
        var input = h('input', {
            type: opts.password ? 'password' : 'text',
            value: opts.value || '',
            placeholder: opts.placeholder || '',
            tabIndex: -1,
            autocomplete: 'off',
            autocapitalize: 'off',
            spellcheck: false,
        });
        var el = h('div.field.f', { tabIndex: -1 },
            opts.icon ? ui.icon(opts.icon) : null,
            h('div.field-body', opts.label ? h('label', { text: opts.label }) : null, input));
        el.addEventListener('click', function () {
            input.focus();
            if (U.native) U.native.call('showKeyboard');
            try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) { /* not a text type */ }
        });
        input.addEventListener('focus', function () { el.classList.add('editing'); });
        input.addEventListener('blur', function () { el.classList.remove('editing'); });
        if (opts.onInput) input.addEventListener('input', function () { opts.onInput(input.value); });
        return {
            el: el,
            input: input,
            get value() { return input.value; },
            set value(v) { input.value = v; },
        };
    };

    // ----- Toast -----

    var toastTimer = 0;

    ui.toast = function (text) {
        var el = document.getElementById('toast');
        el.textContent = text;
        el.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
    };

    // ----- Dialogs -----

    function sheet(title, message, body, focusEl) {
        var el = h('div.sheet-layer', h('div.sheet',
            h('div.sheet-title', { text: title }),
            message ? h('div.sheet-message', { text: message }) : null,
            body));
        return { el: el, overlay: true, focus: focusEl ? function () { return ui.focus(focusEl()); } : null };
    }

    ui.confirm = function (title, message, okLabel, cancelLabel) {
        return new Promise(function (resolve) {
            var screen;
            var done = function (v) { ui.pop(screen); resolve(v); };
            var ok = ui.button(okLabel || T('Aceptar'), null, function () { done(true); }, 'primary');
            var cancel = ui.button(cancelLabel || T('Cancelar'), null, function () { done(false); });
            screen = sheet(title, message, h('div.sheet-actions', cancel, ok), function () { return ok; });
            screen.onBack = function () { done(false); };
            ui.push(screen);
        });
    };

    ui.alert = function (title, message) {
        return new Promise(function (resolve) {
            var screen;
            var done = function () { ui.pop(screen); resolve(); };
            var ok = ui.button(T('Entendido'), null, done, 'primary');
            screen = sheet(title, message, h('div.sheet-actions', ok), function () { return ok; });
            screen.onBack = done;
            ui.push(screen);
        });
    };

    /**
     * A dialog with several buttons. actions: [{ label, value, primary? }], left to right; resolves with the value of
     * the button pressed, or undefined with Back. body: something to show between the message and the buttons.
     */
    ui.ask = function (title, message, actions, body) {
        return new Promise(function (resolve) {
            var screen, main = null;
            var done = function (v) { ui.pop(screen); resolve(v); };
            var buttons = actions.map(function (a) {
                var b = ui.button(a.label, null, function () { done(a.value); }, a.primary ? 'primary' : null);
                if (a.primary || !main) main = a.primary ? b : (main || b);
                return b;
            });
            screen = sheet(title, message, [body || null, h('div.sheet-actions', buttons)], function () { return main; });
            screen.onBack = function () { done(undefined); };
            ui.push(screen);
        });
    };

    /**
     * Markdown as GitHub writes release notes (headings, bullets with their levels, paragraphs, **bold**, `code`,
     * [links](…)), shown as plain text blocks. Links show only their text: nothing in the notes can be opened. Each
     * block takes the focus, so the arrows of the remote scroll through them.
     */
    ui.markdown = function (md) {
        var inline = function (el, text) {
            String(text).split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]*\))/).forEach(function (part) {
                if (!part) return;
                var m;
                if ((m = /^\*\*([^*]+)\*\*$/.exec(part))) el.appendChild(h('b', { text: m[1] }));
                else if ((m = /^`([^`]+)`$/.exec(part))) el.appendChild(h('span.md-code', { text: m[1] }));
                else if ((m = /^\[([^\]]+)\]\([^)]*\)$/.exec(part))) el.appendChild(document.createTextNode(m[1]));
                else el.appendChild(document.createTextNode(part.replace(/(^|\s)_([^_]+)_(?=\s|$|[.,;:])/g, '$1$2')));
            });
            return el;
        };
        var out = [], para = null;
        String(md || '').replace(/\r/g, '').split('\n').forEach(function (line) {
            var m;
            if (!line.trim()) { para = null; return; }
            if ((m = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line))) {
                para = null;
                out.push(inline(h('div.md.md-h.f', { tabIndex: -1 }), m[1]));
            } else if ((m = /^(\s*)[-*+]\s+(.*)$/.exec(line))) {
                para = null;
                var level = Math.min(3, Math.floor(m[1].replace(/\t/g, '  ').length / 2));
                out.push(inline(h('div.md.md-li.f.md-l' + level, { tabIndex: -1 }), m[2]));
            } else if (para) {
                inline(para, ' ' + line.trim());   // the same paragraph goes on
            } else {
                para = inline(h('div.md.md-p.f', { tabIndex: -1 }), line.trim());
                out.push(para);
            }
        });
        return out;
    };

    /** options: [{ label, value, checked?, note? }] → resolves with the chosen value, or undefined when cancelled. */
    ui.choose = function (title, options) {
        return new Promise(function (resolve) {
            var screen;
            var done = function (v) { ui.pop(screen); resolve(v); };
            var first = null;
            var rows = options.map(function (o) {
                var row = h('div.choice.f' + (o.checked ? '.current' : ''), { tabIndex: -1, onclick: function () { done(o.value); } },
                    h('span.choice-check', o.checked ? ui.icon('check') : null),
                    h('span.choice-label', { text: o.label }),
                    o.note ? h('span.choice-note', { text: o.note }) : null);
                if (o.checked || !first) first = o.checked ? row : (first || row);
                return row;
            });
            screen = sheet(title, '', h('div.choices.scroll-y.nav-group', rows), function () { return first; });
            screen.onBack = function () { done(undefined); };
            ui.push(screen);
        });
    };

    /** Numeric keypad for the parental PIN; the number keys of the remote also work. Resolves with the PIN or null. */
    ui.askPin = function (title, message) {
        return new Promise(function (resolve) {
            var screen, value = '';
            var dots = h('div.pin-dots');
            var paint = function () {
                clear(dots);
                for (var i = 0; i < Math.max(4, value.length); i++) dots.appendChild(h('span' + (i < value.length ? '.on' : '')));
            };
            var done = function (v) { ui.pop(screen); resolve(v); };
            var type = function (d) { if (value.length < 12) { value += d; paint(); } };
            var erase = function () { value = value.slice(0, -1); paint(); };
            var accept = function () { if (value.length > 0) done(value); };
            var keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'].map(function (k) {
                if (k === 'del') return h('div.pin-key.f', { tabIndex: -1, onclick: erase }, ui.icon('back'));
                if (k === 'ok') return h('div.pin-key.f.primary', { tabIndex: -1, onclick: accept }, ui.icon('check'));
                return h('div.pin-key.f', { tabIndex: -1, text: k, onclick: function () { type(k); } });
            });
            paint();
            screen = sheet(title, message, h('div.pin', dots, h('div.pin-pad', keys)), function () { return keys[4]; });
            screen.onKey = function (key) {
                if (/^[0-9]$/.test(key)) { type(key); return true; }
                return false;
            };
            screen.onBack = function () { done(null); };
            ui.push(screen);
        });
    };

    /** Asks for the parental PIN and tells whether it was right. */
    ui.checkPin = async function (title, message) {
        var pin = await ui.askPin(title, message || '');
        if (pin === null) return false;
        if (pin === U.state.settings.parentalPin) return true;
        await ui.alert(T('PIN incorrecto'), T('El PIN que has escrito no es correcto.'));
        return false;
    };

    /** True when the category can be opened (not locked, already unlocked, or the PIN was entered now). */
    ui.tryUnlock = async function (category) {
        var S = U.state;
        if (!S.isHiddenCat(category)) return true;
        if (!(await ui.checkPin(T('«{0}» está bloqueada', category.name), T('Introduce el PIN de control parental para entrar.')))) return false;
        S.unlock(category);
        return true;
    };

    /** Locks the category, or unlocks it after asking for the PIN. */
    ui.toggleLock = async function (category) {
        var S = U.state;
        if (S.isLocked(category)) {
            if (await ui.checkPin(T('Desbloquear «{0}»', category.name), T('Introduce el PIN de control parental.'))) {
                S.setLocked(category, false);
            }
        } else {
            S.setLocked(category, true);
            ui.toast(T('«{0}» bloqueada con PIN', category.name));
        }
    };

    ui.exitApp = function () {
        if (U.native && U.native.available) { U.native.call('exit'); return; }
        try { tizen.application.getCurrentApplication().exit(); } catch (e) { window.close(); }
    };
})();
