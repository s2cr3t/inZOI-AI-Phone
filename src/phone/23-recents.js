    // App sessions belong to this character and this phone session, not to saved game data.
    var recentSessions = {}, recentOrder = [];
    var recentSwitchOrder = null;
    var recentsVisible = false, recentsPending = null, recentsSkipCapture = false;
    var recentsAnimating = false, recentsOpening = false, recentsHero = null, recentsEntry = false;
    var recentsLayer = null, recentsDeck = null, recentsDiscard = '';
    var recentCards = [], recentIndex = 0, recentDrag = null, recentMotion = 0, recentIgnoreTap = 0;
    var recentOffsetX = 0, recentOffsetY = 0, recentRaised = '';

    function recentBounds(n) {
        var r = n.getBoundingClientRect(), root = wf.root.getBoundingClientRect();
        var scale = root.width / wf.root.offsetWidth || 1;
        return { x: (r.left - root.left) / scale - wf.root.clientLeft,
            y: (r.top - root.top) / scale - wf.root.clientTop, w: r.width / scale, h: r.height / scale };
    }

    function recentWindowBounds(entry) {
        var r = recentBounds(wf.content), head = entry ? entry.win.headH * entry.frame.s : headHeight();
        r.y -= head; r.h += head;
        return r;
    }

    function recentMakeHero(session, bounds, radius) {
        var hero = node('div', 'ph-recent-hero'), copy = session.shot.node.cloneNode(true);
        hero.style.cssText = 'position:absolute;left:0;top:0;z-index:22;overflow:hidden;pointer-events:none;';
        hero.style.width = session.shot.width + 'px'; hero.style.height = session.shot.height + 'px';
        copy.style.left = '0px'; copy.style.top = '0px'; setTransform(copy, '');
        hero.appendChild(copy); wf.root.appendChild(hero);
        var live = [session.shot.node].concat(Array.prototype.slice.call(session.shot.node.querySelectorAll('*')));
        var clones = [copy].concat(Array.prototype.slice.call(copy.querySelectorAll('*')));
        for (var i = 0; i < clones.length; i++) { clones[i].scrollTop = live[i].scrollTop; clones[i].scrollLeft = live[i].scrollLeft; }
        recentsHero = { node: hero, width: session.shot.width };
        recentPaintHero(bounds, radius === undefined ? 27 : radius);
        return recentsHero;
    }

    function recentPaintHero(r, radius) {
        if (!recentsHero) return;
        var scale = r.w / recentsHero.width;
        setOrigin(recentsHero.node, '0 0');
        setTransform(recentsHero.node, 'translate(' + r.x + 'px,' + r.y + 'px) scale(' + scale + ')');
        recentsHero.node.style.borderRadius = (radius / scale) + 'px';
    }

    function recentRectBetween(a, b, p) {
        return { x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), w: lerp(a.w, b.w, p), h: lerp(a.h, b.h, p) };
    }

    function recentAnimate(ms, paint, done) {
        var token = ++recentMotion, began = Date.now();
        function step() {
            if (token !== recentMotion) return;
            var elapsed = Date.now() - began;
            paint(elapsed >= ms ? 1 : springAt(elapsed / 1000, 0.36, 0.88));
            if (elapsed < ms) nextFrame(step); else if (done) done();
        }
        step();
    }

    function recentChrome(p) {
        recentsLayer.style.backgroundColor = 'rgba(14,18,28,' + (0.58 * clamp01(p)) + ')';
        recentsLayer.style.backgroundImage = 'none';
        var top = recentsLayer.querySelector('.ph-recents-top'), hint = recentsLayer.querySelector('.ph-recents-hint');
        if (top) top.style.opacity = String(clamp01(p));
        if (hint) hint.style.opacity = String(clamp01(p));
    }

    function recentRemoveHero() {
        if (recentsHero && recentsHero.node.parentNode) recentsHero.node.parentNode.removeChild(recentsHero.node);
        recentsHero = null;
    }

    function recentFieldKey(n) {
        return [n.tagName, n.id, n.type || '', n.className, n.getAttribute('placeholder') || '',
            n.parentNode ? n.parentNode.textContent.slice(0, 120) : ''].join('|');
    }

    function recentSnapshot() {
        var w = wf.content.offsetWidth, h = wf.content.offsetHeight, head = headHeight();
        var shot = node('div', 'ph-recent-snapshot');
        shot.style.width = w + 'px'; shot.style.height = (h + head) + 'px';
        paintWallpaper(shot, wf.content.offsetLeft, wf.content.offsetTop - head);
        if (appOfScreen(current) === 'dreamcar') shot.style.background = '#0b0b0d';
        if (appOfScreen(current) === 'news') shot.style.background = '#f3efe5';
        var pairs = [];
        function clone(n) {
            var copy = n.cloneNode(true);
            var from = [n].concat(Array.prototype.slice.call(n.querySelectorAll('*')));
            var to = [copy].concat(Array.prototype.slice.call(copy.querySelectorAll('*')));
            for (var i = 0; i < to.length; i++) {
                var a = from[i], b = to[i];
                b.removeAttribute('id'); b.removeAttribute('autofocus'); b.setAttribute('tabindex', '-1');
                if (textField(b)) {
                    b.value = a.type === 'password' ? '' : a.value;
                    if (a.type === 'password') b.removeAttribute('value');
                    b.disabled = true;
                }
                if (b.tagName === 'VIDEO' || b.tagName === 'AUDIO' || b.tagName === 'IFRAME') {
                    b.removeAttribute('src'); b.removeAttribute('autoplay');
                    while (b.firstChild) b.removeChild(b.firstChild);
                }
                if (a.scrollTop || a.scrollLeft) pairs.push({ node: b, top: a.scrollTop, left: a.scrollLeft });
            }
            stopMotion(copy);
            return copy;
        }
        if (head) {
            var bar = clone(el.head);
            bar.style.cssText = 'position:absolute;left:0;top:0;width:100%;padding:0 16px 4px;box-sizing:border-box;';
            shot.appendChild(bar);
        }
        var box = node('div', 'ph-recent-content');
        box.style.cssText = 'position:absolute;left:0;top:' + head + 'px;width:100%;height:' + h + 'px;padding:0 16px 8px;box-sizing:border-box;overflow:hidden;';
        var page = clone(el.screen);
        if (hasClass(wf.content, 'sms-open')) {
            box.style.display = 'flex'; box.style.flexDirection = 'column';
            page.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;';
        }
        box.appendChild(page); shot.appendChild(box);
        pairs.push({ node: box, top: wf.content.scrollTop, left: 0 });
        return { node: shot, width: w, height: h + head, scrolls: pairs };
    }

    function recentsCapture(from, to) {
        if (recentsSkipCapture) { recentsSkipCapture = false; return; }
        var id = appOfScreen(from);
        if (recentsDiscard === id) { recentsDiscard = ''; return; }
        if (!id || playedYoung || (to && id === appOfScreen(to)) || shownScreenId !== from || !el.screen.firstChild) return;
        var fields = el.screen.querySelectorAll('input, textarea'), values = [], scrolls = [];
        for (var i = 0; i < fields.length; i++) {
            var f = fields[i];
            if (f.type !== 'password' && f.type !== 'file' && f.type !== 'hidden') values.push({ index: i, key: recentFieldKey(f), value: f.value });
        }
        var all = el.screen.querySelectorAll('*');
        for (var j = 0; j < all.length; j++) {
            if (all[j].scrollTop || all[j].scrollLeft) scrolls.push({ index: j, id: all[j].id, cls: all[j].className, top: all[j].scrollTop, left: all[j].scrollLeft });
        }
        recentSessions[id] = { app: id, screen: from, played: playedId, state: recentsStateCapture(from),
            fields: values, scrolls: scrolls, scroll: wf.content.scrollTop, shot: recentSnapshot() };
        recentOrder = recentOrder.filter(function (x) { return x !== id; }); recentOrder.unshift(id);
    }

    function recentsRestorePending(screenId) {
        var s = recentsPending;
        if (s && s.screen === screenId && s.played === playedId) recentsStateRestore(screenId, s.state);
    }

    function recentsHydrate(screenId) {
        var s = recentsPending;
        if (!s || s.screen !== screenId || s.played !== playedId) return;
        recentsPending = null;
        var fields = el.screen.querySelectorAll('input, textarea');
        s.fields.forEach(function (f) {
            var target = fields[f.index];
            if (!target || recentFieldKey(target) !== f.key || target.type === 'password') return;
            target.value = f.value;
            var e = document.createEvent('Event'); e.initEvent('input', true, false); target.dispatchEvent(e);
        });
        var seq = openSeq;
        function restoreScroll() {
            if (current !== screenId || openSeq !== seq || recentsVisible) return;
            wf.content.scrollTop = s.scroll;
            var all = el.screen.querySelectorAll('*');
            s.scrolls.forEach(function (p) {
                var n = p.id ? document.getElementById(p.id) : all[p.index];
                if (n && el.screen.contains(n) && n.className === p.cls) { n.scrollTop = p.top; n.scrollLeft = p.left; }
            });
        }
        restoreScroll(); nextFrame(restoreScroll); setTimeout(restoreScroll, 160);
    }

    function recentsDrop(id) {
        recentSwitchOrder = null;
        delete recentSessions[id]; recentOrder = recentOrder.filter(function (x) { return x !== id; });
        if (recentsPending && recentsPending.app === id) recentsPending = null;
        if (id === 'booklet' && bkMusic && bkMusic.scope === 'phone') bkMusicStop('app closed');
        if (appOfScreen(current) === id) recentsDiscard = id;
        if (recentsVisible) {
            var old = {}, removed = null;
            recentCards.forEach(function (c) { if (c.id === id) removed = c; else if (c.place) old[c.id] = c.place; });
            if (!removed || !removed.place || !recentOrder.length) { recentsDraw(); return; }
            if (removed.node.parentNode) removed.node.parentNode.removeChild(removed.node);
            recentCards = recentCards.filter(function (c) { return c.id !== id; });
            recentIndex = Math.min(recentIndex, recentOrder.length - 1);
            recentLayout(0, 0, ''); recentsAnimating = true;
            recentAnimate(360, function (p) {
                recentCards.forEach(function (c) {
                    var from = old[c.id] || c.place;
                    setTransform(c.node, 'translate(' + lerp(from.x, c.place.x, p) + 'px,0px) scale(' + lerp(from.s, c.place.s, p) + ')');
                });
            }, function () { recentsAnimating = false; recentLayout(0, 0, ''); });
        }
    }

    function recentsClear() {
        recentsHide(); recentSessions = {}; recentOrder = []; recentSwitchOrder = null; recentsPending = null; recentsDiscard = ''; recentsSkipCapture = false;
    }

    function recentsHide() {
        if (recentsEntry) { recentsEntry = false; swipeClear(); }
        recentsVisible = false; recentsAnimating = false; recentDrag = null; recentMotion++;
        recentRemoveHero();
        if (recentsLayer) { recentsLayer.style.display = 'none'; recentsLayer.style.pointerEvents = ''; }
        wf.root.classList.remove('recents-open');
    }

    function recentsResume(id, keepSwitchOrder) {
        var s = recentSessions[id];
        if (!s || s.played !== playedId || !appInstalled(id) || !screens[s.screen]) return;
        var card = null;
        if (recentsVisible && !recentsAnimating) recentCards.forEach(function (c) { if (c.id === id) card = c; });
        var preview = card && card.node.querySelector('.ph-recent-preview');
        var from = preview ? recentBounds(preview) : null;
        var to = preview ? recentWindowBounds() : null;
        if (preview) {
            recentMakeHero(s, from); preview.style.visibility = 'hidden';
            recentsVisible = false; recentsAnimating = true; recentsLayer.style.pointerEvents = 'none';
        } else recentsHide();
        if (!keepSwitchOrder) recentSwitchOrder = null;
        homeEditStop();
        if (current === s.screen) refresh();
        else {
            recentsCapture(current, s.screen); recentsSkipCapture = true;
            recentsPending = s; recentsOpening = true;
            try { openNow(s.screen, null); } finally { recentsOpening = false; }
        }
        if (!preview) return;
        var began = Date.now(), seq = openSeq;
        recentAnimate(520, function (p) {
            recentPaintHero(recentRectBetween(from, to, p), lerp(27, 0, clamp01(p)));
            recentChrome(1 - p);
            recentCards.forEach(function (c) { c.node.style.opacity = String(1 - clamp01(p)); });
        }, function () {
            function reveal() {
                if (!recentsAnimating || current !== s.screen || openSeq !== seq) return;
                if (recentsPending && Date.now() - began < 4000) { setTimeout(reveal, 30); return; }
                recentsHide();
            }
            reveal();
        });
    }

    function recentsHome() { recentsHide(); open('home'); }

    function recentsSwitch(direction) {
        recentsCapture(current, 'home');
        if (!recentSwitchOrder) recentSwitchOrder = recentOrder.slice();
        recentSwitchOrder = recentSwitchOrder.filter(function (id) {
            return recentSessions[id] && recentSessions[id].played === playedId && appInstalled(id);
        });
        var index = recentSwitchOrder.indexOf(appOfScreen(current));
        var next = index < 0 ? 0 : index + direction;
        if (next >= 0 && next < recentSwitchOrder.length) recentsResume(recentSwitchOrder[next], true);
    }

    function recentsShow(capture, entry) {
        if (playedYoung || transition || dcCurtain || txCurtain || mmCurtain || flCurtain || nwCurtain || oaCurtain) return;
        var from = entry ? recentWindowBounds(entry) : null;
        if (capture !== false) recentsCapture(current, 'home');
        recentSwitchOrder = null;
        releaseTextFocus(el.screen, false); voiceSuspend();
        if (!recentsLayer) {
            recentsLayer = node('div', 'ph-recents'); recentsLayer.setAttribute('role', 'dialog');
            recentsLayer.setAttribute('aria-label', L('Recent Apps')); wf.root.appendChild(recentsLayer);
        }
        recentsVisible = true; recentsLayer.style.display = 'flex'; recentsLayer.style.visibility = entry ? 'hidden' : '';
        var active = appOfScreen(current), session = recentSessions[active];
        if (entry && session) recentMakeHero(session, from, entry.frame.r * entry.frame.s);
        if (!entry) wf.root.classList.add('recents-open');
        recentsAnimating = !!entry; recentsEntry = !!entry;
        recentIndex = 0;
        recentsDraw(entry ? function () {
            var card = null;
            recentCards.forEach(function (c) { if (c.id === active) card = c; });
            var preview = card && card.node.querySelector('.ph-recent-preview');
            var to = preview ? recentBounds(preview) : null;
            if (preview) preview.style.visibility = 'hidden';
            wf.root.classList.add('recents-open'); recentsLayer.style.visibility = '';
            recentAnimate(480, function (p) {
                recentChrome(p);
                if (to) recentPaintHero(recentRectBetween(from, to, p), lerp(entry.frame.r * entry.frame.s, 27, clamp01(p)));
                recentCards.forEach(function (c) {
                    c.node.style.opacity = String(clamp01(p));
                    if (c.id !== active) setTransform(c.node, 'translate(' + (c.place.x + 70 * (1 - p)) + 'px,0px) scale(' + c.place.s + ')');
                });
            }, function () {
                if (preview) preview.style.visibility = '';
                recentRemoveHero(); recentsAnimating = false; recentsEntry = false; swipeClear(); recentLayout(0, 0, '');
            });
        } : null);
    }

    function recentsDraw(placed) {
        recentMotion++; recentDrag = null;
        clear(recentsLayer); recentCards = [];
        recentOrder = recentOrder.filter(function (id) { return recentSessions[id] && recentSessions[id].played === playedId && appInstalled(id); });
        recentIndex = Math.max(0, Math.min(recentIndex, recentOrder.length - 1));
        var top = recentsLayer.appendChild(node('div', 'ph-recents-top'));
        top.appendChild(node('span', '', L('Recent Apps')));
        onTap(top.appendChild(node('button', 'ph-recents-home', L('Home Screen'))), function (e) { e.stopPropagation(); recentsHome(); });
        recentsDeck = recentsLayer.appendChild(node('div', 'ph-recents-deck'));
        if (!recentOrder.length) recentsDeck.appendChild(node('div', 'ph-recents-empty', L('No background apps. Open an app to keep it here.')));
        recentOrder.forEach(function (id) {
            var session = recentSessions[id], app = appRegistry[id];
            var card = recentsDeck.appendChild(node('div', 'ph-recent-card'));
            card.setAttribute('role', 'button'); card.setAttribute('aria-label', L('Return to {app}', { app: L(app.label) }));
            var label = card.appendChild(node('div', 'ph-recent-label'));
            label.appendChild(node('div', 'ph-icon ' + app.cls)).appendChild(appGlyph(id));
            label.appendChild(node('span', '', L(app.label)));
            card.appendChild(node('div', 'ph-recent-preview')).appendChild(session.shot.node);
            var close = card.appendChild(node('button', 'ph-recent-close', '×'));
            close.setAttribute('aria-label', L('Close {app}', { app: L(app.label) }));
            close.addEventListener('mousedown', function (e) { e.stopPropagation(); });
            onTap(close, function (e) { e.stopPropagation(); recentDismiss(id, 0); });
            card.addEventListener('mousedown', function (e) { recentStart(e, id); });
            onTap(card, function (e) { e.stopPropagation(); if (!recentsAnimating && Date.now() >= recentIgnoreTap) recentsResume(id); });
            recentCards.push({ id: id, node: card, shot: session.shot });
        });
        recentsLayer.appendChild(node('div', 'ph-recents-hint', L('Swipe sideways to switch · Swipe a card up to close')));
        var deck = recentsDeck;
        function place(tries) {
            if (!recentsVisible || recentsDeck !== deck) return;
            if (!recentLayout(0, 0, '') && tries < 30) { nextFrame(function () { place(tries + 1); }); return; }
            if (!placed) return;
            nextFrame(function () {
                if (!recentsVisible || recentsDeck !== deck) return;
                var ready = !recentCards.length || recentCards[0].node.querySelector('.ph-recent-preview').offsetWidth;
                if (!ready && tries < 30) place(tries + 1); else placed();
            });
        }
        nextFrame(function () { place(0); });
    }

    function recentLayout(dx, dy, raised) {
        if (!recentsDeck || !recentsDeck.clientWidth || !recentsDeck.clientHeight) return false;
        recentOffsetX = dx; recentOffsetY = dy; recentRaised = raised;
        var w = recentsDeck.clientWidth, h = recentsDeck.clientHeight, cardW = Math.round(w * 0.78);
        recentCards.forEach(function (c, i) {
            var sh = c.shot, scale = Math.min(cardW / sh.width, Math.max(60, h - 70) / sh.height);
            var pw = Math.round(sh.width * scale), ph = Math.round(sh.height * scale);
            c.node.style.width = pw + 'px'; c.node.style.height = (ph + 46) + 'px';
            c.node.style.left = Math.round((w - pw) / 2) + 'px'; c.node.style.top = Math.round((h - ph - 46) / 2) + 'px';
            var x = (i - recentIndex) * (cardW + 18) + dx, y = raised === c.id ? Math.min(0, dy) : 0;
            var shrink = 1 - Math.min(0.06, Math.abs(x / Math.max(1, w)) * 0.06);
            c.place = { x: x, s: shrink };
            setOrigin(c.node, '50% 50%');
            setTransform(c.node, 'translate(' + x + 'px,' + y + 'px) scale(' + shrink + ')');
            c.node.style.opacity = String(Math.max(0.25, 1 + y / Math.max(1, h)));
            setOrigin(sh.node, '0 0'); setTransform(sh.node, 'scale(' + scale + ')');
            sh.scrolls.forEach(function (s) { s.node.scrollTop = s.top; s.node.scrollLeft = s.left; });
        });
        return true;
    }

    function recentStart(e, id) {
        if (e.button || !recentsVisible || recentsAnimating) return;
        e.preventDefault(); e.stopPropagation(); recentMotion++;
        recentDrag = { id: id, x: e.clientX, y: e.clientY, dx: recentOffsetX, dy: recentRaised === id ? recentOffsetY : 0,
            baseX: recentOffsetX, baseY: recentRaised === id ? recentOffsetY : 0, axis: '', press: pressStart(e) };
    }

    function recentDismiss(id, from) {
        if (recentsAnimating || !recentsVisible) return;
        recentsAnimating = true;
        recentAnimate(300, function (p) { recentLayout(0, lerp(from, -recentsDeck.clientHeight - 100, p), id); }, function () {
            recentsAnimating = false; recentsDrop(id);
        });
    }

    function recentEnd(cancel) {
        var d = recentDrag;
        if (!d) return;
        recentDrag = null;
        if (!d.axis) return;
        recentIgnoreTap = Date.now() + 500;
        if (!cancel && d.axis === 'y' && d.dy < -75) { recentDismiss(d.id, d.dy); return; }
        var old = recentIndex;
        if (!cancel && d.axis === 'x' && Math.abs(d.dx) > 45) recentIndex = Math.max(0, Math.min(recentOrder.length - 1, recentIndex + (d.dx < 0 ? 1 : -1)));
        var x = (d.axis === 'x' ? d.dx : 0) + (recentIndex - old) * (Math.round(recentsDeck.clientWidth * 0.78) + 18);
        var y = d.axis === 'y' ? d.dy : 0;
        recentAnimate(420, function (p) { recentLayout(x * (1 - p), y * (1 - p), d.id); });
    }

    document.addEventListener('mousemove', function (e) {
        var d = recentDrag;
        if (!d) return;
        if (pressLost(e, d.press)) { recentEnd(true); return; }
        var dx = e.clientX - d.x, dy = e.clientY - d.y;
        d.dx = d.baseX + dx; d.dy = d.baseY + dy;
        if (!d.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 8) d.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (!d.axis) return;
        recentIgnoreTap = Date.now() + 500;
        recentLayout(d.axis === 'x' ? d.dx : 0, d.axis === 'y' ? d.dy : 0, d.id);
    });
    document.addEventListener('mouseup', function () { recentEnd(false); });
    document.addEventListener('mouseout', function (e) { if (recentDrag && outsidePhone(e.clientX, e.clientY)) recentEnd(true); });
    window.addEventListener('blur', function () { recentEnd(true); });
    window.addEventListener('resize', function () { if (recentsVisible) recentLayout(0, 0, ''); });
