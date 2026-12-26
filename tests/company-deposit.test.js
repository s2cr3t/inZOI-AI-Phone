'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Company } = require('../lib/company');
const { Career } = require('../lib/career');
const fsx = require('../lib/fsx');

function setup(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-deposit-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const transfers = [];
    const desk = { companyId: '900', rank: 5, maxRank: 5, hasNext: false, bossId: '' };
    const d = {
        log: { info() {}, warn() {} },
        game: { call: async (name) => name === 'entity_get_possessed' ? { entity_id: 1 } : { household_id: 20, members: [{ entity_id: 1 }] } },
        career: { fresh: async () => desk, request(actor, op, arg, done) {
            transfers.push({ actor, op, arg });
            const amount = Number(arg.split('/')[0]);
            done({ ok: true, actor, op, detail: 'debited_' + amount + '_1000_' + (1000 - amount) });
        } }
    };
    const service = new Company(d);
    service.configure(path.join(root, 'data'), path.join(root, 'phone'));
    const c = { cid: '900', manager: '1', appointedAt: 10, cash: 7500, name: '测试公司', staff: {}, history: [], requests: [], lastDay: 1 };
    service.data.byCompany[c.cid] = c;
    service.book(c, 'open', 0, '开始记账');
    service.save();
    const request = (over) => Object.assign({ at: 100, manager: '1', amount: 500 }, over);
    const saved = () => JSON.parse(fs.readFileSync(service.file, 'utf8')).byCompany['900'];
    const view = () => JSON.parse(fs.readFileSync(service.viewFile, 'utf8')).byManager['1'];
    const reload = () => {
        service.configure(path.dirname(service.file), path.dirname(path.dirname(service.viewFile)));
        return service.data.byCompany['900'];
    };
    return { service, c, d, transfers, request, saved, view, reload };
}

test('deposit persists the send marker before payment and books exactly the confirmed household debit', async (t) => {
    const { service, c, d, transfers, request, saved, view, reload } = setup(t);
    const send = d.career.request;
    d.career.request = (...args) => {
        assert.equal(saved().cash, 7500, 'company money is not created before the game debit');
        assert.equal(saved().deposit.state, 'applying');
        assert.equal(saved().deposit.sent, true);
        assert.equal(saved().ledger.length, 1);
        send(...args);
    };
    await service.takeDeposit(c, request());
    assert.deepEqual(transfers, [{ actor: '1', op: 'd', arg: '500/20' }]);
    assert.equal(c.cash, 8000);
    assert.equal(c.deposit.state, 'done');
    assert.equal(c.deposit.before, 1000);
    assert.equal(c.deposit.after, 500);
    assert.equal(view().deposit.state, 'done');
    assert.equal(view().cash, 8000);
    assert.equal(view().ledger.at(-1).kind, 'deposit');
    assert.equal(view().ledger.at(-1).amount, 500);
    assert.equal(view().ledger.at(-1).balance, 8000);
    assert.equal(saved().cash, 8000);
    await service.takeDeposit(c, request());
    const restored = reload();
    await service.takeDeposit(restored, request());
    assert.equal(transfers.length, 1, 'the persisted request is not charged again after restart');
    assert.equal(restored.ledger.length, 2);
});

test('invalid deposit amounts and manager requests never charge the household', async (t) => {
    const { service, c, transfers, request } = setup(t);
    let at = 100;
    for (const amount of [0, -1, 1.1, '500', NaN, Infinity, 2147483648]) {
        await service.takeDeposit(c, request({ at: at++, amount }));
        assert.equal(c.deposit.state, 'failed');
    }
    await service.takeDeposit(c, request({ at: at++, manager: '2' }));
    assert.equal(c.deposit.state, 'failed');
    assert.equal(c.cash, 7500);
    assert.equal(c.ledger.length, 1);
    assert.equal(transfers.length, 0);
});

test('deposit checks live company authority, played character and household membership', async (t) => {
    for (const change of [
        (d) => { d.career.fresh = async () => null; },
        (d) => { d.career.fresh = async () => ({ companyId: '901', rank: 5, maxRank: 5 }); },
        (d) => { d.game.call = async (name) => name === 'entity_get_possessed' ? { entity_id: 2 } : { household_id: 20, members: [{ entity_id: 1 }] }; },
        (d) => { d.game.call = async (name) => name === 'entity_get_possessed' ? { entity_id: 1 } : { household_id: 30, members: [{ entity_id: 2 }] }; }
    ]) {
        const { service, c, d, transfers, request } = setup(t);
        change(d);
        await service.takeDeposit(c, request());
        assert.equal(c.deposit.state, 'failed');
        assert.equal(c.cash, 7500);
        assert.equal(transfers.length, 0);
    }
});

test('failure to persist the sent marker prevents any game debit', async (t) => {
    const { service, c, transfers, request } = setup(t);
    const write = fsx.writeJson;
    t.mock.method(fsx, 'writeJson', (file, value, pretty) => {
        if (file === service.file && c.deposit && c.deposit.sent) throw new Error('disk full');
        return write(file, value, pretty);
    });
    await service.takeDeposit(c, request());
    assert.equal(c.deposit.state, 'failed');
    assert.equal(c.cash, 7500);
    assert.equal(c.ledger.length, 1);
    assert.equal(transfers.length, 0);
});

test('insufficient funds and explicit refusals add no company cash and permit a new request', async (t) => {
    for (const detail of ['refused_insufficient_funds', 'refused_household_changed', 'mod_not_running', 'bad_request']) {
        const { service, c, d, request, transfers } = setup(t);
        const send = d.career.request;
        d.career.request = (actor, op, arg, done) => done({ ok: false, actor, op, detail });
        await service.takeDeposit(c, request());
        assert.equal(c.deposit.state, 'failed', detail);
        assert.equal(c.cash, 7500);
        assert.equal(c.ledger.length, 1);
        d.career.request = send;
        await service.takeDeposit(c, request({ at: 101 }));
        assert.equal(c.deposit.state, 'done');
        assert.equal(c.cash, 8000);
        assert.equal(transfers.length, 1);
    }
});

test('unconfirmed, partial and mismatched debit results cannot credit the company or be retried', async (t) => {
    const replies = [
        undefined,
        { ok: false, detail: 'no_answer' },
        { ok: false, detail: 'game_reloaded' },
        { ok: false, detail: 'uncertain_balance' },
        { ok: true, actor: '1', op: 'd', detail: 'debited_500_1000_501' },
        { ok: true, actor: '1', op: 'd', detail: 'debited_499_1000_501' },
        { ok: true, actor: '2', op: 'd', detail: 'debited_500_1000_500' },
        { ok: true, actor: '1', op: 'm', detail: 'debited_500_1000_500' }
    ];
    for (const reply of replies) {
        const { service, c, d, request, reload } = setup(t);
        let sent = 0;
        d.career.request = (actor, op, arg, done) => { sent++; done(reply); };
        await service.takeDeposit(c, request());
        assert.equal(c.deposit.state, 'uncertain');
        assert.equal(c.cash, 7500);
        assert.equal(c.ledger.length, 1);
        await service.takeDeposit(c, request({ at: 101 }));
        const restored = reload();
        await service.takeDeposit(restored, request({ at: 102 }));
        assert.equal(sent, 1, 'unknown debit blocks another charge, including after restart');
        assert.equal(restored.deposit.at, 100);
    }
});

test('restart distinguishes a possibly sent debit from an interrupted preflight', async (t) => {
    for (const sent of [false, true]) {
        const { service, c, request, reload, transfers } = setup(t);
        c.deposit = Object.assign(request(), { state: 'applying', sent });
        service.save();
        const restored = reload();
        assert.equal(restored.deposit.state, sent ? 'uncertain' : 'failed');
        assert.equal(restored.cash, 7500);
        assert.equal(restored.ledger.length, 1);
        await service.takeDeposit(restored, request());
        assert.equal(transfers.length, 0, 'restart never replays the original request');
    }
});

test('a late debit acknowledgment settles the same persisted request after configure reloads it', async (t) => {
    const { service, c, d, request, saved, view, reload } = setup(t);
    let reply;
    let sent = 0;
    d.career.request = (actor, op, arg, done) => { sent++; reply = done; };
    const pending = service.takeDeposit(c, request());
    await new Promise(setImmediate);
    assert.equal(typeof reply, 'function');
    const current = reload();
    assert.notEqual(current, c, 'configure replaced the company object');
    assert.equal(current.deposit.state, 'uncertain');
    assert.equal(saved().deposit.state, 'uncertain');
    assert.equal(current.cash, 7500);
    const ack = { ok: true, actor: '1', op: 'd', detail: 'debited_500_1000_500' };
    reply(ack);
    await pending;
    assert.equal(service.data.byCompany['900'], current);
    assert.equal(current.cash, 8000);
    assert.equal(current.deposit.state, 'done');
    assert.equal(current.deposit.before, 1000);
    assert.equal(current.deposit.after, 500);
    assert.equal(saved().cash, 8000);
    assert.equal(saved().deposit.state, 'done');
    assert.equal(view().cash, 8000);
    assert.equal(view().deposit.state, 'done');
    reply(ack);
    await service.takeDeposit(current, request());
    assert.equal(sent, 1);
    assert.equal(current.ledger.filter((e) => e.kind === 'deposit').length, 1);
    assert.equal(current.ledger.at(-1).balance, 8000);
});

test('a late debit acknowledgment cannot credit another data file or a newer request', async (t) => {
    for (const change of ['file', 'request']) {
        const { service, c, d, request, saved, reload } = setup(t);
        let reply;
        d.career.request = (actor, op, arg, done) => { reply = done; };
        const pending = service.takeDeposit(c, request());
        await new Promise(setImmediate);
        assert.equal(typeof reply, 'function');
        let current;
        if (change === 'file') {
            const other = JSON.parse(JSON.stringify(c));
            service.configure(path.join(path.dirname(service.file), 'other'), path.dirname(path.dirname(service.viewFile)));
            current = service.data.byCompany['900'] = other;
            current.deposit.state = 'uncertain';
        } else {
            current = reload();
            current.deposit = Object.assign({}, current.deposit, { at: 101, amount: 300, state: 'applying' });
        }
        service.save();
        const before = saved();
        reply({ ok: true, actor: '1', op: 'd', detail: 'debited_500_1000_500' });
        await pending;
        assert.equal(service.data.byCompany['900'], current);
        assert.equal(current.cash, 7500, change + ' must not receive the old payment');
        assert.equal(current.ledger.length, 1);
        assert.deepEqual(current.deposit, before.deposit);
        assert.deepEqual(saved(), before);
    }
});

test('deposit and withdrawal cannot overlap in either direction', async (t) => {
    for (const firstKind of ['Deposit', 'Withdraw']) {
        const { service, c, d, request } = setup(t);
        let reply;
        let sent = 0;
        d.career.request = (actor, op, arg, done) => {
            sent++;
            if (sent === 1) reply = done;
            else done({ ok: false, detail: 'refused_overlap' });
        };
        const first = service['take' + firstKind](c, request());
        await new Promise(setImmediate);
        await service['take' + firstKind](c, request({ at: 101 }));
        await service['take' + (firstKind === 'Deposit' ? 'Withdraw' : 'Deposit')](c, request({ at: 102 }));
        assert.equal(sent, 1, 'only one transfer is sent while its result is pending');
        reply({ ok: true, actor: '1', op: firstKind === 'Deposit' ? 'd' : 'm',
            detail: firstKind === 'Deposit' ? 'debited_500_1000_500' : 'credited_500_1000_1500' });
        await first;
        assert.equal(c.cash, firstKind === 'Deposit' ? 8000 : 7000);
    }
});

test('uncertain payments block the opposite transfer direction', async (t) => {
    for (const kind of ['deposit', 'withdraw']) {
        const { service, c, request, transfers } = setup(t);
        c[kind] = Object.assign(request(), { state: 'uncertain' });
        await service[kind === 'deposit' ? 'takeWithdraw' : 'takeDeposit'](c, request({ at: 101 }));
        assert.equal(transfers.length, 0);
        assert.equal(c.cash, 7500);
    }
});

test('phone poll routes deposits only to the specified active company', async (t) => {
    const { service, c, transfers, request } = setup(t);
    service.data.byCompany['902'] = Object.assign({}, c, { cid: '902', manager: '2', ended: 20 });
    fs.mkdirSync(path.dirname(service.mgmtFile), { recursive: true });
    fs.writeFileSync(service.mgmtFile, JSON.stringify({ deposit: { 900: request(), 901: request(), 902: request({ manager: '2' }) } }));
    service.poll();
    await new Promise(setImmediate);
    service.poll();
    assert.deepEqual(transfers, [{ actor: '1', op: 'd', arg: '500/20' }]);
    assert.equal(c.cash, 8000);
    assert.equal(service.data.byCompany['902'].cash, 7500);
});

test('career transport never resends a deposit and expires it as unconfirmed', (t) => {
    const { d } = setup(t);
    const career = new Career(d);
    career.writeQueue = () => {};
    const answers = [];
    const seq = '123';
    career.pending = [{ seq, actor: '1', op: 'd', arg: '500/20', at: Date.now() - 60000, done: (res) => answers.push(res) }];
    career.expire();
    assert.equal(career.pending[0].seq, seq);
    assert.equal(career.pending[0].seqs, undefined);
    assert.equal(answers.length, 0);
    career.pending[0].at = Date.now() - 301000;
    career.expire();
    assert.equal(career.pending.length, 0);
    assert.deepEqual(answers, [{ ok: false, detail: 'no_answer' }]);
});
