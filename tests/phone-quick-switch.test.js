'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function node(tag, cls) {
    return { tagName: tag.toUpperCase(), className: cls || '', id: '', children: [], parentNode: null,
        style: { visibility: '' }, attrs: {}, offsetWidth: 360, offsetHeight: 640, offsetLeft: 0, offsetTop: 54,
        scrollTop: 0, scrollLeft: 0,
        appendChild(n) { if (n.parentNode) n.parentNode.removeChild(n); this.children.push(n); n.parentNode = this; return n; },
        removeChild(n) { this.children.splice(this.children.indexOf(n), 1); n.parentNode = null; },
        querySelectorAll() { return this.children.flatMap(n => [n].concat(n.querySelectorAll('*'))); },
        setAttribute(key, value) { this.attrs[key] = value; },
        removeAttribute(key) { delete this.attrs[key]; if (key === 'id') this.id = ''; },
        cloneNode(deep) {
            const n = node(this.tagName, this.className); n.id = this.id; n.style = { ...this.style }; n.attrs = { ...this.attrs };
            if (deep) this.children.forEach(child => n.appendChild(child.cloneNode(true)));
            return n;
        }
    };
}

function setup() {
    const root = node('div'), content = root.appendChild(node('div')), head = root.appendChild(node('div'));
    const screen = content.appendChild(node('div')); screen.appendChild(node('div')).draft = 'live unsent text';
    head.style.visibility = 'visible';
    const frames = [], captures = [], resumed = [], installed = new Set(['a', 'b', 'c']);
    let now = 0;
    function shot(id) {
        const picture = node('div', 'ph-recent-snapshot'); picture.id = id + '-stale-id'; picture.style.transform = 'scale(0.6)';
        const scrolled = picture.appendChild(node('div')); scrolled.scrollTop = 90;
        return { node: picture, width: 360, height: 680, scrolls: [{ node: scrolled, top: 90, left: 7 }] };
    }
    const sessions = Object.fromEntries(['a', 'b', 'c'].map(id => [id, { app: id, screen: id, played: '1', shot: shot(id) }]));
    const c = {
        node, wf: { root, content }, el: { screen, head }, current: 'a', shownScreenId: 'a', openSeq: 1, playedId: '1', playedYoung: false,
        busy: false, recentsVisible: false, recentsPending: null, recentSwitchOrder: null, recentOrder: ['a', 'b', 'c'], recentSessions: sessions,
        dcCurtain: null, txCurtain: null, mmCurtain: null, flCurtain: null, nwCurtain: null, oaCurtain: null, noteFromLoad: false,
        screens: { a: {}, b: {}, c: {}, home: {} }, appOfScreen: id => id === 'home' ? '' : id, appInstalled: id => installed.has(id),
        recentsCapture(from, to) {
            captures.push([from, to]);
            if (from === 'home') return;
            c.recentSessions[from] = { app: from, screen: from, played: c.playedId, shot: shot(from) };
            c.recentOrder = [from].concat(c.recentOrder.filter(id => id !== from));
        },
        recentSnapshot: () => shot('home'), releaseTextFocus() {}, voiceSuspend() {}, firstElement: n => n.children[0],
        recentsResume(id, keepOrder) {
            resumed.push([id, keepOrder]); c.recentsCapture(c.current, id); c.current = id; c.openSeq++;
            c.shownScreenId = id; c.busy = true; c.recentsPending = c.recentSessions[id];
        },
        window: { requestAnimationFrame: fn => frames.push(fn) }, Date: { now: () => now }, setTimeout: fn => frames.push(fn)
    };
    vm.createContext(c);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/phone/13-transitions.js'), 'utf8'), c);
    c.headHeight = () => 40;
    c.paintWallpaper = n => { n.style.background = '#102030'; };
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/phone/23-quick-switch.js'), 'utf8'), c);
    const tick = (ms = 16) => { now += ms; frames.splice(0).forEach(fn => fn()); };
    function ready() { c.busy = false; c.recentsPending = null; tick(); tick(); }
    return { c, root, content, head, screen, captures, resumed, installed, tick, ready };
}

const xOf = page => Number(/translateX\(([-\d.]+)px\)/.exec(page.node.style.transform)[1]);

test('quick switching captures the current app and moves two read-only clones with each pointer delta', () => {
    const s = setup(), c = s.c;
    assert.equal(c.recentsSwitchStart(), true);
    assert.deepEqual(s.captures, [['a', 'home']]);
    const q = c.recentQuickSwitch, live = s.screen.children[0];
    c.recentsSwitchMove(-100);
    assert.equal(q.target.app, 'b');
    assert.equal(xOf(q.front), -100);
    assert.equal(xOf(q.back), 276);
    c.recentsSwitchMove(-180);
    assert.equal(xOf(q.front), -180);
    assert.equal(xOf(q.back), 196, 'both pages track the same delta synchronously');
    assert.equal(live.draft, 'live unsent text');
    assert.equal(live.parentNode, s.screen);
    assert.equal(s.content.style.visibility, 'hidden');
    assert.notEqual(q.front.node.children[0], c.recentSessions.a.shot.node);
    for (const n of q.front.node.querySelectorAll('*')) {
        assert.equal(n.id, '');
        assert.equal(n.style.pointerEvents, 'none');
    }
    assert.equal(q.front.node.children[0].style.transform, 'scale(1,1)');
    assert.equal(q.front.scrolls[0].node.scrollTop, 90);
    assert.equal(q.front.scrolls[0].node.scrollLeft, 7);
    assert.equal(c.recentSessions.a.shot.node.style.transform, 'scale(0.6)', 'the saved card is not transformed or moved');
    assert.deepEqual(s.resumed, []);
});

test('commit springs both pages to the target before navigation and covers loading until real layout is ready', () => {
    const s = setup(), c = s.c;
    c.recentsSwitchStart(); c.recentsSwitchMove(-100);
    const q = c.recentQuickSwitch;
    c.recentsSwitchEnd(-100, true);
    assert.deepEqual(s.resumed, []);
    s.tick(100);
    assert.ok(xOf(q.front) < -100 && xOf(q.front) > -376);
    assert.equal(xOf(q.back) - xOf(q.front), 376);
    s.tick(400);
    assert.deepEqual(s.resumed, [['b', true]]);
    assert.equal(xOf(q.back), 0);
    assert.equal(q.layer.parentNode, s.root, 'the target snapshot stays over the loading page');
    assert.equal(c.recentQuickSwitch, q);
    s.tick();
    assert.equal(c.recentQuickSwitch, q);
    c.busy = false; c.recentsPending = null;
    s.screen.children[0].offsetWidth = 0;
    s.tick(); s.tick();
    assert.equal(c.recentQuickSwitch, q, 'a newly inserted zero-size native view is not exposed');
    s.screen.children[0].offsetWidth = 360;
    s.tick();
    assert.equal(c.recentQuickSwitch, q);
    s.tick();
    assert.equal(c.recentQuickSwitch, null);
    assert.equal(q.layer.parentNode, null);
    assert.equal(s.content.style.visibility, '');
    assert.equal(s.head.style.visibility, 'visible');
});

test('a cancelled drag springs back and leaves the current route and draft untouched', () => {
    const s = setup(), c = s.c;
    c.recentsSwitchStart(); c.recentsSwitchMove(-120);
    const q = c.recentQuickSwitch;
    c.recentsSwitchEnd(-120, false);
    s.tick(100);
    assert.ok(xOf(q.front) > -120 && xOf(q.front) < 0);
    s.tick(400);
    assert.equal(c.recentQuickSwitch, null);
    assert.equal(c.current, 'a');
    assert.equal(s.screen.children[0].draft, 'live unsent text');
    assert.equal(s.content.style.visibility, '');
    assert.deepEqual(s.resumed, []);
});

test('an unavailable neighbor resists at the edge without wrapping or fake navigation', () => {
    const s = setup(), c = s.c;
    c.recentsSwitchStart(); c.recentsSwitchMove(100);
    const q = c.recentQuickSwitch;
    assert.equal(q.target, null);
    assert.equal(q.back, null);
    assert.equal(xOf(q.front), 22);
    c.recentsSwitchMove(-80);
    assert.equal(q.target.app, 'b', 'changing direction during a drag chooses its actual neighbor');
    assert.equal(xOf(q.front), -80);
    c.recentsSwitchMove(100); c.recentsSwitchEnd(100, true); s.tick(500);
    assert.equal(c.current, 'a');
    assert.equal(c.recentQuickSwitch, null);
    assert.deepEqual(s.resumed, []);
});

test('consecutive swipes preserve directional order despite MRU updates and can reverse', () => {
    const s = setup(), c = s.c;
    for (const [dx, target] of [[-100, 'b'], [-100, 'c'], [100, 'b']]) {
        assert.equal(c.recentsSwitchStart(), true);
        c.recentsSwitchMove(dx);
        assert.equal(c.recentQuickSwitch.target.app, target);
        c.recentsSwitchEnd(dx, true); s.tick(500); s.ready();
        assert.equal(c.current, target);
        assert.equal(c.recentQuickSwitch, null);
        assert.deepEqual(Array.from(c.recentSwitchOrder), ['a', 'b', 'c']);
    }
    assert.deepEqual(s.resumed, [['b', true], ['c', true], ['b', true]]);
});

test('character changes, navigation and resize discard old animation callbacks safely', () => {
    for (const change of ['character', 'navigation', 'resize']) {
        const s = setup(), c = s.c;
        c.recentsSwitchStart(); c.recentsSwitchMove(-100); c.recentsSwitchEnd(-100, true);
        if (change === 'character') c.playedId = '2';
        if (change === 'navigation') { c.current = 'home'; c.openSeq++; }
        if (change === 'resize') s.content.offsetWidth = 420;
        s.tick(500); s.tick();
        assert.equal(c.recentQuickSwitch, null, change);
        assert.equal(s.content.style.visibility, '');
        assert.deepEqual(s.resumed, []);
    }
});

test('leaving during target loading removes the overlay without restoring an obsolete app', () => {
    const s = setup(), c = s.c;
    c.recentsSwitchStart(); c.recentsSwitchEnd(-100, true); s.tick(500);
    c.current = 'home'; c.openSeq++; s.tick();
    assert.equal(c.recentQuickSwitch, null);
    assert.equal(c.current, 'home');
    assert.equal(s.content.style.visibility, '');
    assert.deepEqual(s.resumed, [['b', true]]);
});

test('loading errors can expose the real error page while unsupported starts change no view', () => {
    const s = setup(), c = s.c;
    c.busy = true;
    assert.equal(c.recentsSwitchStart(), false);
    assert.equal(s.root.children.length, 2);
    c.busy = false; c.recentsSwitchStart();
    assert.equal(c.recentsSwitchStart(), false, 'another gesture cannot replace an active switch');
    c.recentsSwitchEnd(-100, true); s.tick(500);
    c.busy = false; c.noteFromLoad = true;
    s.tick(); s.tick();
    assert.equal(c.recentQuickSwitch, null);
    assert.equal(c.current, 'b');
});

test('switching from home uses the most recent app without adding home to app history', () => {
    for (const dx of [-90, 90]) {
        const s = setup(), c = s.c;
        c.current = 'home'; c.shownScreenId = 'home';
        c.recentsSwitchStart(); c.recentsSwitchMove(dx);
        assert.equal(c.recentQuickSwitch.target.app, 'a');
        c.recentsSwitchEnd(dx, true); s.tick(500); s.ready();
        assert.equal(c.current, 'a');
        assert.equal(c.recentSessions.home, undefined);
    }
});
