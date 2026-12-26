    // Bottom-bar switching moves two read-only pages with the pointer; the real app opens only
    // after the target page has settled, and stays covered until its restored view is laid out.
    var recentQuickSwitch = null;
    var QUICK_SWITCH_GAP = 16;
    var QUICK_SWITCH_SPRING = { response: 0.34, damping: 0.9, ms: 440 };

    function recentQuickRemove(q) {
        if (recentQuickSwitch !== q) return;
        recentQuickSwitch = null;
        if (q.layer.parentNode) q.layer.parentNode.removeChild(q.layer);
        q.hidden.forEach(function (s) { if (s.node.style.visibility === 'hidden') s.node.style.visibility = s.visibility; });
    }

    function recentQuickClone(q, shot) {
        var page = node('div', 'ph-quick-page'), copy = shot.node.cloneNode(true);
        page.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden;pointer-events:none;';
        copy.style.position = 'absolute'; copy.style.left = '0'; copy.style.top = '0';
        copy.style.width = shot.width + 'px'; copy.style.height = shot.height + 'px'; copy.style.opacity = '1';
        setOrigin(copy, '0 0'); setTransform(copy, 'scale(' + q.width / shot.width + ',' + q.height / shot.height + ')');
        var from = [shot.node].concat(Array.prototype.slice.call(shot.node.querySelectorAll('*')));
        var to = [copy].concat(Array.prototype.slice.call(copy.querySelectorAll('*')));
        to.forEach(function (n) { n.style.pointerEvents = 'none'; n.removeAttribute('id'); n.setAttribute('tabindex', '-1'); });
        var scrolls = [];
        (shot.scrolls || []).forEach(function (s) {
            var i = from.indexOf(s.node);
            if (i >= 0 && to[i]) scrolls.push({ node: to[i], top: s.top, left: s.left });
        });
        page.appendChild(copy); q.layer.appendChild(page);
        return { node: page, scrolls: scrolls };
    }

    function recentQuickTarget(q, direction) {
        var index = q.index < 0 ? 0 : q.index + direction;
        var id = recentSwitchOrder && recentSwitchOrder[index], s = id && recentSessions[id];
        return s && s.played === q.played && appInstalled(id) && screens[s.screen] && s.shot &&
            s.shot.width > 0 && s.shot.height > 0 ? s : null;
    }

    function recentQuickPaint(q, x) {
        q.position = x;
        var radius = Math.round(26 * Math.sin(Math.PI * Math.min(1, Math.abs(x) / q.distance)));
        setTransform(q.front.node, 'translateX(' + x + 'px)');
        q.front.node.style.borderRadius = radius + 'px';
        if (q.back) {
            setTransform(q.back.node, 'translateX(' + (x + q.direction * q.distance) + 'px)');
            q.back.node.style.borderRadius = radius + 'px';
        }
        [q.front, q.back].forEach(function (page) {
            if (page) page.scrolls.forEach(function (s) { s.node.scrollTop = s.top; s.node.scrollLeft = s.left; });
        });
    }

    function recentQuickValid(q) {
        return recentQuickSwitch === q && playedId === q.played && current === q.screen && openSeq === q.navigation && !recentsVisible;
    }

    function recentsSwitchStart() {
        if (recentQuickSwitch || playedYoung || busy || recentsVisible || transition || dcCurtain || txCurtain || mmCurtain ||
            flCurtain || nwCurtain || oaCurtain || shownScreenId !== current) return false;
        recentsCapture(current, 'home');
        var id = appOfScreen(current), s = id && recentSessions[id];
        var shot = s ? s.shot : !id ? recentSnapshot() : null;
        var width = wf.content.offsetWidth, head = headHeight(), height = wf.content.offsetHeight + head;
        if (!shot || !shot.width || !shot.height || width <= 0 || height <= 0) return false;
        if (!recentSwitchOrder) recentSwitchOrder = recentOrder.slice();
        recentSwitchOrder = recentSwitchOrder.filter(function (key) {
            var item = recentSessions[key];
            return item && item.played === playedId && appInstalled(key) && screens[item.screen];
        });
        if (id && recentSwitchOrder.indexOf(id) < 0) recentSwitchOrder.unshift(id);
        if (!recentSwitchOrder.length) return false;
        releaseTextFocus(el.screen, false); voiceSuspend();
        var layer = node('div', 'ph-quick-switch');
        layer.style.cssText = 'position:absolute;z-index:20;overflow:hidden;pointer-events:auto;';
        layer.style.left = wf.content.offsetLeft + 'px'; layer.style.top = (wf.content.offsetTop - head) + 'px';
        layer.style.width = width + 'px'; layer.style.height = height + 'px';
        paintWallpaper(layer, wf.content.offsetLeft, wf.content.offsetTop - head);
        wf.root.appendChild(layer);
        var q = recentQuickSwitch = { layer: layer, width: width, height: height, distance: width + QUICK_SWITCH_GAP,
            played: playedId, screen: current, navigation: openSeq, index: recentSwitchOrder.indexOf(id),
            phase: 'drag', direction: 1, position: 0, front: null, back: null, target: null, hidden: [] };
        q.front = recentQuickClone(q, shot);
        [wf.content, el.head].forEach(function (n) {
            if (!n) return;
            q.hidden.push({ node: n, visibility: n.style.visibility }); n.style.visibility = 'hidden';
        });
        recentQuickPaint(q, 0);
        function watch() {
            if (recentQuickSwitch !== q) return;
            if (!recentQuickValid(q) || wf.content.offsetWidth !== q.width) { recentQuickRemove(q); return; }
            if (q.phase === 'loading') {
                var view = firstElement(el.screen);
                var ready = shownScreenId === q.screen && view && view.offsetWidth > 0 && view.offsetHeight > 0 &&
                    !busy && !transition && (!recentsPending || noteFromLoad);
                if (ready && q.ready) { recentQuickRemove(q); return; }
                q.ready = !!ready;
            }
            recentQuickPaint(q, q.position);
            nextFrame(watch);
        }
        nextFrame(watch);
        return true;
    }

    function recentsSwitchMove(dx) {
        var q = recentQuickSwitch;
        if (!q || q.phase !== 'drag') return false;
        if (!recentQuickValid(q)) { recentQuickRemove(q); return false; }
        var direction = dx < 0 ? 1 : dx > 0 ? -1 : q.direction;
        var target = recentQuickTarget(q, direction);
        if (direction !== q.direction || target !== q.target) {
            if (q.back) q.layer.removeChild(q.back.node);
            q.direction = direction; q.target = target;
            q.back = target ? recentQuickClone(q, target.shot) : null;
        }
        var limit = q.distance;
        var x = target ? Math.max(-limit, Math.min(limit, dx)) : dx * 0.22;
        recentQuickPaint(q, x);
        return true;
    }

    function recentsSwitchEnd(dx, commit) {
        var q = recentQuickSwitch;
        if (!q || q.phase !== 'drag') return false;
        recentsSwitchMove(dx);
        if (recentQuickSwitch !== q) return false;
        var target = commit && dx && q.target;
        var from = q.position, end = target ? -q.direction * q.distance : 0, began = Date.now();
        q.phase = 'settling';
        function settle() {
            if (recentQuickSwitch !== q) return;
            if (!recentQuickValid(q)) { recentQuickRemove(q); return; }
            var ms = Date.now() - began;
            if (ms < QUICK_SWITCH_SPRING.ms) {
                recentQuickPaint(q, lerp(from, end, springAt(ms / 1000, QUICK_SWITCH_SPRING.response, QUICK_SWITCH_SPRING.damping)));
                nextFrame(settle); return;
            }
            recentQuickPaint(q, end);
            if (!target || recentQuickTarget(q, q.direction) !== target) { recentQuickRemove(q); return; }
            q.phase = 'loading';
            recentsResume(target.app, true);
            q.screen = target.screen; q.navigation = openSeq;
            if (current !== q.screen) recentQuickRemove(q);
        }
        nextFrame(settle);
        return true;
    }
