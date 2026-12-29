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
  const linkIn = m => m.button.url.split('/set/')[1];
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
    if (lee) assert.equal((await lee('/admin/add', { name, email })).body.sent, true);
    const token = linkIn(s.mails.at(-1));
    assert.equal((await c('/password', { token, password: 'correct horse', name })).status, 200);
    return Object.assign(c, { token, id: (await c('/me')).body.user.id });
  };
  let lee;
  const admin = lee = await join('Lee', 'lee@example.com');
  return { s, db, client, join, lee: admin, sendReminders };
}
const slot = (hour, date = '2027-01-12', space = 'golf') => ({ space, date, hour });

test('only administrators can add members, and links work once', async t => {
  const { s, client, join, lee } = await setup(t);
  const c = client();
  assert.equal((await c('/signup', { name: 'Pat Doe', email: 'pat@example.com' })).status, 404);
  const sam = await join('Sam Roe', 'sam@example.com');
  assert.equal((await sam('/me')).body.user.name, 'Sam Roe');
  assert.equal((await client()('/password', { token: sam.token, password: 'another pass' })).status, 400);
  for (const p of ['add', 'invite', 'remove']) {
    assert.equal((await c('/admin/' + p, { name: 'Pat Doe', email: 'pat@example.com', id: 1 })).status, 401);
    assert.equal((await sam('/admin/' + p, { name: 'Pat Doe', email: 'pat@example.com', id: 1 })).status, 403);
  }
  assert.equal((await lee('/admin/add', { name: 'Sam Again', email: 'SAM@example.com' })).status, 409);
  const n = s.mails.length;
  assert.deepEqual((await c('/forgot', { email: 'stranger@example.com' })).body, { ok: true });
  assert.equal(s.mails.length, n);
});

test('administrators can add another administrator directly', async t => {
  const { s, client, lee, join } = await setup(t);
  await lee('/admin/add', { name: 'Audrey', email: 'audrey@example.com', role: 'admin' });
  const audrey = client();
  await audrey('/password', { token: s.mails.at(-1).button.url.split('/set/')[1], password: 'correct horse' });
  assert.equal((await audrey('/admin/add', { name: 'Kim', email: 'kim@example.com', role: 'admin' })).status, 200);
  const sam = await join('Sam', 'sam@example.com');
  assert.equal((await sam('/me')).body.user.admin, false);
  assert.equal((await sam('/admin/add', { name: 'Bad', email: 'bad@example.com', role: 'admin' })).status, 403);
});

test('invitations can be sent again or withdrawn', async t => {
  const { s, client, join, lee } = await setup(t);
  const token = () => s.mails.at(-1).button.url.split('/set/')[1], c = client();
  s.fail = true;
  assert.equal((await lee('/admin/add', { name: 'Pat', email: 'pat@exmaple.com' })).body.sent, false);
  s.fail = false;
  const pat = (await lee('/admin/members')).body.find(m => m.name === 'Pat');
  await lee('/admin/invite', { id: pat.id });
  const old = token();
  await lee('/admin/invite', { id: pat.id });
  assert.equal((await c('/token', { token: old })).status, 400);
  assert.equal((await c('/token', { token: token() })).status, 200);
  await lee('/book', { slots: [slot(8)], memberId: pat.id });
  assert.equal((await lee('/admin/remove', { id: pat.id })).status, 200);
  assert.equal((await c('/token', { token: token() })).status, 400);
  const sam = await join('Sam', 'sam@example.com');
  assert.equal((await lee('/admin/remove', { id: sam.id })).status, 400);
});

test('weekly repeats: every Tuesday 8 to 10', async t => {
  const { s, join, lee } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), b = await join('Bob', 'bob@example.com');
  await b('/book', { slots: [slot(21, '2027-01-26')] });
  const want = { slots: [slot(20), slot(21)], repeatUntil: '2027-02-10' };
  const no = await a('/book', want);
  assert.equal(no.status, 409); assert.equal(no.body.free, 4);
  assert.deepEqual(no.body.clashes, [{ date: '2027-01-26', hour: 21, name: 'Virtual golf', who: 'Bob' }]);
  assert.equal((await a('/mine')).body.bookings.length, 0);
  assert.equal((await a('/book', { ...want, skip: true })).status, 200);
  assert.match(s.mails.at(-1).lines[1], /4 Tuesdays, 8 PM to 10 PM, from .*January 12.* to .*February 9/);
  assert.match(s.mails.at(-1).lines[2], /January 26/);
  let mine = (await a('/mine')).body.bookings;
  assert.deepEqual(mine.map(x => x.date), ['2027-01-12', '2027-01-19', '2027-02-02', '2027-02-09']);
  assert.equal(new Set(mine.map(x => x.series)).size, 1);
  await a('/cancel', { ids: mine[0].ids }); // one week only
  assert.equal((await a('/mine')).body.bookings.length, 3);
  assert.equal((await b('/cancel-series', { id: mine[1].ids[0] })).status, 404);
  assert.equal((await lee('/cancel-series', { id: mine[2].ids[0] })).status, 200); // from Feb 2 on
  mine = (await a('/mine')).body.bookings;
  assert.deepEqual(mine.map(x => x.date), ['2027-01-19']);
  for (const repeatUntil of ['2027-01-13', '2029-01-01', 'soon']) assert.equal((await a('/book', { slots: [slot(5)], repeatUntil })).status, 400);
});

test('cancelling a series keeps a week that is too close', async t => {
  const { s, join } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
  await a('/book', { slots: [slot(20)], repeatUntil: '2027-01-26' });
  s.now = new Date('2027-01-13T01:00:00Z'); // 7 PM, an hour before the first one
  const [x] = (await a('/mine')).body.bookings;
  assert.equal((await a('/cancel-series', { id: x.ids[0] })).status, 200);
  assert.deepEqual((await a('/mine')).body.bookings.map(y => y.date), ['2027-01-12']);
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
  const { join, lee } = await setup(t);
  const sam = await join('Sam', 'sam@example.com');
  assert.equal((await lee('/me')).body.user.admin, true);
  for (const p of ['members', 'blocks', 'settings', 'usage', 'bookings.csv']) assert.equal((await sam('/admin/' + p)).status, 403, p);
  assert.equal((await sam('/admin/member', { id: sam.id, field: 'admin', on: true })).status, 403);
  assert.equal((await lee('/admin/member', { id: lee.id, field: 'admin', on: false })).status, 400);
  assert.equal((await lee('/admin/member', { id: sam.id, field: 'admin', on: true })).status, 200);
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
  const { s, join, lee } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), b = await join('Bob', 'bob@example.com');
  await a('/book', { slots: [slot(14, '2027-01-10'), slot(15, '2027-01-10')] }); // 1.5h and 2.5h away
  const [x, y] = (await a('/day')).body.slots.map(z => z.id);
  assert.equal((await b('/cancel', { ids: [y] })).status, 404);
  assert.equal((await a('/cancel', { ids: [x] })).status, 403);
  assert.equal((await a('/cancel', { ids: [y] })).status, 200);
  assert.equal((await lee('/cancel', { ids: [x] })).status, 200);
  assert.match(s.mails.at(-1).lines[0], /administrator/);
  assert.equal((await a('/book', { slots: [slot(14, '2027-01-10')] })).status, 200);
});

test('instructions go only to people with a booking', async t => {
  const { s, join, lee } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
  await lee('/admin/settings', { cutoff: 2, spaces: [{ id: 'golf', info: 'Side door' }, { id: 'gym', info: '' }] });
  assert.ok(!JSON.stringify([(await a('/day')).body, (await a('/mine')).body]).includes('Side door'));
  await a('/book', { slots: [slot(18), slot(19)] });
  const mine = (await a('/mine')).body.bookings;
  assert.equal(mine.length, 1); assert.equal(mine[0].info, 'Side door'); assert.equal(mine[0].hours, 2);
  assert.match(s.mails.at(-1).lines[1], /6 PM to 8 PM\nSide door/);
});

test('administrators can book for a guest or member; members cannot', async t => {
  const { join, lee } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
  assert.equal((await a('/book', { slots: [slot(8)], guest: 'Zed' })).status, 403);
  assert.equal((await lee('/book', { slots: [slot(8)], guest: 'Zed' })).status, 200);
  assert.equal((await lee('/book', { slots: [slot(9)], memberId: a.id })).status, 200);
  assert.deepEqual((await a('/day?date=2027-01-12')).body.slots.map(x => [x.who, x.mine]), [['Zed', false], ['Ann', true]]);
});

test('weekly blocks stop bookings, refuse clashes, and can be removed', async t => {
  const { join, lee } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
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
  const { join, lee } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
  await a('/book', { slots: [slot(10)] });
  await lee('/admin/member', { id: a.id, field: 'disabled', on: true });
  assert.equal((await a('/mine')).status, 401);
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

test('other addresses redirect to the official one', async t => {
  const http = await import('node:http');
  const { app } = createApp({ db: openDb(':memory:'), baseUrl: 'https://masinasin.com', send: async () => {} });
  const server = http.createServer(app);
  await new Promise(r => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const get = (path, host) => new Promise((ok, no) => http.get({ port: server.address().port, path, headers: { host } }, r => { r.resume(); ok([r.statusCode, r.headers.location]); }).on('error', no));
  assert.deepEqual(await get('/x?y=1', 'www.masinasin.com'), [302, 'https://masinasin.com/x?y=1']);
  assert.deepEqual(await get('//evil.example/', 'masinasin-booking.fly.dev'), [302, 'https://masinasin.com//evil.example/']);
  assert.deepEqual(await get('/', 'masinasin.com'), [200, undefined]);
  assert.deepEqual(await get('/healthz', '10.0.0.1:8080'), [200, undefined]);
});

test('visitors see only that a time is booked, and cannot book', async t => {
  const { client, join, lee } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), visitor = client();
  await a('/book', { slots: [slot(19)], repeatUntil: '2027-01-26' });
  await lee('/book', { slots: [slot(20)], guest: 'Zed' });
  await lee('/admin/block', { space: 'gym', first: '2027-01-12', last: '2027-01-12', hour: 18, endHour: 19, reason: 'Smith wedding' });
  const day = (await visitor('/day?date=2027-01-12')).body;
  assert.equal(day.member, false);
  assert.deepEqual(day.slots, [{ space: 'gym', hour: 18, kind: 'taken' }, { space: 'golf', hour: 19, kind: 'taken' }, { space: 'golf', hour: 20, kind: 'taken' }]);
  assert.equal((await a('/day?date=2027-01-12')).body.slots[1].who, 'Ann');
  assert.equal((await visitor('/book', { slots: [slot(9)] })).status, 401);
  assert.equal((await visitor('/cancel', { ids: [1] })).status, 401);
  assert.equal((await visitor('/mine')).status, 401);
});

test('administrators see hours by member', async t => {
  const { join, lee } = await setup(t);
  const a = await join('Ann', 'ann@example.com');
  await join('Bob', 'bob@example.com');
  await a('/book', { slots: [slot(19), slot(20), { ...slot(9), space: 'gym' }] });
  await lee('/book', { slots: [slot(10)], guest: 'Zed' });
  await lee('/admin/block', { space: 'gym', first: '2027-01-12', last: '2027-01-12', hour: 18, endHour: 19, reason: 'Wedding' });
  const u = (await lee('/admin/usage?month=2027-01')).body, of = (x, n) => { const m = x.members.find(m => m.name === n); return m && [m.golf, m.gym, m.guest]; };
  assert.equal(u.members[0].name, 'Ann');
  assert.deepEqual(of(u, 'Ann'), [2, 1, false]);
  assert.deepEqual(of(u, 'Zed'), [1, 0, true]);
  assert.deepEqual(of(u, 'Bob'), [0, 0, false]);
  assert.equal(of(u, 'Wedding'), undefined);
  assert.deepEqual(of((await lee('/admin/usage?month=2026-11')).body, 'Ann'), [0, 0, false]);
  assert.deepEqual(of((await lee('/admin/usage?month=all')).body, 'Ann'), [0, 0, false]); // still to come
  assert.equal((await lee('/admin/usage?month=nope')).status, 400);
  assert.equal((await a('/admin/usage?month=all')).status, 403);
});

test('notices: who can post, who can see, and when they come down', async t => {
  const { s, client, join, lee } = await setup(t);
  const a = await join('Ann', 'ann@example.com'), visitor = client(), titles = async c => (await c('/notices')).body.map(n => n.title);
  const post = (x, c = lee) => c('/admin/notice', { title: 'T', body: '', until: '', important: false, members: false, ...x });
  assert.equal((await post({}, a)).status, 403);
  assert.equal((await post({}, visitor)).status, 401);
  assert.equal((await post({ title: '  ' })).status, 400);
  assert.equal((await post({ until: '2027-01-09' })).status, 400);
  await post({ title: 'Urgent', important: true });
  await post({ title: 'Until today', until: '2027-01-10', body: 'One\r\n\r\n\r\n\r\nTwo   <b>x</b>' });
  await post({ title: 'Private', members: true });
  assert.deepEqual(await titles(visitor), ['Urgent', 'Until today']);
  assert.deepEqual(await titles(a), ['Urgent', 'Private', 'Until today']);
  const all = (await lee('/admin/notices')).body.notices, today = all.find(n => n.title === 'Until today');
  assert.equal(today.body, 'One\n\nTwo <b>x</b>');
  assert.equal(today.posted, '2027-01-10');
  s.now = new Date('2027-01-11T18:30:00Z');
  assert.deepEqual(await titles(visitor), ['Urgent']);
  assert.equal((await lee('/admin/notices')).body.notices.length, 3);
  await post({ id: today.id, title: 'Back again' });
  assert.deepEqual(await titles(visitor), ['Urgent', 'Back again']);
  assert.equal((await a('/admin/notice-delete', { id: today.id })).status, 403);
  assert.equal((await lee('/admin/notice-delete', { id: today.id })).status, 200);
  assert.equal((await post({ id: today.id })).status, 404);
  assert.deepEqual(await titles(visitor), ['Urgent']);
});
