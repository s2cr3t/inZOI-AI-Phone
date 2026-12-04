'use strict';
// Offline tests for the phone's Settings > 家人心事 (ui/phone/saved/stories.cfg): switched off, no
// story is told or moved and a running one is held without running out; with 主动提起 off, the
// contact keeps their story to themselves until asked, and one that runs out leaves no grudge.
// Everything is written under a temporary folder; no game, no API, no player data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stories, cleanArc } = require('../lib/stories');

const log = { info() {}, warn() {}, debug() {} };
const pair = { key: '20522-20524', playerId: '20522', partnerId: '20524' };

function arcRaw() {
    return {
        title: '门后面的画', kind: '惊喜', premise: '在后门那面墙上偷偷画一幅花，想给妈妈一个惊喜', want: '希望妈妈先别看',
        beats: [
            { show: '让妈妈别擦门后面那块地方', next: '妈妈问起在弄什么' },
            { show: '手上沾了紫色颜料，问颜色怎么调', next: '妈妈关心她在画什么' },
            { show: '说画坏了一朵花，想改', next: '妈妈出主意' }
        ],
        good: '画好了，妈妈很感动', bad: '画没完成', days: 4
    };
}

function setup(t, phone, base) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stories-settings-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const phoneDir = path.join(root, 'ui', 'phone');
    const cfg = Object.assign({ enabled: true, gap_days: 1, drift_days: 2, rewards: true, mend_days: 2 }, base || {});
    const missed = [];
    const d = {
        log,
        cfg: { stories: cfg, mailbox: { dir: path.join(phoneDir, 'sms') } },
        memory: { addFacts() {} },
        ties: { storyMissed(p, title) { missed.push(title); return { id: 'grudge-1' }; } },
        storyEnded(p, done) { stories.endings.push(done); },
        storyAdvanced() {}
    };
    const stories = new Stories(d);
    stories.endings = [];
    stories.missed = missed;
    stories.phoneSet = (v) => {
        fs.mkdirSync(path.join(phoneDir, 'saved'), { recursive: true });
        fs.writeFileSync(path.join(phoneDir, 'saved', 'stories.cfg'), JSON.stringify(v));
    };
    stories.boardOf = () => JSON.parse(fs.readFileSync(path.join(phoneDir, 'stories', 'board.cfg'), 'utf8'));
    if (phone) stories.phoneSet(phone);
    stories.configure(path.join(root, 'data'));
    t.after(() => { if (stories.publishTimer) clearTimeout(stories.publishTimer); });
    const s = stories.load(pair.key);
    s.active = cleanArc(arcRaw(), 3);
    stories.save(pair.key, s);
    return stories;
}

const snap = (day) => ({
    env: { day, hour: 9, minute: 0 }, role: 'child',
    player: { gender: 'Female', firstName: '会荣' }, partner: { gender: 'Female', name: '钟亚廷' }
});

test('without the phone setting everything is as before: on, and brought up by the contact', (t) => {
    const stories = setup(t);
    assert.equal(stories.cfg.enabled, true);
    assert.equal(stories.cfg.proactive, true);
    assert.equal(stories.mustOf(pair, 3), 'surface');
    assert.match(stories.block(pair, snap(3)), /今天还可以自然地流露 2 次/);
});

test('switched off on the phone: no prompt, no forced reply, no new story, no heart', (t) => {
    const stories = setup(t, { enabled: false, proactive: true });
    assert.equal(stories.cfg.enabled, false);
    assert.equal(stories.paused(), true);
    assert.equal(stories.block(pair, snap(3)), '');
    assert.equal(stories.rule(pair, 3), '');
    assert.equal(stories.mustOf(pair, 3), '');
    assert.equal(stories.heart(pair.key), null);
    stories.fromReply(pair, snap(3), { step: 'next', why: '妈妈问起' }, true, {});
    assert.equal(stories.load(pair.key).active.stage, 0, 'a reply does not move a story that is switched off');
});

test('a story switched off on the phone waits without running out, and goes on when switched back on', (t) => {
    const stories = setup(t, { enabled: false });
    const s = stories.load(pair.key);
    s.active.endsBy = 5;
    s.active.lastMoveDay = 3;
    stories.save(pair.key, s);
    stories.tick(pair, { day: 4 });
    stories.tick(pair, { day: 9 });
    stories.tick(pair, { day: 12 });
    let a = stories.load(pair.key).active;
    assert.ok(a, 'still running while off');
    assert.equal(a.stage, 0, 'it did not drift while off');
    assert.equal(a.endsBy, 13, 'eight days held: the deadline moved by eight');
    assert.equal(a.lastMoveDay, 11);
    assert.equal(stories.endings.length, 0);
    stories.phoneSet({ enabled: true, proactive: true });
    stories.tick(pair, { day: 12 });
    a = stories.load(pair.key).active;
    assert.equal(a.heldDay, undefined, 'back on: no longer held');
    assert.equal(a.endsBy, 13);
    assert.equal(stories.endings.length, 0, 'it picks up where it was instead of ending');
});

test('the service config still wins: off in config.json stays off whatever the phone says', (t) => {
    const stories = setup(t, { enabled: true, proactive: true }, { enabled: false });
    assert.equal(stories.cfg.enabled, false);
    assert.equal(stories.paused(), false, 'not the player who switched it off');
    stories.publish();
    assert.equal(stories.boardOf().off, 'service');
});

test('the Stories page is told who switched it off and whether the contact brings it up', (t) => {
    const stories = setup(t, { enabled: false });
    stories.publish();
    let board = stories.boardOf();
    assert.equal(board.enabled, false);
    assert.equal(board.off, 'phone');
    stories.phoneSet({ enabled: true, proactive: false });
    stories.publish();
    board = stories.boardOf();
    assert.equal(board.enabled, true);
    assert.equal(board.off, '');
    assert.equal(board.proactive, false);
});

test('only when asked: the reply is never made to bring the story up or move it on', (t) => {
    const stories = setup(t, { enabled: true, proactive: false });
    assert.equal(stories.mustOf(pair, 3), '', 'no surface');
    const block = stories.block(pair, snap(3));
    assert.match(block, /你现在不主动提这件事：不暗示、不说漏嘴，也不把话题往这上面带，妈妈聊什么你就接着聊什么/);
    assert.match(block, /只有妈妈自己问起你最近怎么了、在忙什么、是不是有心事，才照实说/);
    assert.doesNotMatch(block, /今天还可以自然地流露/);
    assert.doesNotMatch(block, /藏着、暗示、憋不住说漏嘴/);
    const rule = stories.rule(pair, 3);
    assert.match(rule, /这件心事你现在不主动提：对方没问起，"hint" 就写 false，消息里也不要提/);
    assert.doesNotMatch(rule, /这次回复要带出这件心事/);
    // The player asked and the contact told: that is a clue, but the next reply is not forced on.
    stories.fromReply(pair, snap(3), { step: 'stay', hint: true, clue: '说门后面那块别擦' }, true, {});
    assert.equal(stories.load(pair.key).active.clues.length, 1);
    assert.equal(stories.mustOf(pair, 3), '', 'no advance either');
    // When the player does take it up, the answer's own story field still moves it on.
    stories.fromReply(pair, snap(3), { step: 'next', why: '妈妈问她在画什么' }, true, {});
    assert.equal(stories.load(pair.key).active.stage, 1);
});

test('only when asked: a story nobody asked about runs out without a grudge', (t) => {
    const quiet = setup(t, { enabled: true, proactive: false });
    quiet.tick(pair, { day: 20 });
    assert.equal(quiet.endings.length, 1);
    assert.equal(quiet.endings[0].how, 'ran out of days');
    assert.deepEqual(quiet.missed, [], 'no grudge');
    const told = setup(t);
    told.tick(pair, { day: 20 });
    assert.deepEqual(told.missed, ['门后面的画'], 'brought up by the contact and ignored: it still stings');
});

test('a phone file being written (not JSON yet) keeps the last setting', (t) => {
    const stories = setup(t, { enabled: true, proactive: false });
    assert.equal(stories.cfg.proactive, false);
    fs.writeFileSync(stories.settingsFile(), '{"enabled":tr');
    assert.equal(stories.cfg.proactive, false);
    assert.equal(stories.cfg.enabled, true);
});
