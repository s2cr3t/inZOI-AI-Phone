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
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-withdraw-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const transfers = [];
    const desk = { companyId: '900', rank: 5, maxRank: 5, hasNext: false, bossId: '' };
    const d = {
        log: { info() {}, warn() {} },
        game: { call: async (name) => name === 'entity_get_possessed' ? { entity_id: 1 } : { household_id: 20, members: [{ entity_id: 1 }] } },
        career: { fresh: async () => desk, request(actor, op, arg, done) {
            transfers.push({ actor, op, arg });
            const amount = Number(arg.split('/')[0]);
            done({ ok: true, actor, op, detail: 'credited_' + amount + '_1000_' + (1000 + amount) });
        } }
    };
    const service = new Company(d);
    service.configure(path.join(root, 'data'), path.join(root, 'phone'));
    const c = { cid: '900', manager: '1', appointedAt: 10, cash: 7500, name: '测试公司', staff: {}, history: [], requests: [], lastDay: 1 };
    service.data.byCompany[c.cid] = c;
    service.book(c, 'open', 0, '开始记账');
    service.save();
    const request = (over) => Object.assign({ at: 100, manager: '1', amount: 500 }, over);
    const view = () => JSON.parse(fs.readFileSync(service.viewFile, 'utf8')).byManager['1'];
    return { service, c, d, transfers, request, view };
}

test('withdrawal is durably reserved before the targeted game payment, then shown in the books', async (t) => {
    const { service, c, d, transfers, request, view } = setup(t);
    const send = d.career.request;
    d.career.request = (...args) => {
        const saved = JSON.parse(fs.readFileSync(service.file, 'utf8')).byCompany['900'];
        assert.equal(saved.cash, 7000);
        assert.equal(saved.withdraw.state, 'applying');
        assert.equal(saved.withdraw.reserved, true);
        send(...args);
    };
    await service.takeWithdraw(c, request());
    assert.deepEqual(transfers, [{ actor: '1', op: 'm', arg: '500/20' }]);
    assert.equal(c.cash, 7000);
    assert.equal(c.withdraw.state, 'done');
    assert.equal(c.withdraw.after, 1500);
    assert.equal(view().withdraw.state, 'done');
    assert.equal(view().ledger.at(-1).kind, 'withdraw');
    assert.equal(view().ledger.at(-1).balance, 7000);
    await service.takeWithdraw(c, request());
    service.configure(path.dirname(service.file), path.dirname(path.dirname(service.viewFile)));
    await service.takeWithdraw(service.data.byCompany['900'], request());
    assert.equal(transfers.length, 1, 'same persisted request is not paid again after reload');
});

test('invalid amounts and manager requests never transfer or change cash', async (t) => {
    const { service, c, transfers, request } = setup(t);
    let at = 100;
    for (const amount of [0, -1, 1.1, '500', NaN, Infinity, 7501, 2147483648]) {
        await service.takeWithdraw(c, request({ at: at++, amount }));
        assert.equal(c.withdraw.state, 'failed');
    }
    await service.takeWithdraw(c, request({ at: at++, manager: '2' }));
    assert.equal(c.withdraw.state, 'failed');
    assert.equal(c.cash, 7500);
    assert.equal(transfers.length, 0);
});

test('current authority and household are checked before debit', async (t) => {
    const { service, c, d, transfers, request } = setup(t);
    d.career.fresh = async () => null;
    await service.takeWithdraw(c, request());
    assert.equal(c.withdraw.state, 'failed');
    d.career.fresh = async () => ({ companyId: '900', rank: 5, maxRank: 5 });
    d.game.call = async () => ({ entity_id: 2, household_id: 30, members: [{ entity_id: 2 }] });
    await service.takeWithdraw(c, request({ at: 101 }));
    assert.equal(c.withdraw.state, 'failed');
    assert.equal(c.cash, 7500);
    assert.equal(transfers.length, 0);
});

test('a duplicate click or changed request cannot overlap an in-flight withdrawal', async (t) => {
    const { service, c, d, request } = setup(t);
    let reply;
    d.career.request = (actor, op, arg, done) => { reply = done; };
    const first = service.takeWithdraw(c, request());
    await service.takeWithdraw(c, request({ at: 101 }));
    await new Promise(setImmediate);
    assert.equal(c.cash, 7000);
    assert.equal(c.withdraw.at, 100);
    reply({ ok: true, actor: '1', op: 'm', detail: 'credited_500_1000_1500' });
    await first;
    assert.equal(c.withdraw.state, 'done');
});

test('explicit refusal refunds once; unknown, partial or mismatched results keep the reservation', async (t) => {
    const { service, c, d, request } = setup(t);
    d.career.request = (actor, op, arg, done) => done({ ok: false, detail: 'refused_household' });
    await service.takeWithdraw(c, request());
    assert.equal(c.cash, 7500);
    assert.equal(c.withdraw.state, 'failed');
    assert.deepEqual(c.ledger.slice(-2).map((e) => e.amount), [-500, 500]);
    await service.takeWithdraw(c, request());
    assert.equal(c.ledger.length, 3);
    d.career.request = (actor, op, arg, done) => done({ ok: true, actor, op, detail: 'credited_500_1000_1499' });
    await service.takeWithdraw(c, request({ at: 101 }));
    assert.equal(c.withdraw.state, 'uncertain');
    assert.equal(c.cash, 7000);
    await service.takeWithdraw(c, request({ at: 102 }));
    assert.equal(c.withdraw.at, 101, 'unknown payment blocks retries');
});

test('no answer and game reload are uncertain, not an automatic refund', async (t) => {
    for (const detail of ['no_answer', 'game_reloaded', 'uncertain_after']) {
        const { service, c, d, request } = setup(t);
        d.career.request = (actor, op, arg, done) => done({ ok: false, detail });
        await service.takeWithdraw(c, request());
        assert.equal(c.withdraw.state, 'uncertain');
        assert.equal(c.cash, 7000);
    }
});

test('service restart does not repeat an interrupted payment', (t) => {
    const { service, c, request } = setup(t);
    c.withdraw = Object.assign(request(), { state: 'applying', reserved: true });
    service.book(c, 'withdraw', -500, '提现');
    service.save();
    service.configure(path.dirname(service.file), path.dirname(path.dirname(service.viewFile)));
    assert.equal(service.data.byCompany['900'].withdraw.state, 'uncertain');
    assert.equal(service.data.byCompany['900'].cash, 7000);
});

test('failed durable reservation prevents sending and restores the company balance', async (t) => {
    const { service, c, transfers, request } = setup(t);
    const write = fsx.writeJson;
    t.mock.method(fsx, 'writeJson', (file, value, pretty) => {
        if (file === service.file && c.withdraw && c.withdraw.reserved) throw new Error('disk full');
        return write(file, value, pretty);
    });
    await service.takeWithdraw(c, request());
    assert.equal(c.cash, 7500);
    assert.equal(c.withdraw.state, 'failed');
    assert.equal(c.ledger.length, 1);
    assert.equal(transfers.length, 0);
});

test('phone poll dispatches withdrawal to its company only', async (t) => {
    const { service, c, transfers, request } = setup(t);
    fs.mkdirSync(path.dirname(service.mgmtFile), { recursive: true });
    fs.writeFileSync(service.mgmtFile, JSON.stringify({ withdraw: { 900: request(), 901: request() } }));
    service.poll();
    await new Promise(setImmediate);
    service.poll();
    assert.equal(transfers.length, 1);
    assert.equal(c.cash, 7000);
});

test('career transport never automatically resends a money operation', (t) => {
    const { d } = setup(t);
    const career = new Career(d);
    career.writeQueue = () => {};
    const seq = '123';
    career.pending = [{ seq, actor: '1', op: 'm', arg: '500/20', at: Date.now() - 60000 }];
    career.expire();
    assert.equal(career.pending[0].seq, seq);
});
