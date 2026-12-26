'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function element(tag, cls) {
    return {
        tagName: tag, className: cls || '', children: [], value: '', currentTime: 0,
        appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
        insertBefore(n, before) { n.parentNode = this; this.children.splice(this.children.indexOf(before), 0, n); return n; },
        removeChild(n) { this.children.splice(this.children.indexOf(n), 1); n.parentNode = null; },
        get firstChild() { return this.children[0]; }, get lastChild() { return this.children[this.children.length - 1]; },
        getElementsByClassName(name) { return this.children.filter(n => n.className === name); },
        setAttribute() {}, getAttribute() { return 400; }, addEventListener() {}, dispatchEvent() {}, pause() { this.paused = true; }
    };
}

function setup(file) {
    const timers = new Map(), intervals = new Map(), calls = [], sends = [];
    let next = 0, now = 100000, seq = now * 10;
    const composer = element('div'), field = composer.appendChild(element('div', 'sms-field'));
    const box = field.appendChild(element('textarea')); box.id = 'sms-box';
    const mic = field.appendChild(element('button', 'sms-mic')); mic._shows = 'mic';
    const find = (n, id) => n.id === id ? n : n.children.map(c => find(c, id)).find(Boolean);
    const host = element('div');
    const c = vm.createContext({
        Date: { now: () => now }, Promise, Math, JSON, String, Number, isFinite,
        current: 'chat', playedId: '1', smsContactId: '2', smsThread: '1-2', grpId: 'g1', smsPhotos: {}, recentsVisible: false,
        wf: { root: { _minimized: false } }, SMS_MOD: 'test', soundSettings: { volume: 80 }, soundGame: 1,
        document: { getElementById: id => find(composer, id), createElement: element, createEvent: () => ({ initEvent() {} }), addEventListener() {} },
        node: element, L: s => s, glyphSvg: () => element('svg'), glyphShape() {}, glyphPath() {}, onTap() {}, traceLoad() {},
        soundHostEl: () => host, soundStart: m => { m.paused = false; }, soundDrop: m => m.parentNode.removeChild(m),
        soft: p => p, call: (name, args) => { calls.push({ name, args }); return Promise.resolve({}); }, cfgValue: () => Promise.resolve(null),
        sendSms: () => sends.push(['chat', c.playedId, c.smsContactId, box.value]), sendGroup: () => sends.push(['group', c.playedId, c.grpId, box.value]),
        setTimeout: fn => { timers.set(++next, fn); return next; }, clearTimeout: id => timers.delete(id),
        setInterval: fn => { intervals.set(++next, fn); return next; }, clearInterval: id => intervals.delete(id)
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'phone', file), 'utf8'), c);
    return { c, box, host, calls, sends, intervals,
        show(state, text) { now++; c.voiceShow({ seq: ++seq, at: now, state, text }); },
        run(id) { const fn = timers.get(id); timers.delete(id); if (fn) fn(); },
        tick() { now++; }
    };
}

test('voice sends only to the conversation where recording started', () => {
    const x = setup('23-voice.js');
    x.show('listening'); x.show('heard', '你好');
    x.run(x.c.voiceTimer); x.run(x.c.voiceTimer);
    assert.deepEqual(x.sends, [['chat', '1', '2', '你好']]);
});

test('suspending cancels countdown and blocks late transcription from another chat', () => {
    const x = setup('23-voice.js');
    x.show('listening'); x.show('heard', '原来的草稿');
    const countdown = x.c.voiceTimer;
    x.c.voiceSuspend(); x.c.smsContactId = '3'; x.box.value = '新聊天';
    x.run(countdown);
    assert.deepEqual(x.sends, []);
    x.show('listening'); x.show('thinking');
    x.c.voiceSuspend(); x.c.smsContactId = '4'; x.box.value = '';
    x.c.voiceMicTap();
    assert.equal(x.c.voiceRec, 0, 'do not overlap an abandoned transcription');
    x.show('heard', '旧录音');
    assert.equal(x.box.value, '');
    assert.equal(x.c.voiceDiscard, false);
    x.show('listening'); x.show('heard', '新的录音');
    x.run(x.c.voiceTimer); x.run(x.c.voiceTimer);
    assert.deepEqual(x.sends, [['chat', '1', '4', '新的录音']]);
});

test('same-route target changes and character changes cannot receive late words', () => {
    for (const group of [false, true]) {
        const x = setup('23-voice.js');
        if (group) x.c.current = 'group';
        x.show('listening');
        if (group) x.c.grpId = 'g2'; else x.c.smsContactId = '3';
        x.show('heard', '不应写入');
        assert.equal(x.box.value, '');
        x.c.voicePoll();
        assert.equal(x.c.voiceTarget, null);
    }
    const x = setup('23-voice.js');
    x.show('listening'); x.c.playedId = '5'; x.show('heard', '不应写入');
    assert.equal(x.box.value, '');
});

test('recents excludes its retained chat box and in-flight polls expire on suspend', async () => {
    const x = setup('23-voice.js');
    let answer;
    x.c.cfgValue = () => new Promise(resolve => { answer = resolve; });
    x.c.voicePoll();
    x.c.recentsVisible = true; x.c.voiceSuspend();
    assert.equal(x.c.voiceBox(), null);
    answer({ seq: 1000010, at: 100000, state: 'listening' });
    await Promise.resolve();
    assert.equal(x.c.voiceTarget, null);
    assert.ok(x.calls.some(x => x.args.key === 'box' && JSON.parse(x.args.value).at === 0));
});

test('button recording is stopped on suspension', () => {
    const x = setup('23-voice.js');
    x.c.voiceMicTap(); x.c.recentsVisible = true; x.c.voiceSuspend();
    assert.deepEqual(x.calls.filter(x => x.args.key === 'request').map(x => JSON.parse(x.args.value).op), ['start', 'stop']);
    assert.equal(x.c.voiceRec, 0);
});

test('booklet playback stays on its permanent host when another app opens', () => {
    const x = setup('21-booklet.js');
    x.c.current = 'bookread';
    x.c.bkMusicPlay('test', null, x.c.bkPhoneKeep);
    const player = x.c.bkMusic;
    x.c.current = 'oa'; x.c.recentsVisible = true;
    x.intervals.get(player.watch)();
    assert.equal(x.c.bkMusic, player);
    assert.equal(player.media.parentNode, x.host);
    assert.equal(player.scope, 'phone');
    assert.equal(player.media.paused, false);
    x.c.wf.root._minimized = true; x.intervals.get(player.watch)();
    assert.equal(player.media.paused, true);
    x.c.wf.root._minimized = false; x.intervals.get(player.watch)();
    assert.equal(player.media.paused, false);
    x.c.bkMusicStop('task closed');
    assert.equal(x.c.bkMusic, null);
    assert.equal(x.intervals.size, 0);
    const stage = element('div');
    x.c.bkMusicPlay('stage', stage, () => 'on');
    assert.equal(x.c.bkMusic.scope, 'stage');
});
