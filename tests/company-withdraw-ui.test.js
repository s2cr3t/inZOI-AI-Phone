'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function setup() {
    let nodes = [];
    const saved = [];
    const notes = [];
    function node(tag, cls, text) {
        const n = { tag, cls, text, children: [], events: {}, attrs: {},
            appendChild(child) { this.children.push(child); return child; },
            setAttribute(key, value) { this.attrs[key] = value; },
            addEventListener(key, fn) { this.events[key] = fn; } };
        nodes.push(n);
        return n;
    }
    const c = { node, card: (title) => node('div', '', title), applyUiFont() {},
        onTap: (n, fn) => { n.tap = fn; }, refresh() {}, setNote: (text) => notes.push(text),
        document: { getElementById: (id) => nodes.find((n) => n.id === id) },
        SOUND_SECTION: 'saved', saveJson(key, value) { saved.push(JSON.parse(JSON.stringify(value))); return Promise.resolve(); } };
    vm.createContext(c);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/phone/06-oa.js'), 'utf8'), c);
    const run = { companyId: '900', cash: 1000, withdraw: null, deposit: null };
    const render = (kind = 'withdraw') => {
        nodes = [];
        if (kind !== 'deposit') c.oaWithdrawCard(run, { memberId: '1' });
        if (kind !== 'withdraw') c.oaDepositCard(run, { memberId: '1' });
    };
    const click = (label) => {
        const n = nodes.find((x) => x.text === label && x.tap);
        assert.ok(n, 'button: ' + label);
        n.tap({ stopPropagation() {} });
    };
    const type = (value, kind = 'withdraw') => {
        const n = nodes.find((x) => x.id === 'oa-' + kind + '-amount');
        n.value = value;
        n.events.input();
    };
    return { c, run, render, click, type, saved, notes, nodes: () => nodes };
}

test('withdrawal requires confirmation and saves one company-scoped request', async () => {
    const s = setup();
    s.render();
    s.type('250');
    s.click('提现');
    assert.equal(s.saved.length, 0);
    s.render();
    s.click('确认提现');
    s.click('确认提现');
    await Promise.resolve();
    assert.equal(s.saved.length, 1, 'double tap cannot submit twice');
    assert.equal(s.saved[0].withdraw['900'].amount, 250);
    assert.equal(s.saved[0].withdraw['900'].manager, '1');
    assert.ok(s.saved[0].withdraw['900'].at > 0);
    s.render();
    assert.equal(s.nodes().some((n) => n.tag === 'input'), false, 'pending request blocks new withdrawal');
});

test('withdrawal rejects invalid amounts and reconfirms an edited amount', () => {
    const s = setup();
    s.render();
    for (const bad of ['', '0', '-1', '1.5', '1e2', 'NaN', '1001']) {
        s.type(bad);
        s.click('提现');
        assert.equal(s.c.oaWithdrawArm, null, bad);
    }
    assert.equal(s.notes.length, 7);
    s.type('100');
    s.click('提现');
    s.render();
    s.type('200');
    s.click('确认提现');
    assert.equal(s.saved.length, 0);
    assert.equal(s.c.oaWithdrawArm.amount, 200);
    s.render();
    s.click('取消');
    assert.equal(s.c.oaWithdrawArm, null);
});

test('persisted request survives reading settings and unresolved results stay blocked', () => {
    const s = setup();
    s.c.oaMgReadMine({ withdraw: { 900: { at: 12, manager: '1', amount: 100 } } });
    for (const state of ['applying', 'uncertain']) {
        s.run.withdraw = { at: 12, amount: 100, state, text: '等待处理结果' };
        s.render();
        assert.equal(s.nodes().some((n) => n.tag === 'input'), false, state);
        assert.ok(s.nodes().some((n) => n.text === '等待处理结果'));
    }
    s.run.withdraw = { at: 12, state: 'failed', text: '未到账，已退回公司' };
    s.render();
    assert.ok(s.nodes().some((n) => n.tag === 'input'));
    assert.equal(s.c.oaMgmt.withdraw['900'].amount, 100);
});

test('withdrawal accepts the native int32 maximum and rejects one above it', async () => {
    const s = setup();
    s.run.cash = 2147483648;
    s.render();
    s.type('2147483648');
    s.click('提现');
    assert.equal(s.c.oaWithdrawArm, null);
    assert.equal(s.saved.length, 0);
    s.type('2147483647');
    s.click('提现');
    s.render();
    s.click('确认提现');
    await Promise.resolve();
    assert.equal(s.saved[0].withdraw['900'].amount, 2147483647);
});

test('save failure restores the previous request and permits retry', async () => {
    const s = setup();
    const previous = { at: 12, manager: '1', amount: 50 };
    s.c.oaMgmt.withdraw['900'] = previous;
    s.run.withdraw = { at: 12, state: 'failed', text: '上次失败' };
    s.c.saveJson = () => Promise.reject(new Error('disk full'));
    s.render();
    s.type('100');
    s.click('提现');
    s.render();
    s.click('确认提现');
    await Promise.resolve();
    assert.equal(s.c.oaMgmt.withdraw['900'], previous);
    assert.equal(s.c.oaWithdrawSaving, false);
    s.render();
    assert.ok(s.nodes().some((n) => n.tag === 'input'));
    assert.match(s.notes[0], /没保存上/);
});

test('deposit works with an empty or overdrawn company and reconfirms edited amounts', async () => {
    for (const cash of [0, -100]) {
        const s = setup();
        s.run.cash = cash;
        s.render('deposit');
        s.type('200', 'deposit');
        s.click('注资');
        assert.equal(s.saved.length, 0);
        s.render('deposit');
        s.type('300', 'deposit');
        s.click('确认注资');
        assert.equal(s.saved.length, 0, 'editing the amount needs another confirmation');
        s.render('deposit');
        s.click('确认注资');
        s.click('确认注资');
        await Promise.resolve();
        assert.equal(s.saved.length, 1);
        assert.equal(s.saved[0].deposit['900'].amount, 300);
        assert.equal(s.saved[0].deposit['900'].manager, '1');
        assert.equal(s.saved[0].withdraw['900'], undefined);
    }
});

test('deposit validates integer amounts and the native limit independently of company cash', async () => {
    const s = setup();
    s.run.cash = 0;
    s.render('deposit');
    for (const value of ['', '0', '-1', '1.5', '1e2', '2147483648']) {
        s.type(value, 'deposit');
        s.click('注资');
        assert.equal(s.c.oaWithdrawArm, null, value);
    }
    assert.equal(s.notes.length, 6);
    s.type('2147483647', 'deposit');
    s.click('注资');
    s.render('deposit');
    s.click('确认注资');
    await Promise.resolve();
    assert.equal(s.saved[0].deposit['900'].amount, 2147483647);
});

test('pending, applying and uncertain transfers lock both forms until a final result', () => {
    for (const kind of ['withdraw', 'deposit']) {
        const s = setup();
        s.c.oaMgReadMine({ [kind]: { 900: { at: 12, manager: '1', amount: 100 } } });
        for (const state of [null, 'applying', 'uncertain']) {
            s.run[kind] = state ? { at: 12, amount: 100, state, text: '等待结果' } : null;
            s.render('both');
            assert.equal(s.nodes().some((n) => n.tag === 'input'), false, kind + ':' + state);
        }
        for (const state of ['done', 'failed']) {
            s.run[kind] = { at: 12, amount: 100, state, text: '结果已确认' };
            s.render('both');
            assert.equal(s.nodes().filter((n) => n.tag === 'input').length, 2, kind + ':' + state);
        }
    }
});

test('submitting either form blocks the other before the screen redraws', async () => {
    for (const [kind, label, other] of [['withdraw', '提现', '注资'], ['deposit', '注资', '提现']]) {
        const s = setup();
        s.render('both');
        s.type('100', kind);
        s.click(label);
        s.render('both');
        s.click('确认' + label);
        s.click(other);
        await Promise.resolve();
        s.click(other);
        assert.equal(s.saved.length, 1);
        assert.equal(s.saved[0][kind]['900'].amount, 100);
        s.run[kind] = { at: s.saved[0][kind]['900'].at, state: 'done', text: '完成' };
        s.render('both');
        assert.equal(s.nodes().filter((n) => n.tag === 'input').length, 2);
    }
});

test('a failed deposit save restores the prior request and preserves the withdrawal record', async () => {
    const s = setup();
    const previous = { at: 12, manager: '1', amount: 50 };
    const withdrawn = { at: 11, manager: '1', amount: 20 };
    s.c.oaMgReadMine({ deposit: { 900: previous }, withdraw: { 900: withdrawn } });
    s.run.deposit = { at: 12, state: 'failed', text: '家庭资金不足' };
    s.run.withdraw = { at: 11, state: 'done', text: '已到账' };
    s.c.saveJson = () => Promise.reject(new Error('disk full'));
    s.render('both');
    s.type('100', 'deposit');
    s.click('注资');
    s.render('both');
    s.click('确认注资');
    await Promise.resolve();
    assert.equal(s.c.oaMgmt.deposit['900'], previous);
    assert.equal(s.c.oaMgmt.withdraw['900'], withdrawn);
    assert.equal(s.c.oaWithdrawSaving, false);
    s.render('both');
    assert.equal(s.nodes().filter((n) => n.tag === 'input').length, 2);
    assert.match(s.notes[0], /注资请求没保存上/);
});
