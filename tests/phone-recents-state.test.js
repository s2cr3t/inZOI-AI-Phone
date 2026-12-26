'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const source = fs.readFileSync(path.join(__dirname, '../src/phone/23-redraw.js'), 'utf8');

function context(values) {
    const c = { appOfScreen: s => ({ chat: 'texts', persona: 'texts', group: 'texts', oaFinance: 'oa' }[s] || s),
        homeLift: null, recentsOpening: false, recentsAnimating: false, takeHomeLift: () => null,
        rememberSms() {}, rememberGroup() {}, rememberMoments() {}, ...values };
    vm.createContext(c);
    vm.runInContext(source, c);
    return c;
}

test('chat and persona drafts retain their route and do not alias the saved session', () => {
    const c = context({ smsContactId: '2', smsThread: '1-2', smsDraft: 'draft', smsWindow: { section: '1-2', count: 40 },
        smsStick: false, smsScroll: 123, personaDraft: { key: '2|1', extra: 'details', dirty: true },
        grpId: 'g1', grpDraft: 'group draft', grpReply: { id: 'msg1' }, grpMention: null,
        grpStick: false, grpScroll: 20, grpNameDraft: 'group', grpNewName: '', grpNewSel: {} });
    const saved = c.recentsStateCapture('chat');
    c.smsContactId = '3';
    c.smsDraft = '';
    c.smsThread = null;
    c.personaDraft.extra = 'changed after suspension';
    c.recentsStateRestore('chat', saved);
    assert.equal(c.smsContactId, '2');
    assert.equal(c.smsThread, '1-2');
    assert.equal(c.smsDraft, 'draft');
    assert.equal(c.smsWindow.count, 40);
    assert.equal(c.personaDraft.extra, 'details');
    assert.equal(c.grpReply.id, 'msg1');
    assert.equal(c.smsFocused, false);
    c.personaDraft.extra = 'changed after resume';
    assert.equal(saved.persona.extra, 'details');
});

test('Moments restores its composer without restoring keyboard focus', () => {
    const c = context({ momentsComposer: { postId: 'p1', commentId: 'c1' }, momentsComposeOpen: true,
        momentsDraft: 'reply', momentsPostDraft: 'caption', momentsPlaceDraft: 'park', moPhoto: { path: 'photo.png' },
        momentsAt: 'p2', momentsOpenComments: { p1: true } });
    const saved = c.recentsStateCapture('moments');
    c.momentsComposer = null;
    c.momentsComposeOpen = false;
    c.momentsFocusPending = true;
    c.recentsStateRestore('moments', saved);
    assert.equal(c.momentsComposer.postId, 'p1');
    assert.equal(c.momentsComposeOpen, true);
    assert.equal(c.momentsPostDraft, 'caption');
    assert.equal(c.momentsPlaceDraft, 'park');
    assert.equal(c.momentsFocus, null);
    assert.equal(c.momentsFocusPending, false);
});

test('AI session keeps editable settings but excludes keys and active requests', () => {
    const c = context({ aiDraft: { provider: 'p', model: 'model', base_url: 'https://example.test', thinking: 'low' },
        aiKeyDraft: 'secret-key', aiPending: { id: 'request1' } });
    const saved = c.recentsStateCapture('ai');
    assert.equal(JSON.stringify(saved).includes('secret-key'), false);
    assert.equal(JSON.stringify(saved).includes('request1'), false);
    c.aiDraft = null;
    c.recentsStateRestore('ai', saved);
    assert.equal(c.aiDraft.model, 'model');
    assert.equal(c.aiKeyDraft, '');
    assert.equal(c.aiPending.id, 'request1');
    c.recentsStateRestore('chat', saved);
    assert.equal(c.smsContactId, undefined, 'wrong app is not restored');
});

test('OA restores forms but never re-arms a payment or overwrites its active state', () => {
    const c = context({ oaMemberId: '1', oaStaffId: '2', oaCandId: '3', oaMgTab: 'staff', oaApplyKind: 'leave',
        oaApplyDays: 2, oaApplyReason: 1, oaPayDraft: 120, oaOfferDraft: 105, oaWageTyped: { pay: '200' },
        oaWithdrawTyped: { 900: '100' }, oaDepositTyped: {}, oaFinRange: 'week', oaFinFilter: 'all', oaFinOpen: {},
        oaWithdrawArm: { amount: 100 }, oaFireArm: '2', oaWithdrawSaving: true, oaMgmt: { withdraw: { 900: { at: 12 } } } });
    const saved = c.recentsStateCapture('oaFinance');
    c.oaWithdrawTyped = {};
    c.recentsStateRestore('oaFinance', saved);
    assert.equal(c.oaWithdrawTyped['900'], '100');
    assert.equal(c.oaWithdrawArm, null);
    assert.equal(c.oaFireArm, null);
    assert.equal(c.oaWithdrawSaving, true);
    assert.equal(c.oaMgmt.withdraw['900'].at, 12);
});

function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

function refreshContext(load) {
    const painted = [];
    const c = context({ recentsVisible: false, dcCurtain: null, transition: null, busy: false, pending: false,
        current: 'a', dropPlayedInput: false, playedYoung: false, playedId: '1', loadFails: {},
        screens: { a: { load, render: data => data }, b: { load, render: data => data } },
        document: { getElementById() { return null; }, querySelector() { return null; }, activeElement: null },
        grpForceDraw: false, grpComposing: false, smsComposing: false,
        wf: { content: { classList: { add() {}, remove() {} }, scrollTop: 0 } },
        homeSetMode() {}, recentsHydrate() {}, dcReadyCurtain() {},
        txCurtain: null, mmCurtain: null, flCurtain: null, nwCurtain: null, oaCurtain: null, noteFromLoad: false });
    c.showInPlace = data => painted.push(data);
    return { c, painted };
}

test('a late A response cannot paint over resumed A or clear its newer loading state', async () => {
    const old = deferred();
    const next = deferred();
    const { c, painted } = refreshContext(() => old.promise);
    c.refresh();
    await settle();
    c.openSeq += 2;
    c.preloaded = { screenId: 'a', promise: next.promise };
    c.refresh();
    await settle();
    old.resolve('stale A');
    await settle();
    assert.deepEqual(painted, []);
    assert.equal(c.busy, true, 'only the newest read can clear busy');
    next.resolve('fresh A');
    await settle();
    assert.deepEqual(painted, ['fresh A']);
    assert.equal(c.busy, false);
});

test('a late failure from a previous navigation cannot replace the current page', async () => {
    const old = deferred();
    const { c, painted } = refreshContext(() => old.promise);
    c.refresh();
    await settle();
    c.current = 'b';
    c.openSeq++;
    old.reject(new Error('old read failed'));
    await settle();
    assert.deepEqual(painted, []);
    assert.equal(c.loadFails.a, undefined);
    assert.equal(c.busy, false);
});

test('showing recents suppresses both new reads and results already in flight', async () => {
    const old = deferred();
    let loads = 0;
    const { c, painted } = refreshContext(() => { loads++; return old.promise; });
    c.refresh();
    await settle();
    c.recentsVisible = true;
    c.refresh();
    old.resolve('hidden page data');
    await settle();
    assert.equal(loads, 1);
    assert.deepEqual(painted, []);
    assert.equal(c.busy, false);
});

function swipeContext(recents) {
    const events = {}, calls = [];
    let now = 0, nextTimer = 0;
    const timers = new Map();
    const root = { getBoundingClientRect: () => ({ left: 0, right: 320, top: 0, bottom: 900 }), contains: n => n === root };
    const c = { Date: { now: () => now },
        setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, { fn, at: now + ms }); return id; },
        clearTimeout: id => timers.delete(id),
        document: { addEventListener: (name, fn) => { events[name] = fn; },
        getElementById() { return {}; } }, window: { addEventListener: (name, fn) => { events[name] = fn; } },
        wf: { root, content: { style: {}, offsetWidth: 320, offsetHeight: 500, offsetLeft: 0, offsetTop: 54 } }, el: { head: { style: {} }, screen: {} },
        viewCache: {}, homeView: null, launchRects: {}, HOME_ZOOM: 1.12, iconAppFor: () => 'texts',
        zoomAbout: (icon, z) => 'scale(' + z + ')', awaiting: () => true,
        playedYoung: false, transition: null, dcCurtain: null, txCurtain: null, mmCurtain: null,
        flCurtain: null, nwCurtain: null, oaCurtain: null, recentsVisible: recents, recentsAnimating: false, current: 'chat',
        headShown: () => false,
        releaseTextFocus() {}, paintWallpaper() {}, appOfScreen: () => 'texts',
        setOrigin() {}, setTransform(n, t) { n.style.transform = t; }, clearAnimStyles(n) { n.style = {}; },
        clamp01: n => Math.max(0, Math.min(1, n)), lerp: (a, b, p) => a + (b - a) * p,
        nextFrame() {}, recentsHome() { calls.push('home'); c.closeLift = c.takeHomeLift(); c.current = 'home'; },
        recentsShow(capture, lift) { calls.push('recents'); c.recentsLift = lift; },
        switchMoves: [], switchEnds: [], recentsSwitchStart: () => true,
        recentsSwitchMove: dx => c.switchMoves.push(dx),
        recentsSwitchEnd(dx, commit) { c.switchEnds.push([dx, commit]); if (commit) calls.push('switch:' + (dx < 0 ? 1 : -1)); } };
    vm.createContext(c);
    const sounds = fs.readFileSync(path.join(__dirname, '../src/phone/02-sounds.js'), 'utf8');
    vm.runInContext(sounds.slice(sounds.indexOf('    function pressStart'), sounds.indexOf('    // Keyboard clicks')), c);
    const home = fs.readFileSync(path.join(__dirname, '../src/phone/03-home.js'), 'utf8');
    vm.runInContext(home.slice(home.indexOf('    var SWIPE_START_PX')), c);
    return { c, events, calls, timers,
        start() { c.swipeStart({ button: 0, buttons: 1, clientX: 160, clientY: 400 }); },
        move(x, y) { events.mousemove({ buttons: 1, clientX: x, clientY: y }); },
        advance(ms) {
            now += ms;
            for (const [id, timer] of timers) if (timer.at <= now) { timers.delete(id); timer.fn(); }
        } };
}

test('blur, leaving the phone and a lost press cancel both taps and drags without navigation', () => {
    for (const recents of [false, true]) for (const up of [0, 24, 60]) {
        for (const cause of ['blur', 'mouseout', 'pressLost']) {
            const s = swipeContext(recents);
            s.start();
            if (up) s.move(160, 400 - up);
            if (cause === 'pressLost') s.events.mousemove({ clientX: 160, clientY: 400 - up, buttons: 0 });
            else s.events[cause]({ clientX: 400, clientY: 400 - up, relatedTarget: s.c.wf.root });
            s.advance(500);
            assert.deepEqual(s.calls, [], `${cause}, up=${up}, recents=${recents}`);
            assert.equal(s.c.swipeDrag, null);
            assert.equal(s.timers.size, 0);
            assert.equal(!!s.c.swipeBack, !!up && !recents, 'a lifted page springs back');
        }
    }
});

test('a tap or upward release goes home, while a short flick remains available', () => {
    for (const recents of [false, true]) for (const up of [0, 24, 48]) {
        const s = swipeContext(recents);
        s.c.wf.content.offsetHeight = 800;
        s.start(); s.advance(up === 24 ? 20 : 200);
        if (up) s.move(160, 400 - up);
        assert.deepEqual(s.calls, [], 'crossing 48px does not open recents immediately');
        s.events.mouseup({ button: 0 }); s.advance(500);
        assert.deepEqual(s.calls, ['home']);
    }
});

test('recents opens only after a 300ms pause and movement over 3px restarts the pause', () => {
    const s = swipeContext(false);
    s.start(); s.move(160, 340);
    s.advance(200); s.move(160, 338);
    s.advance(50); s.move(160, 336);
    s.advance(299);
    assert.deepEqual(s.calls, []);
    const lifted = s.c.wf.content.style.transform;
    s.advance(1);
    assert.deepEqual(s.calls, ['recents']);
    assert.equal(s.c.swipeDrag, null);
    assert.equal(s.c.wf.content.style.transform, lifted, 'live page stays at its lifted position until recents takes over');
    assert.equal(s.c.recentsLift.win.h, 500);
    assert.equal(s.c.recentsLift.frame.s, s.c.swipeFrame(s.c.recentsLift.win, 64).s);
    s.events.mouseup({ button: 0 });
    assert.deepEqual(s.calls, ['recents'], 'releasing after the pause must not go home');
});

test('continuous upward motion and a pause within recents never open recents again', () => {
    for (const recents of [false, true]) {
        const s = swipeContext(recents);
        s.start();
        for (const y of [340, 330, 320, 310]) { s.advance(100); s.move(160, y); }
        if (recents) s.advance(500);
        assert.deepEqual(s.calls, []);
        s.events.mouseup({ button: 0 }); s.advance(500);
        assert.deepEqual(s.calls, ['home']);
    }
});

test('a slow short upward drag springs back without navigating', () => {
    const s = swipeContext(false);
    s.start(); s.advance(200); s.move(160, 376);
    s.events.mouseup({ button: 0 }); s.advance(500);
    assert.deepEqual(s.calls, []);
    assert.ok(s.c.swipeBack);
});

test('internal mouseout does not cancel a lift even when relatedTarget is outside the root', () => {
    const s = swipeContext(false);
    s.start(); s.move(160, 340);
    for (const target of [s.c.wf.root, {}, null]) {
        s.events.mouseout({ relatedTarget: target, clientX: 160, clientY: 340 });
        assert.ok(s.c.swipeDrag);
    }
    s.advance(300);
    assert.deepEqual(s.calls, ['recents']);
});

test('a horizontal bottom swipe switches apps once and never goes home', () => {
    for (const dx of [-60, 60, 20]) {
        const s = swipeContext(false);
        s.start(); s.advance(100); s.move(160 + dx, 396);
        s.move(160 + dx, 330); // A later vertical move cannot change the locked horizontal axis.
        s.advance(500);
        assert.deepEqual(s.calls, []);
        s.events.mouseup({ button: 0 });
        assert.deepEqual(s.calls, Math.abs(dx) < 48 ? [] : [dx < 0 ? 'switch:1' : 'switch:-1']);
        assert.deepEqual(s.c.switchMoves, [dx, dx]);
        assert.deepEqual(s.c.switchEnds, [[dx, Math.abs(dx) >= 48]]);
    }
});

test('a cancelled or unavailable sideways preview cannot switch apps', () => {
    const s = swipeContext(false);
    s.start(); s.move(100, 396); s.events.blur({});
    assert.deepEqual(s.c.switchEnds, [[-60, false]]);
    assert.deepEqual(s.calls, []);
    const unavailable = swipeContext(false);
    unavailable.c.recentsSwitchStart = () => false;
    unavailable.start(); unavailable.move(100, 396); unavailable.events.mouseup({});
    assert.deepEqual(unavailable.c.switchMoves, []);
    assert.deepEqual(unavailable.c.switchEnds, []);
    assert.deepEqual(unavailable.calls, []);
});

function homeBackdrop(s) {
    const copy = { id: 'home-copy', style: {}, attributes: {}, querySelectorAll: () => [],
        setAttribute(k, v) { this.attributes[k] = v; } };
    const original = { id: 'home-original', cloneNode: () => copy };
    const stage = { box: { style: {} }, page: { style: {}, children: [], appendChild(n) { this.children.push(n); } }, dim: { style: {} } };
    Object.assign(s.c, { homeView: { wrap: original }, ensureStage: () => stage,
        stripIds(n) { n.id = ''; }, stopMotion() {}, clear(n) { n.children = []; },
        hideStage() { stage.box.style.display = 'none'; } });
    return { stage, original, copy };
}

test('a released home swipe retains its lifted page and actual desktop until navigation takes over', () => {
    const s = swipeContext(false);
    const b = homeBackdrop(s);
    s.c.recentsHome = () => s.calls.push('home'); // Home data has not arrived yet.
    s.start(); s.advance(100); s.move(160, 320);
    const lifted = s.c.wf.content.style.transform;
    const backdropScale = s.c.swipeHomeBackdrop.scale, backdropOpacity = s.c.swipeHomeBackdrop.opacity;
    assert.equal(b.stage.page.children[0], b.copy);
    assert.equal(b.copy.id, '');
    assert.equal(b.original.id, 'home-original');
    assert.equal(b.copy.attributes['aria-hidden'], 'true');
    assert.equal(b.stage.box.style.zIndex, '0');
    s.events.mouseup({});
    assert.deepEqual(s.calls, ['home']);
    assert.equal(s.c.wf.content.style.transform, lifted, 'waiting for home never snaps the live app full size');
    assert.equal(s.c.homeLift.s, s.c.swipeFrame({ w: 320, h: 500 }, 80).s);
    const frame = s.c.takeHomeLift();
    assert.equal(frame.homeScale, backdropScale);
    assert.equal(frame.homeOpacity, backdropOpacity);
    assert.equal(s.c.homeLift, null);
    assert.equal(s.c.swipeHomeBackdrop, null);
    assert.equal(b.stage.page.children.length, 0);
    assert.equal(b.stage.box.style.display, 'none');
});

test('cancelled lifts remove the desktop after springing back and abandoned home reads also settle', () => {
    const s = swipeContext(false);
    const b = homeBackdrop(s);
    let frame;
    s.c.nextFrame = fn => { frame = fn; };
    s.start(); s.move(160, 340); s.events.blur({});
    assert.ok(s.c.swipeHomeBackdrop, 'desktop remains behind the returning app');
    s.advance(400); frame();
    assert.equal(s.c.swipeHomeBackdrop, null);
    assert.equal(b.stage.box.style.display, 'none');
    const waiting = swipeContext(false);
    waiting.c.recentsHome = () => {};
    waiting.start(); waiting.move(160, 340); waiting.events.mouseup({});
    assert.ok(waiting.c.homeLift);
    waiting.advance(2600);
    assert.equal(waiting.c.homeLift, null);
    assert.ok(waiting.c.swipeBack);
});

test('ordinary navigation cancels a previous pending session restore', () => {
    const c = context({ recentsPending: { screen: 'chat' }, recentsSkipCapture: true, recentsVisible: false,
        homeEditStop() {}, appInstalled: () => true, screens: { chat: {} }, current: 'home',
        playedYoung: true, txCurtain: null, mmCurtain: null, flCurtain: null, nwCurtain: null, oaCurtain: null });
    let opened = '';
    c.openNow = screen => { opened = screen; };
    c.open('chat');
    assert.equal(opened, 'chat');
    assert.equal(c.recentsPending, null);
    assert.equal(c.recentsSkipCapture, false);
});

test('cached and stale pages consume the restored draft before they can accept new typing', () => {
    for (const cached of [false, true]) {
        const field = { value: '', type: 'text', dispatchEvent() {} };
        const c = context({ current: 'home', playedId: '1', recentsVisible: false,
            recentsPending: { screen: 'oaFinance', played: '1', fields: [{ index: 0, key: 'amount', value: 'saved' }], scroll: 3, scrolls: [] },
            recentFieldKey: () => 'amount', recentsCapture() {}, voiceSuspend() {}, recentsStateRestore() {},
            finishTransition() {}, transitionKind: () => null, smsScrollRide: null, emojiFoldTimer: null,
            loadRetryTimer: null, loadFails: {}, homeStop() {}, dcCurtain: null, txCurtain: null, mmCurtain: null,
            flCurtain: null, document: { getElementById: () => null, createEvent: () => ({ initEvent() {} }) },
            wf: { content: { classList: { remove() {} }, scrollTop: 0 } },
            el: { screen: { querySelectorAll: selector => selector === '*' ? [] : [field] } },
            silenceOpenChatBanner() {}, takeCached: () => cached ? { nodes: [], scroll: 0 } : null,
            cachedError: () => false, homeSetMode() {}, showNodes() {}, traceNav() {}, nextFrame() {}, setTimeout() {} });
        const recent = fs.readFileSync(path.join(__dirname, '../src/phone/23-recents.js'), 'utf8');
        vm.runInContext(recent.slice(recent.indexOf('    function recentsRestorePending'), recent.indexOf('    function recentsDrop')), c);
        c.staleData = () => ({});
        c.showStale = () => true;
        c.refresh = () => {
            assert.equal(field.value, 'saved', 'restore happens on the first interactive view');
            assert.equal(c.recentsPending, null);
            field.value = 'new typing';
            c.recentsHydrate('oaFinance');
            assert.equal(field.value, 'new typing', 'a later load cannot replay the saved draft');
        };
        c.openNow('oaFinance', null);
    }
});

test('ordinary home navigation still closes the full page into its icon', () => {
    const c = { wf: { content: { style: {} } }, el: { head: { style: {} } }, screenParent: {} };
    vm.createContext(c);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/phone/13-transitions.js'), 'utf8'), c);
    c.stage = { page: { style: {} } };
    const icon = { x: 10, y: 20, w: 62, h: 62 };
    const tr = { kind: 'close', winW: 320, winH: 500, winIcon: icon, icon, head: false, wall: false };
    assert.equal(c.transitionKind('chat', 'home'), 'close');
    c.applyFrame(tr, 0, 0);
    assert.equal(c.stage.page.style.transform, 'translate(0px, 0px) scale(1)');
    c.applyFrame(tr, 1, 1);
    assert.equal(c.stage.page.style.transform, c.cardFrame(icon, 320, 500, 0).transform);
    assert.equal(c.stage.page.style.opacity, '0');
    assert.equal(c.wf.content.style.opacity, '1');
});

test('home close begins at the released frame and desktop state, then shrinks continuously into the icon', () => {
    const lift = { s: 0.82, x: 28.8, y: -64, r: 18, homeScale: 1.06, homeOpacity: 0.78 };
    const c = { wf: { content: { style: {}, offsetHeight: 500 } }, el: { head: { style: {} } },
        document: { getElementById: () => null }, appOfScreen: () => 'texts', closeLift: lift, SWIPE_SHADOW: 'shadow' };
    vm.createContext(c);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/phone/13-transitions.js'), 'utf8'), c);
    c.stage = { box: { style: {}, insertBefore() {} }, page: { style: {} }, dim: { style: {} } };
    c.nextFrame = () => {};
    c.paintWallpaper = () => {};
    const icon = { x: 10, y: 20, w: 62, h: 62 };
    c.launchRects.chat = icon;
    c.startTransition('close', { w: 320, h: 500, left: 0, top: 54 }, 'chat', 'home');
    assert.equal(c.transition.lift, lift);
    assert.equal(c.stage.page.style.transform, 'translate(28.8px, -64px) scale(0.82)');
    assert.equal(c.stage.page.style.borderRadius, '18px');
    assert.equal(c.stage.page.style.boxShadow, 'shadow');
    assert.equal(c.wf.content.style.transform, c.zoomAbout(icon, lift.homeScale));
    assert.equal(c.wf.content.style.opacity, String(lift.homeOpacity));
    let previous = lift.s;
    for (let i = 1; i <= 10; i++) {
        c.applyFrame(c.transition, i / 10, i / 10);
        const scale = Number(c.stage.page.style.transform.match(/scale\(([^)]+)/)[1]);
        assert.ok(scale < previous, 'the released page must never grow back toward full size');
        previous = scale;
    }
    const final = c.stage.page.style.transform.match(/-?\d+(?:\.\d+)?/g).map(Number);
    const target = c.cardFrame(icon, 320, 500, 0);
    [target.x, target.y, target.s].forEach((n, i) => assert.ok(Math.abs(final[i] - n) < 1e-12));
    assert.equal(c.wf.content.style.opacity, '1');
});
