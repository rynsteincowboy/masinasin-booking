import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { toRanges, localNow } from '../src/time.js';

async function setup(t, { fail = false } = {}) {
  const s = { mails: [], now: new Date('2027-01-10T18:30:00Z'), fail }; // 12:30 PM in Alberta
  const db = openDb(':memory:');
  let handler;
  const server = (await import('node:http')).createServer((q, r) => handler(q, r));
  await new Promise(r => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  const { app, sendReminders } = createApp({ db, baseUrl: base, adminEmails: ['Lee@example.com'], now: () => s.now,
    send: async m => { if (s.fail) throw new Error('down'); s.mails.push(m); } });
  handler = app;
  const client = () => {
    let cookie = '';
    return async (path, body, headers = {}) => {
      const r = await fetch(base + '/api' + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { cookie, ...(body && { 'content-type': 'application/json' }), ...headers } });
      const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const txt = await r.text(); let json; try { json = JSON.parse(txt); } catch { json = txt; }
      return { status: r.status, body: json };
    };
  };
  const join = async (name, email) => {
    const c = client();
    assert.equal((await c('/signup', { name, email })).status, 200);
    const token = s.mails.at(-1).button.url.split('/set/')[1];
    assert.equal((await c('/password', { token, password: 'correct horse' })).status, 200);
    return Object.assign(c, { token });
  };
  return { s, db, client, join, sendReminders };
}
const slot = (hour, date = '2027-01-12', space = 'golf') => ({ space, date, hour });

test('sign-up needs a confirmed email, and links work once', async t => {
  const { s, client, join } = await setup(t);
  const c = client();
  await c('/signup', { name: 'Pat Doe', email: 'pat@example.com' });
  assert.equal((await c('/me')).body.user, null);
  assert.equal((await c('/day')).status, 401);
  assert.equal((await c('/login', { email: 'pat@example.com', password: 'anything1' })).status, 401);
  const sam = await join('Sam Roe', 'sam@example.com');
  assert.equal((await sam('/me')).body.user.name, 'Sam Roe');
  assert.equal((await client()('/password', { token: sam.token, password: 'another pass' })).status, 400);
  // signing up again never exposes that the account exists
  assert.deepEqual((await c('/signup', { name: 'X Y', email: 'sam@example.com' })).body, { ok: true });
  assert.match(s.mails.at(-1).subject, /already have/);
});

test('password reset signs other devices out', async t => {
  const { s, client, join } = await setup(t);
  const a = await join('Sam', 'sam@example.com'), b = client();
  await b('/forgot', { email: 'SAM@example.com' });
  await b('/password', { token: s.mails.at(-1).button.url.split('/set/')[1], password: 'brand new pw' });
  assert.equal((await a('/me')).body.user, null);
  assert.equal((await a('/login', { email: 'sam@example.com', password: 'correct horse' })).status, 401);
  assert.equal((await a('/login', { email: 'sam@example.com', password: 'brand new pw' })).status, 200);
});

test('only listed emails become administrators', async t => {
  const { join } = await setup(t);
  const lee = await join('Lee', 'lee@example.com'), sam = await join('Sam', 'sam@example.com');
  assert.equal((await lee('/me')).body.user.admin, true);
  for (const p of ['members', 'blocks', 'settings', 'usage', 'bookings.csv']) assert.equal((await sam('/admin/' + p)).status, 403, p);
  assert.equal((await sam('/admin/member', { id: 2, field: 'admin', on: true })).status, 403);
  assert.equal((await lee('/admin/member', { id: 1, field: 'admin', on: false })).status, 400);
  assert.equal((await lee('/admin/member', { id: 2, field: 'admin', on: true })).status, 200);
  assert.equal((await sam('/me')).body.user.admin, true);
});

test('no double bookings, even at the same instant, and it is all or nothing', async t => {
  const { join } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), b = await join('Bob', 'bob@example.com');
  const r = await Promise.all([a('/book', { slots: [slot(19)] }), b('/book', { slots: [slot(19)] })]);
  assert.deepEqual(r.map(x => x.status).sort(), [200, 409]);
  assert.equal((await b('/book', { slots: [slot(18), slot(19)] })).status, 409);
  const day = (await a('/day?date=2027-01-12')).body.slots;
  assert.equal(day.length, 1);
  assert.ok(day[0].who);
  assert.equal((await b('/book', { slots: [slot(19, '2027-01-12', 'gym')] })).status, 200);
});

test('past hours are refused but the current hour is fine', async t => {
  const { join } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
  assert.equal((await a('/book', { slots: [slot(11, '2027-01-10')] })).status, 400);
  assert.equal((await a('/book', { slots: [slot(12, '2027-01-10')] })).status, 200);
  assert.equal((await a('/book', { slots: [slot(24)] })).status, 400);
  assert.equal((await a('/book', { slots: [slot(1, '2027-02-30')] })).status, 400);
});

test('cancelling: own bookings only, 2 hours notice, administrators any time', async t => {
  const { s, join } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), b = await join('Bob', 'bob@example.com'), lee = await join('Lee', 'lee@example.com');
  await a('/book', { slots: [slot(14, '2027-01-10'), slot(15, '2027-01-10')] }); // 1.5h and 2.5h away
  const [x, y] = (await a('/day')).body.slots.map(z => z.id);
  assert.equal((await b('/cancel', { ids: [y] })).status, 404);
  assert.equal((await a('/cancel', { ids: [x] })).status, 403);
  assert.equal((await a('/cancel', { ids: [y] })).status, 200);
  assert.equal((await lee('/cancel', { ids: [x] })).status, 200);
  assert.match(s.mails.at(-1).lines[0], /administrator/);
  assert.equal((await a('/book', { slots: [slot(14, '2027-01-10')] })).status, 200);
});

test('door codes go only to people with a booking', async t => {
  const { s, join } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), lee = await join('Lee', 'lee@example.com');
  await lee('/admin/settings', { cutoff: 2, spaces: [{ id: 'golf', code: '4821#', info: 'Side door' }, { id: 'gym', code: '', info: '' }] });
  assert.ok(!JSON.stringify([(await a('/day')).body, (await a('/mine')).body]).includes('4821'));
  await a('/book', { slots: [slot(18), slot(19)] });
  const mine = (await a('/mine')).body.bookings;
  assert.equal(mine.length, 1); assert.equal(mine[0].code, '4821#'); assert.equal(mine[0].hours, 2);
  assert.match(s.mails.at(-1).lines[1], /6 PM to 8 PM\nDoor code: 4821#\nSide door/);
});

test('administrators can book for a guest or member; members cannot', async t => {
  const { join } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), lee = await join('Lee', 'lee@example.com');
  assert.equal((await a('/book', { slots: [slot(8)], guest: 'Zed' })).status, 403);
  assert.equal((await lee('/book', { slots: [slot(8)], guest: 'Zed' })).status, 200);
  assert.equal((await lee('/book', { slots: [slot(9)], memberId: 1 })).status, 200);
  assert.deepEqual((await a('/day?date=2027-01-12')).body.slots.map(x => [x.who, x.mine]), [['Zed', false], ['Ann', true]]);
});

test('weekly blocks stop bookings, refuse clashes, and can be removed', async t => {
  const { join } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), lee = await join('Lee', 'lee@example.com');
  const block = { space: 'gym', first: '2027-01-12', last: '2027-02-02', hour: 18, endHour: 21, repeat: 'weekly', reason: 'Volleyball' };
  await a('/book', { slots: [slot(20, '2027-01-19', 'gym')] });
  const clash = await lee('/admin/block', block);
  assert.equal(clash.status, 409); assert.match(clash.body.error, /January 19.*8 PM \(Ann\)/);
  assert.equal((await lee('/admin/blocks')).body.length, 0);
  assert.equal((await lee('/admin/block', { ...block, hour: 17, endHour: 20 })).status, 200);
  const [b] = (await lee('/admin/blocks')).body;
  assert.equal(b.days, 4);
  assert.equal((await a('/book', { slots: [slot(18, '2027-01-26', 'gym')] })).status, 409);
  await lee('/admin/unblock', { id: b.block_id });
  assert.equal((await a('/book', { slots: [slot(18, '2027-01-26', 'gym')] })).status, 200);
});

test('one reminder a day ahead, retried if email is down', async t => {
  const { s, join, sendReminders } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
  await a('/book', { slots: [slot(19), slot(20)] });
  s.mails.length = 0;
  await sendReminders(); assert.equal(s.mails.length, 0);
  s.now = new Date('2027-01-12T01:05:00Z'); // 7:05 PM the evening before
  s.fail = true; await sendReminders(); s.fail = false;
  await sendReminders(); await sendReminders();
  assert.equal(s.mails.length, 1);
  assert.match(s.mails[0].lines[1], /7 PM to 9 PM/);
});

test('a booking stands even when email is down', async t => {
  const { s, join } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
  s.fail = true;
  assert.equal((await a('/book', { slots: [slot(10)] })).status, 200);
});

test('turning an account off signs them out and frees their time', async t => {
  const { join } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), lee = await join('Lee', 'lee@example.com');
  await a('/book', { slots: [slot(10)] });
  await lee('/admin/member', { id: 1, field: 'disabled', on: true });
  assert.equal((await a('/day')).status, 401);
  assert.equal((await a('/login', { email: 'ann@example.com', password: 'correct horse' })).status, 403);
  assert.equal((await lee('/day?date=2027-01-12')).body.slots.length, 0);
});

test('requests from other sites are refused, and guessing is limited', async t => {
  const { client, join } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
  assert.equal((await a('/book', { slots: [slot(9)] }, { origin: 'https://evil.example' })).status, 403);
  const c = client(); let last;
  for (let i = 0; i < 11; i++) last = await c('/login', { email: 'ann@example.com', password: 'guess' + i });
  assert.equal(last.status, 429);
});

test('time helpers', () => {
  assert.deepEqual(localNow(new Date('2027-01-11T05:59:00Z')).hour, 23);
  const r = toRanges([{ id: 1, ...slot(23) }, { id: 2, ...slot(0, '2027-01-13') }]);
  assert.equal(r.length, 1); assert.equal(r[0].endHour, 1);
});
