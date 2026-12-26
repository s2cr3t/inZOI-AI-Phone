'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const transitions = fs.readFileSync(path.join(__dirname, '../src/phone/13-transitions.js'), 'utf8');
const motion = transitions.slice(transitions.indexOf('function springAt('), transitions.indexOf('function setTransform('));

function element(tag, cls, text) {
    const n = {
        tagName: tag.toUpperCase(), nodeType: 1, className: cls || '', id: '', type: tag === 'input' ? 'text' : '',
        value: '', disabled: false, style: {}, attrs: {}, children: [], events: {}, parentNode: null,
        scrollTop: 0, scrollLeft: 0, offsetWidth: 360, offsetHeight: 650, offsetLeft: 0, offsetTop: 54,
        clientWidth: 360, clientHeight: 600, clientLeft: 0, clientTop: 0, _text: text || '',
        appendChild(child) {
            if (child.parentNode) child.parentNode.removeChild(child);
            child.parentNode = this; this.children.push(child); return child;
        },
        removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parentNode = null; return child; },
        get firstChild() { return this.children[0] || null; },
        get textContent() { return this._text + this.children.map(c => c.textContent).join(''); },
        set textContent(value) { this._text = value; this.children.forEach(c => { c.parentNode = null; }); this.children = []; },
        setAttribute(key, value) {
            this.attrs[key] = String(value);
            if (['id', 'type', 'class'].includes(key)) this[key === 'class' ? 'className' : key] = String(value);
        },
        getAttribute(key) { return this.attrs[key] === undefined ? null : this.attrs[key]; },
        removeAttribute(key) {
            delete this.attrs[key];
            if (key === 'id') this.id = '';
        },
        addEventListener(type, fn) { (this.events[type] || (this.events[type] = [])).push(fn); },
        dispatchEvent(event) {
            event.target = event.target || this;
            for (const fn of this.events[event.type] || []) fn(event);
            if (event.bubbles && !event.stopped && this.parentNode) this.parentNode.dispatchEvent(event);
            return true;
        },
        contains(child) { return this === child || this.children.some(c => c.contains(child)); },
        querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
        getBoundingClientRect() {
            const r = this.rect || { left: this.offsetLeft, top: this.offsetTop,
                width: parseFloat(this.style.width) || this.offsetWidth, height: parseFloat(this.style.height) || this.offsetHeight };
            return { ...r, right: r.left + r.width, bottom: r.top + r.height };
        },
        querySelectorAll(selector) {
            const all = this.children.flatMap(c => [c].concat(c.querySelectorAll('*')));
            return all.filter(c => selector.split(',').some(s => {
                s = s.trim();
                return s === '*' || (s[0] === '.' ? c.classList.contains(s.slice(1)) : c.tagName === s.toUpperCase());
            }));
        },
        cloneNode(deep) {
            const copy = element(this.tagName, this.className, this._text);
            Object.assign(copy, { id: this.id, type: this.type, value: this.value, disabled: this.disabled,
                attrs: { ...this.attrs }, style: { ...this.style } });
            if (deep) this.children.forEach(child => copy.appendChild(child.cloneNode(true)));
            return copy;
        }
    };
    n.classList = {
        contains: name => n.className.split(' ').includes(name),
        add(name) { if (!this.contains(name)) n.className = (n.className + ' ' + name).trim(); },
        remove(name) { n.className = n.className.split(' ').filter(c => c !== name).join(' '); }
    };
    return n;
}

function event(type, extra) {
    return Object.assign({ type, bubbles: false, button: 0, buttons: 1, clientX: 200, clientY: 300,
        preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } }, extra);
}

function setup() {
    const root = element('div'), content = root.appendChild(element('div')), screen = content.appendChild(element('div'));
    screen.id = 'ph-screen';
    const doc = element('document'), win = element('window');
    doc.appendChild(root);
    doc.getElementById = id => [root].concat(root.querySelectorAll('*')).find(n => n.id === id) || null;
    doc.createEvent = () => ({ initEvent(type, bubbles, cancelable) { Object.assign(this, { type, bubbles, cancelable }); } });
    const frames = [], timers = [], opened = [], opening = [], restored = [], stopped = [], installed = new Set(['texts', 'oa', 'booklet', 'ai']);
    let now = 100000;
    const routes = { chat: 'texts', persona: 'texts', texts: 'texts', oa: 'oa', oaFinance: 'oa', bookread: 'booklet', ai: 'ai' };
    const c = {
        document: doc, window: win, node: element, wf: { root, content }, el: { screen, head: element('div') },
        current: 'chat', shownScreenId: 'chat', playedId: '1', playedYoung: false, openSeq: 1,
        transition: null, dcCurtain: null, txCurtain: null, mmCurtain: null, flCurtain: null, nwCurtain: null, oaCurtain: null,
        appOfScreen: id => routes[id] || '', appInstalled: id => installed.has(id),
        screens: Object.fromEntries(Object.keys(routes).concat('home').map(id => [id, {}])),
        appRegistry: Object.fromEntries(Array.from(installed, id => [id, { label: id, cls: 'ic-' + id }])),
        appGlyph: () => element('svg', 'ph-glyph'), L: text => text,
        textField: n => ['INPUT', 'TEXTAREA'].includes(n.tagName),
        headHeight: () => 0, paintWallpaper: n => { n.style.background = '#102030'; }, stopMotion() {},
        hasClass: (n, cls) => n.classList.contains(cls), clear: n => { while (n.firstChild) n.removeChild(n.firstChild); },
        onTap: (n, fn) => { n.tap = fn; }, setTransform: (n, value) => { n.style.transform = value; },
        setOrigin: (n, value) => { n.style.transformOrigin = value; },
        swipeClear() {}, busy: false,
        releaseTextFocus() {}, voiceSuspend() {}, homeEditStop() {}, bkMusic: null, bkMusicStop: why => stopped.push(why),
        pressStart: e => ({ held: !!(e.buttons & 1) }), pressLost: (e, p) => p.held && !(e.buttons & 1), leftPhone: e => !root.contains(e.relatedTarget),
        outsidePhone: (x, y) => x < 0 || y < 0 || x > root.offsetWidth || y > root.offsetHeight,
        Date: { now: () => now }, nextFrame: fn => frames.push(fn), setTimeout: fn => timers.push(fn),
        draft: 'draft', recentsStateCapture: () => ({ draft: c.draft }),
        recentsStateRestore: (id, state) => { restored.push(id); c.draft = state.draft; },
        open: id => opened.push(id), refresh: () => opened.push('refresh'),
        openNow(id) {
            opening.push(c.recentsOpening);
            opened.push(id); c.recentsCapture(c.current, id); c.current = id; c.openSeq++;
            c.draft = 'reset by navigation'; c.recentsRestorePending(id);
        }
    };
    vm.createContext(c);
    vm.runInContext(motion, c);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/phone/23-recents.js'), 'utf8'), c);
    const page = (id, label = 'Message') => {
        c.current = id; c.shownScreenId = id;
        screen.textContent = '';
        return screen.appendChild(element('div', 'page', label));
    };
    page('chat');
    const capture = (id, to = 'home') => { page(id); c.recentsCapture(id, to); };
    const field = (parent, id, type = 'text', value = '') => {
        const n = parent.appendChild(element(type === 'textarea' ? 'textarea' : 'input', 'draft'));
        n.setAttribute('id', id); n.type = type; n.value = value; n.setAttribute('placeholder', 'Write a message');
        return n;
    };
    return { c, root, content, screen, doc, win, page, capture, field, opened, opening, restored, stopped, installed,
        advance(ms) { now += ms; }, frame() { frames.splice(0).forEach(fn => fn()); }, timers() { timers.splice(0).forEach(fn => fn()); } };
}

test('recent sessions deduplicate by top-level app and only capture when leaving it', () => {
    const s = setup(), c = s.c;
    c.recentsCapture('chat', 'persona');
    assert.equal(c.recentOrder.length, 0);
    s.capture('persona', 'oa');
    assert.equal(c.recentSessions.texts.screen, 'persona');
    const first = c.recentSessions.texts;
    s.page('chat'); c.recentsCapture('chat', 'persona');
    assert.equal(c.recentSessions.texts, first, 'same-app route changes do not replace its saved card');
    s.capture('oaFinance'); s.capture('chat');
    assert.deepEqual(Array.from(c.recentOrder), ['texts', 'oa']);
    assert.equal(c.recentSessions.texts.screen, 'chat');
    c.shownScreenId = 'persona'; c.recentsCapture('chat', 'home');
    assert.equal(c.recentSessions.texts.screen, 'chat');
    c.playedYoung = true; s.capture('bookread');
    assert.equal(c.recentSessions.booklet, undefined);
});

test('resuming restores route state, keeps the outgoing app and isolates characters', () => {
    const s = setup(), c = s.c;
    c.draft = 'unsent conversation'; s.capture('chat');
    s.page('oa'); c.draft = 'company form';
    c.recentsResume('texts');
    assert.deepEqual(s.opened, ['chat']);
    assert.equal(c.draft, 'unsent conversation');
    assert.equal(c.recentSessions.oa.state.draft, 'company form');
    assert.equal(c.recentsPending, c.recentSessions.texts);
    c.draft = 'reset by navigation'; c.recentsRestorePending('oa');
    assert.equal(c.draft, 'reset by navigation');
    c.recentsRestorePending('chat');
    assert.equal(c.draft, 'unsent conversation');
    assert.equal(c.recentsSkipCapture, false, 'openNow consumes the one-time capture skip');
    c.playedId = '2'; c.draft = 'other character';
    c.recentsResume('texts'); c.recentsRestorePending('chat');
    assert.deepEqual(s.opened, ['chat']);
    assert.equal(c.draft, 'other character');
    c.recentsShow(false);
    assert.equal(c.recentCards.length, 0);
    c.recentsClear();
    assert.equal(Object.keys(c.recentSessions).length, 0);
    assert.equal(c.recentsPending, null);
    assert.equal(c.recentsVisible, false);
});

test('an uninstalled app or removed route cannot be resumed from a retained session', () => {
    for (const reason of ['uninstalled', 'removed route']) {
        const s = setup(), c = s.c;
        s.capture('chat'); s.page('home');
        if (reason === 'uninstalled') s.installed.delete('texts');
        else delete c.screens.chat;
        c.recentsResume('texts');
        assert.deepEqual(s.opened, [], reason);
        assert.equal(c.recentsPending, null);
        assert.deepEqual(s.restored, []);
    }
});

test('consecutive bottom-bar switches walk A to B to C and back to B without alternating A and B', () => {
    const s = setup(), c = s.c;
    s.capture('bookread'); s.capture('oa'); s.capture('chat');
    for (const [direction, target] of [[1, 'oa'], [1, 'bookread'], [-1, 'oa']]) {
        c.recentsSwitch(direction);
        assert.equal(c.current, target);
        s.page(target);
        c.recentsHydrate(target);
    }
    assert.deepEqual(s.opened, ['oa', 'bookread', 'oa']);
});

test('bottom-bar switching from home opens the most recent app in either direction', () => {
    for (const direction of [1, -1]) {
        const s = setup(), c = s.c;
        s.capture('chat'); s.capture('oaFinance'); s.page('home');
        c.recentsSwitch(direction);
        assert.deepEqual(s.opened, ['oaFinance']);
        assert.equal(c.current, 'oaFinance');
        assert.equal(c.recentSessions.oa.screen, 'oaFinance');
    }
});

test('bottom-bar switching stops at both ends and does nothing without an eligible session', () => {
    const s = setup(), c = s.c;
    s.capture('oa'); s.capture('chat');
    c.recentsSwitch(-1);
    assert.deepEqual(s.opened, [], 'the newest app has no newer neighbour');
    c.recentsSwitch(1); s.page('oa'); c.recentsHydrate('oa');
    c.recentsSwitch(1);
    assert.deepEqual(s.opened, ['oa'], 'the oldest app must not wrap to the newest');
    c.recentsSwitch(-1); s.page('chat'); c.recentsHydrate('chat');
    c.recentsSwitch(-1);
    assert.deepEqual(s.opened, ['oa', 'chat'], 'returning to the newest app preserves the boundary');
    for (const unavailable of ['empty', 'other character', 'uninstalled']) {
        const empty = setup();
        if (unavailable !== 'empty') empty.capture('chat');
        empty.page('home');
        if (unavailable === 'other character') empty.c.playedId = '2';
        if (unavailable === 'uninstalled') empty.installed.delete('texts');
        empty.c.recentsSwitch(1); empty.c.recentsSwitch(-1);
        assert.deepEqual(empty.opened, [], unavailable);
    }
});

test('previews strip IDs, focus and media while passwords never enter saved fields or snapshots', () => {
    const s = setup(), c = s.c, page = s.page('ai');
    const draft = s.field(page, 'model', 'text', 'my model');
    const password = s.field(page, 'key', 'password', 'do-not-retain-this-key');
    password.setAttribute('value', password.value); password.setAttribute('autofocus', '');
    s.field(page, 'file', 'file', 'private-file'); s.field(page, 'hidden', 'hidden', 'internal-token');
    draft.addEventListener('input', () => assert.fail('a clone must not carry live handlers'));
    for (const tag of ['video', 'audio', 'iframe']) {
        const media = page.appendChild(element(tag));
        media.setAttribute('id', tag); media.setAttribute('src', 'media-file'); media.setAttribute('autoplay', '');
        media.appendChild(element('source')).setAttribute('src', 'child-file');
    }
    c.recentsCapture('ai', 'home');
    const session = c.recentSessions.ai, shot = session.shot.node;
    assert.equal(session.fields.length, 1);
    assert.equal(session.fields[0].value, 'my model');
    assert.equal(JSON.stringify(session.fields).includes(password.value), false);
    for (const n of [shot].concat(shot.querySelectorAll('*'))) {
        assert.equal(n.id, '');
        assert.equal(n.getAttribute('autofocus'), null);
        if (n.tagName === 'INPUT') assert.equal(n.disabled, true);
    }
    const copied = shot.querySelectorAll('input');
    assert.equal(copied[0].value, 'my model');
    assert.equal(copied[0].events.input, undefined);
    assert.equal(copied[1].value, '');
    assert.equal(copied[1].getAttribute('value'), null);
    for (const media of shot.querySelectorAll('video, audio, iframe')) {
        assert.equal(media.getAttribute('src'), null);
        assert.equal(media.getAttribute('autoplay'), null);
        assert.equal(media.children.length, 0);
    }
    assert.equal(password.value, 'do-not-retain-this-key', 'sanitizing a copy leaves the live form intact');
});

test('closing a card removes its pending restore and stops only phone-scoped booklet audio', () => {
    for (const scope of ['phone', 'focus']) {
        const s = setup(), c = s.c;
        s.capture('bookread'); c.recentsPending = c.recentSessions.booklet; c.bkMusic = { scope };
        c.recentsShow(false); s.frame();
        const card = c.recentCards[0].node;
        card.querySelectorAll('.ph-recent-close')[0].tap(event('click'));
        assert.ok(c.recentSessions.booklet, 'the card stays present during its upward exit');
        s.advance(320); s.frame();
        assert.equal(c.recentSessions.booklet, undefined);
        assert.equal(c.recentOrder.length, 0);
        assert.equal(c.recentsPending, null);
        assert.deepEqual(s.stopped, scope === 'phone' ? ['app closed'] : []);
        c.recentsCapture('bookread', 'home');
        assert.equal(c.recentSessions.booklet, undefined, 'leaving the closed live page must not recreate its card');
    }
});

function deck() {
    const s = setup();
    s.capture('chat'); s.capture('oa'); s.capture('bookread');
    s.page('home'); s.c.recentsShow(false); s.frame();
    return s;
}

test('horizontal drag pages the deck without activating the card on mouseup', () => {
    const s = deck(), c = s.c, card = c.recentCards[0].node;
    card.dispatchEvent(event('mousedown'));
    s.doc.dispatchEvent(event('mousemove', { clientX: 90, clientY: 302 }));
    s.doc.dispatchEvent(event('mouseup'));
    card.tap(event('click'));
    assert.equal(c.recentIndex, 1);
    assert.equal(c.recentOrder.length, 3);
    assert.deepEqual(s.opened, []);
    s.advance(600); s.frame();
    c.recentCards[1].node.tap(event('click'));
    assert.deepEqual(s.opened, ['oa']);
});

test('an upward drag closes a card while downward or cancelled drags keep it', () => {
    for (const mode of ['up', 'down', 'cancel']) {
        const s = deck(), c = s.c, card = c.recentCards[0].node;
        card.dispatchEvent(event('mousedown'));
        s.doc.dispatchEvent(event('mousemove', { clientY: mode === 'down' ? 410 : 190 }));
        if (mode === 'cancel') s.win.dispatchEvent(event('blur'));
        else s.doc.dispatchEvent(event('mouseup'));
        card.tap(event('click'));
        assert.equal(c.recentOrder.length, 3, 'dismissal keeps the card until its exit finishes');
        s.advance(320); s.frame();
        assert.equal(c.recentOrder.length, mode === 'up' ? 2 : 3, mode);
        assert.equal(!!c.recentSessions.booklet, mode !== 'up', mode);
        assert.deepEqual(s.opened, []);
        assert.equal(c.recentDrag, null);
    }
});

test('hydrate restores only matching fresh controls and emits input without restoring passwords', () => {
    const s = setup(), c = s.c;
    let page = s.page('chat');
    s.field(page, 'draft', 'textarea', 'retained draft');
    s.field(page, 'secret', 'password', 'private');
    s.content.scrollTop = 140;
    const oldScroll = page.appendChild(element('div', 'messages')); oldScroll.id = 'messages'; oldScroll.scrollTop = 55;
    c.recentsCapture('chat', 'oa'); c.recentsPending = c.recentSessions.texts;
    page = s.page('chat');
    const fresh = s.field(page, 'draft', 'textarea');
    const password = s.field(page, 'secret', 'password', 'fresh key');
    const scroll = page.appendChild(element('div', 'messages')); scroll.id = 'messages';
    const inputs = []; fresh.addEventListener('input', e => inputs.push([fresh.value, e.bubbles]));
    s.content.scrollTop = 0;
    c.recentsHydrate('oa');
    assert.equal(fresh.value, '');
    assert.ok(c.recentsPending);
    c.playedId = '2'; c.recentsHydrate('chat');
    assert.equal(fresh.value, '');
    c.playedId = '1'; c.recentsHydrate('chat');
    assert.equal(fresh.value, 'retained draft');
    assert.equal(password.value, 'fresh key');
    assert.deepEqual(inputs, [['retained draft', true]]);
    assert.equal(c.recentsPending, null);
    assert.equal(s.content.scrollTop, 140);
    assert.equal(scroll.scrollTop, 55);
    c.recentsHydrate('chat');
    assert.equal(inputs.length, 1, 'hydration happens only once');
    c.current = 'oa'; c.openSeq++; s.content.scrollTop = 777;
    s.frame(); s.timers();
    assert.equal(s.content.scrollTop, 777, 'scheduled scroll restores cannot affect a newer navigation');
});

test('a changed control fingerprint cannot receive another target draft', () => {
    const s = setup(), c = s.c;
    s.field(s.page('chat'), 'draft', 'textarea', 'for the original person');
    c.recentsCapture('chat', 'oa'); c.recentsPending = c.recentSessions.texts;
    const different = s.field(s.page('chat', 'Different conversation'), 'draft', 'textarea', 'new message');
    let inputs = 0; different.addEventListener('input', () => inputs++);
    c.recentsHydrate('chat');
    assert.equal(different.value, 'new message');
    assert.equal(inputs, 0);
});

test('entry starts at the transformed live window and waits for nonzero deck and preview dimensions', () => {
    const s = setup(), c = s.c;
    s.root.rect = { left: 100, top: 80, width: 720, height: 1300 };
    s.root.clientLeft = 12; s.root.clientTop = 12;
    s.content.offsetHeight = 600;
    s.content.rect = { left: 160, top: 240, width: 540, height: 900 };
    c.headHeight = () => 40;
    let cleared = 0; c.swipeClear = () => cleared++;
    const entry = { win: { w: 360, h: 640, headH: 40 }, frame: { s: 0.75, x: 777, y: 888, r: 20 } };
    c.recentsShow(true, entry);
    const hero = c.recentsHero.node;
    assert.equal(hero.parentNode, s.root, 'the handoff is not clipped by the deck');
    assert.equal(hero.style.transform, 'translate(18px,38px) scale(0.75)', 'actual viewport bounds already include the gesture transform');
    assert.equal(s.root.classList.contains('recents-open'), false, 'the live page stays visible before layout');
    c.recentsDeck.clientWidth = 0; c.recentsDeck.clientHeight = 0;
    s.frame(); s.frame();
    assert.equal(c.recentsHero.node, hero);
    assert.equal(c.recentCards[0].place, undefined);
    assert.equal(hero.style.transform, 'translate(18px,38px) scale(0.75)');
    assert.equal(cleared, 0);
    c.recentsDeck.clientWidth = 360; c.recentsDeck.clientHeight = 600;
    const preview = c.recentCards[0].node.querySelector('.ph-recent-preview');
    preview.offsetWidth = 0;
    preview.rect = { left: 200, top: 300, width: 500, height: 888 };
    s.frame(); s.frame();
    assert.equal(s.root.classList.contains('recents-open'), false, 'a laid-out deck with an unmeasured preview still waits');
    preview.offsetWidth = 250; s.frame();
    assert.equal(s.root.classList.contains('recents-open'), true);
    assert.equal(hero.style.transform, 'translate(18px,38px) scale(0.75)');
    s.advance(240); s.frame();
    assert.notEqual(hero.style.transform, 'translate(18px,38px) scale(0.75)');
    assert.equal(c.recentsAnimating, true);
    s.advance(260); s.frame();
    assert.equal(c.recentsHero, null);
    assert.equal(c.recentsAnimating, false);
    assert.equal(cleared, 1);
    assert.equal(preview.style.visibility, '');
});

test('animation heroes contain only inert copies and preserve the snapshot scroll positions', () => {
    const s = setup(), c = s.c, page = s.page('chat');
    const action = page.appendChild(element('button', '', 'Send')); action.id = 'send';
    action.tap = () => assert.fail('a hero must not retain the live action');
    action.addEventListener('click', action.tap);
    s.field(page, 'draft', 'textarea', 'still editable in the live page');
    page.scrollTop = 120;
    c.recentsCapture('chat', 'home');
    const session = c.recentSessions.texts;
    session.shot.node.querySelector('.page').scrollTop = 120;
    const hero = c.recentMakeHero(session, { x: 5, y: 6, w: 270, h: 488 }).node;
    assert.match(hero.style.cssText, /pointer-events:none/);
    assert.equal(hero.querySelector('.page').scrollTop, 120);
    for (const n of hero.querySelectorAll('*')) {
        assert.equal(n.id, '');
        assert.equal(n.tap, undefined);
        assert.deepEqual(n.events, {});
    }
    assert.equal(hero.querySelector('textarea').disabled, true);
    assert.equal(hero.querySelector('textarea').value, 'still editable in the live page');
    assert.equal(action.parentNode, page);
    assert.equal(typeof action.tap, 'function');
});

test('resuming a card marks only its navigation as recentsOpening', () => {
    const s = deck(), c = s.c;
    c.recentsResume('texts');
    assert.deepEqual(s.opened, ['chat']);
    assert.deepEqual(s.opening, [true], 'openNow must suppress the ordinary launch or page-slide transition');
    assert.equal(c.recentsOpening, false);
    assert.equal(c.recentsAnimating, true);
    assert.ok(c.recentsHero);
    c.recentsHide();
    c.openNow('oa');
    assert.deepEqual(s.opening, [true, false], 'later ordinary navigation must not inherit the suppression');
});

test('an expanded card remains visible until its resumed page has hydrated', () => {
    const s = deck(), c = s.c;
    c.busy = true;
    c.recentsResume('texts');
    const hero = c.recentsHero.node;
    s.advance(540); s.frame();
    assert.equal(c.recentsHero.node, hero);
    assert.equal(c.recentsAnimating, true);
    s.page('chat'); c.recentsHydrate('chat'); c.busy = false;
    s.timers();
    assert.equal(c.recentsHero, null);
    assert.equal(c.recentsAnimating, false);
    assert.equal(s.root.classList.contains('recents-open'), false);
});

test('an expanded card also waits between load retries while its page is still unavailable', () => {
    const s = deck(), c = s.c;
    c.busy = true; c.recentsResume('texts');
    c.busy = false;
    s.advance(540); s.frame();
    assert.ok(c.recentsPending, 'a failed read has not hydrated the resumed page');
    assert.ok(c.recentsHero, 'the retry gap must not reveal a blank or stale page');
    s.page('chat'); c.recentsHydrate('chat'); s.timers();
    assert.equal(c.recentsHero, null);
});

test('a new drag continues from the visible horizontal or vertical spring-back offset', () => {
    for (const axis of ['x', 'y']) {
        const s = deck(), c = s.c, card = c.recentCards[0].node;
        card.dispatchEvent(event('mousedown'));
        s.doc.dispatchEvent(event('mousemove', axis === 'x' ? { clientX: 170 } : { clientY: 250 }));
        s.doc.dispatchEvent(event('mouseup'));
        s.advance(100); s.frame();
        const before = axis === 'x' ? c.recentOffsetX : c.recentOffsetY;
        assert.ok(before < 0 && before > (axis === 'x' ? -30 : -50));
        card.dispatchEvent(event('mousedown'));
        s.doc.dispatchEvent(event('mousemove', axis === 'x' ? { clientX: 190 } : { clientY: 290 }));
        assert.equal(axis === 'x' ? c.recentOffsetX : c.recentOffsetY, before - 10);
        s.frame();
        assert.equal(axis === 'x' ? c.recentOffsetX : c.recentOffsetY, before - 10, 'the interrupted animation cannot write another frame');
    }
});
