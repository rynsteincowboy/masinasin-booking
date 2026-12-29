import express from 'express';
import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { localNow, slotMs, addDays, validDate, toRanges, rangeLabel, hourLabel, dateLabel, weekday } from './time.js';

const scryptAsync = promisify(scrypt);
const DAY = 864e5;
const SESSION_DAYS = 90;
const sha = s => createHash('sha256').update(s).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

async function hashPassword(pw) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scryptAsync(pw, salt, 64)).toString('hex')}`;
}
async function checkPassword(pw, stored) {
  // Do the same work when there is no account, so timing doesn't reveal who is registered.
  const [salt, key] = (stored || `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':').map(x => Buffer.from(x, 'hex'));
  const ok = timingSafeEqual(await scryptAsync(pw, salt, 64), key);
  return ok && !!stored;
}

class Oops extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const need = (ok, msg, status = 400) => { if (!ok) throw new Oops(status, msg); };
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
// Like text(), but keeps line breaks.
const lines = (v, max) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '');
const isHour = h => Number.isInteger(h) && h >= 0 && h <= 23;

export function createApp({ db, send, baseUrl, adminEmails = [], now = () => new Date() }) {
  const q = sql => db.prepare(sql);
  const clock = () => localNow(now());
  const secure = baseUrl.startsWith('https:');
  const COOKIE = secure ? '__Host-session' : 'session';
  const admins = adminEmails.map(e => e.trim().toLowerCase()).filter(Boolean);
  const spaceName = id => q('SELECT name FROM spaces WHERE id=?').get(id)?.name;
  const cutoff = () => +q("SELECT value FROM settings WHERE key='cutoff'").get().value;
  // Booking changes must stand even if the mail service is down, so failures are logged, not thrown.
  const mail = m => send(m).catch(e => console.error('Email failed:', m.subject, '-', e.message));

  const hits = new Map();
  function limit(key, max, minutes) {
    const t = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until < t) hits.delete(k);
    let h = hits.get(key);
    if (!h || h.until < t) hits.set(key, h = { n: 0, until: t + minutes * 60e3 });
    need(++h.n <= max, 'Too many tries. Please wait a few minutes and try again.', 429);
  }

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    });
    if (secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.get('/healthz', (req, res) => { q('SELECT 1').get(); res.send('ok'); });
  // One official address: www and the old fly.dev address send people there. (After /healthz, which the host calls by IP.)
  if (secure) app.use((req, res, next) => {
    if ((req.headers.host || '').toLowerCase() === new URL(baseUrl).host) return next();
    res.redirect(req.method === 'GET' ? 302 : 307, baseUrl + (req.originalUrl.startsWith('/') ? req.originalUrl : '/'));
  });
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  const api = express.Router();
  app.use('/api', api);
  api.use(express.json({ limit: '50kb' }), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      need(req.is('json') && req.body, 'Bad request');
      // Only accept changes that come from our own pages.
      need(!req.headers.origin || req.headers.origin === new URL(baseUrl).origin, 'Wrong site address', 403);
    }
    // Fly.io sets this header itself; anywhere else it could be forged, so it is ignored.
    req.client_ip = (process.env.FLY_APP_NAME && req.get('fly-client-ip')) || req.socket.remoteAddress;
    const raw = (req.headers.cookie || '').split('; ').find(c => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
    if (raw) {
      req.session = sha(raw);
      req.user = q(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
        WHERE s.hash=? AND s.expires>? AND u.disabled=0`).get(req.session, Date.now());
    }
    next();
  });

  const member = (req, res, next) => { need(req.user, 'Please sign in.', 401); next(); };
  const admin = (req, res, next) => {
    need(req.user, 'Please sign in.', 401); need(req.user.admin, 'Administrators only.', 403); next();
  };
  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure, path: '/' };
  function signIn(res, userId) {
    const t = newToken();
    q('INSERT INTO sessions VALUES (?,?,?)').run(sha(t), userId, Date.now() + SESSION_DAYS * DAY);
    res.cookie(COOKIE, t, { ...cookieOpts, maxAge: SESSION_DAYS * DAY });
  }
  const publicUser = u => u && { id: u.id, name: u.name, email: u.email, admin: !!u.admin };

  // ---- Accounts ----
  // There is no public sign-up: administrators add members. Each member chooses their own
  // password from an emailed link, so administrators never know anyone's password.
  function emailLink(user, subject, line, label, days = 1) {
    const t = newToken();
    q('DELETE FROM tokens WHERE user_id=? OR expires<?').run(user.id, Date.now());
    q('INSERT INTO tokens VALUES (?,?,?)').run(sha(t), user.id, Date.now() + days * DAY);
    return send({ to: user.email, subject, lines: [line, `This link works for ${days === 1 ? '24 hours' : `${days} days`}. If you weren\'t expecting it, you can ignore this email.`],
      button: { label, url: `${baseUrl}/#/set/${t}` } });
  }
  const invite = u => emailLink(u, 'Your account for Masinasin golf and gym bookings',
    `You\'ve been added as a member who can book virtual golf and the gym at the Masinasin Community Center. Choose a password to get started. Your username is your email address, ${u.email}.`,
    'Choose my password', 7);

  // The people in ADMIN_EMAILS are the first administrators. They are added and invited when the site starts.
  for (const e of admins) {
    const u = q('INSERT INTO users (email,name,admin) VALUES (?,?,1) ON CONFLICT DO NOTHING RETURNING *').get(e, e.split('@')[0]);
    if (u) invite(u).catch(err => console.error('Administrator invitation failed. They can use "Forgot your password?" instead:', err.message));
  }
  if (!q('SELECT 1 FROM users WHERE admin=1').get())
    for (const e of admins) q('UPDATE users SET admin=1 WHERE email=?').run(e);

  const cleanEmail = v => {
    const e = text(v, 254).toLowerCase();
    need(/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(e), 'Please enter a valid email address.');
    return e;
  };
  async function trySend(p) {
    try { await p; } catch (e) {
      console.error('Email failed:', e.message);
      throw new Oops(502, 'We couldn\'t send the email just now. Please try again in a few minutes.');
    }
  }

  api.get('/me', (req, res) => res.json({ user: publicUser(req.user) || null }));

  api.post('/forgot', async (req, res) => {
    const email = cleanEmail(req.body.email);
    limit('mail-ip:' + req.client_ip, 20, 60); limit('mail:' + email, 4, 60);
    const u = q('SELECT * FROM users WHERE email=? AND disabled=0').get(email);
    if (u) await trySend(emailLink(u, 'Choose a new password for Masinasin bookings',
      'Use this link to choose a new password.', 'Choose a password'));
    res.json({ ok: true });
  });

  const byToken = t => {
    const u = q(`SELECT u.* FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.hash=? AND t.expires>? AND u.disabled=0`)
      .get(sha(String(t)), Date.now());
    need(u, 'This link has expired or was already used. Please ask for a new one.');
    return u;
  };
  api.post('/token', (req, res) => {
    const u = byToken(req.body.token);
    res.json({ name: u.name, email: u.email, isNew: !u.pw });
  });
  const goodPassword = p => need(typeof p === 'string' && p.length >= 8 && p.length <= 200, 'Your password needs at least 8 characters.');

  api.post('/password', async (req, res) => {
    goodPassword(req.body.password);
    byToken(req.body.token);
    const pw = await hashPassword(req.body.password);
    const u = db.tx(() => {
      const u = byToken(req.body.token); // check again: the link may have been used while hashing
      q('UPDATE users SET pw=?, name=? WHERE id=?')
        .run(pw, (!u.pw && text(req.body.name, 60)) || u.name, u.id);
      q('DELETE FROM tokens WHERE user_id=?').run(u.id);
      q('DELETE FROM sessions WHERE user_id=?').run(u.id);
      return u;
    });
    signIn(res, u.id);
    res.json({ ok: true });
  });

  api.post('/login', async (req, res) => {
    const email = text(req.body.email, 254).toLowerCase();
    limit('login-ip:' + req.client_ip, 60, 15); limit(`login:${req.client_ip}:${email}`, 10, 15);
    need(typeof req.body.password === 'string' && req.body.password.length <= 200, 'Please enter your password.');
    const u = q('SELECT * FROM users WHERE email=?').get(email);
    const ok = await checkPassword(req.body.password, u?.pw);
    need(ok, 'That email and password don\'t match. If you\'re new, open the invitation in your email first.', 401);
    need(!u.disabled, 'This account has been turned off. Please contact an administrator.', 403);
    q('DELETE FROM sessions WHERE expires<?').run(Date.now());
    signIn(res, u.id);
    res.json({ ok: true });
  });

  api.post('/logout', (req, res) => {
    if (req.session) q('DELETE FROM sessions WHERE hash=?').run(req.session);
    res.clearCookie(COOKIE, cookieOpts).json({ ok: true });
  });

  api.post('/account', member, async (req, res) => {
    const name = text(req.body.name, 60);
    need(name.length >= 2, 'Please enter your name.');
    let pw = req.user.pw;
    if (req.body.password) {
      goodPassword(req.body.password);
      limit('pw:' + req.user.id, 10, 15);
      need(await checkPassword(String(req.body.current || ''), pw), 'Your current password isn\'t right.');
      pw = await hashPassword(req.body.password);
      q('DELETE FROM sessions WHERE user_id=? AND hash<>?').run(req.user.id, req.session);
    }
    q('UPDATE users SET name=?, pw=? WHERE id=?').run(name, pw, req.user.id);
    res.json({ ok: true });
  });

  // ---- Bookings ----
  const SLOT = `SELECT s.*, u.name AS user_name, u.email AS user_email FROM slots s LEFT JOIN users u ON u.id=s.user_id`;
  const who = s => s.user_name || s.label;

  // Anyone may see when the spaces are free. Only members are told who has a time, or what it's blocked for.
  api.get('/day', (req, res) => {
    const c = clock(), date = req.query.date || c.date;
    need(validDate(date), 'Bad date');
    res.json({
      member: !!req.user, date, now: { date: c.date, hour: c.hour }, cutoff: cutoff(),
      spaces: q('SELECT id,name FROM spaces ORDER BY id').all(),
      slots: q(`${SLOT} WHERE s.date=? ORDER BY s.hour`).all(date).map(s => (!req.user ? { space: s.space, hour: s.hour, kind: 'taken' } : {
        id: s.id, space: s.space, hour: s.hour, kind: s.kind, who: who(s), mine: s.user_id === req.user.id, repeats: !!s.series_id,
      })),
    });
  });

  api.post('/book', member, (req, res) => {
    const { slots, memberId, guest, repeatUntil, skip } = req.body, c = clock();
    need(Array.isArray(slots) && slots.length > 0 && slots.length <= 48, 'Pick at least one hour.');
    let user = req.user, label = null;
    if (memberId || guest) {
      need(req.user.admin, 'Only administrators can book for someone else.', 403);
      if (memberId) {
        user = q('SELECT * FROM users WHERE id=? AND disabled=0').get(Number(memberId));
        need(user, 'Member not found.');
      } else { user = null; label = text(guest, 60); need(label, 'Please enter a name.'); }
    }
    for (const s of slots) {
      need(s && spaceName(String(s.space)) && validDate(s.date) && isHour(s.hour), 'Bad booking');
      // The hour in progress can still be booked, for people who turn up and find it free.
      need(slotMs(s.date, s.hour) + 36e5 > c.ms, 'That hour has already passed.');
    }
    const first = slots[0].date, last = repeatUntil || first;
    if (repeatUntil) {
      need(slots.every(s => s.date === first), 'Bad booking');
      need(validDate(last) && last >= addDays(first, 7), 'The last date needs to be at least a week later.');
      need(last <= addDays(first, 366), 'Bookings can repeat for up to one year.');
    }
    // Each run of back-to-back hours in one space becomes its own repeating booking.
    const runs = repeatUntil ? toRanges(slots.map((s, id) => ({ ...s, id }))) : [];
    const seriesOf = new Map(runs.flatMap(r => { const id = randomUUID(); return r.ids.map(i => [i, id]); }));
    const find = q(`${SLOT} WHERE s.space=? AND s.date=? AND s.hour=?`);
    const add = q(`INSERT INTO slots (space,date,hour,kind,user_id,label,reminded,series_id) VALUES (?,?,?,'booking',?,?,?,?) RETURNING *`);

    // The transaction holds the write lock, so nothing can be taken between checking and booking.
    const { made, clashes } = db.tx(() => {
      const made = [], clashes = [];
      let free = 0;
      for (let days = 0; addDays(first, days) <= last; days += 7) {
        const week = slots.map(s => ({ ...s, date: addDays(s.date, days) }));
        const hit = week.map(s => find.get(s.space, s.date, s.hour)).find(Boolean);
        if (hit) { clashes.push({ date: hit.date, hour: hit.hour, name: spaceName(hit.space), who: who(hit) }); continue; }
        free++;
        week.forEach((s, i) => made.push(add.get(s.space, s.date, s.hour, user?.id ?? null, label,
          slotMs(s.date, s.hour) - c.ms <= DAY ? 1 : 0, // booked under a day ahead: no reminder needed
          seriesOf.get(i) ?? null)));
      }
      if (clashes.length && !repeatUntil)
        throw new Oops(409, `Sorry, ${clashes[0].name} at ${hourLabel(clashes[0].hour)} was just taken. Nothing was booked; please pick again.`);
      need(free, 'Every one of those dates is already taken. Nothing was booked.', 409);
      if (clashes.length && !skip) throw new Oops(409, 'Some of those dates are already taken. Nothing was booked.', { clashes, free });
      return { made, clashes };
    });
    if (user) mail({ to: user.email, subject: 'Your Masinasin booking is confirmed',
      lines: ['You\'re booked:', ...bookingLines(toRanges(made)),
        ...(clashes.length ? [`Not booked, because the time was already taken:\n${clashes.map(x => dateLabel(x.date)).join('\n')}`] : []),
        cancelLine()], button: myBookings });
    res.json({ ok: true });
  });

  const myBookings = { label: 'See my bookings', url: `${baseUrl}/#/mine` };
  const cancelLine = () => { const n = cutoff(); return `Plans changed? Please cancel ${n ? `at least ${n} hour${n === 1 ? '' : 's'} ahead ` : ''}so someone else can use the time.`; };
  /** One line per booking, with the weeks of a repeating booking rolled into a single line. */
  function summarize(ranges) {
    const groups = Map.groupBy(ranges, r => (r.series ? `${r.series} ${r.hour} ${r.hours}` : r));
    return [...groups.values()].map(g => ({ space: g[0].space, text: `${spaceName(g[0].space)}: ` + (g.length === 1 ? rangeLabel(g[0])
      : `${g.length} ${weekday(g[0].date)}s, ${hourLabel(g[0].hour)} to ${hourLabel(g[0].endHour)}, from ${dateLabel(g[0].date)} to ${dateLabel(g.at(-1).date)}`) }));
  }
  const bookingLines = ranges => summarize(ranges).map(r =>
    [r.text, q('SELECT info FROM spaces WHERE id=?').get(r.space).info].filter(Boolean).join('\n'));

  api.get('/mine', member, (req, res) => {
    const c = clock(), n = cutoff();
    const rows = q(`SELECT * FROM slots WHERE user_id=? AND date>=?`).all(req.user.id, addDays(c.date, -1))
      .filter(s => slotMs(s.date, s.hour) + 36e5 > c.ms);
    res.json({ cutoff: n, bookings: toRanges(rows).map(r => {
      const s = q('SELECT * FROM spaces WHERE id=?').get(r.space);
      return { ids: r.ids, series: r.series, date: r.date, hour: r.hour, endHour: r.endHour, hours: r.hours, name: s.name, info: s.info,
        canCancel: !!req.user.admin || r.startMs - c.ms >= n * 36e5 };
    }) });
  });

  api.post('/cancel', member, (req, res) => {
    const ids = req.body.ids, c = clock(), n = cutoff();
    need(Array.isArray(ids) && ids.length && ids.length <= 100 && ids.every(Number.isInteger), 'Bad request');
    const gone = db.tx(() => ids.map(id => {
      const s = q(`${SLOT} WHERE s.id=?`).get(id);
      need(s && (req.user.admin || s.user_id === req.user.id), 'That booking no longer exists.', 404);
      const start = slotMs(s.date, s.hour);
      need(start + 36e5 > c.ms, 'That booking is already over.');
      need(req.user.admin || start - c.ms >= n * 36e5,
        `Bookings can be cancelled up to ${n} hour${n === 1 ? '' : 's'} before they start. Please contact an administrator.`, 403);
      q('DELETE FROM slots WHERE id=?').run(id);
      return s;
    }));
    cancelMail(req.user, gone);
    res.json({ ok: true });
  });

  // Cancels one repeating booking from the chosen date onward.
  api.post('/cancel-series', member, (req, res) => {
    const c = clock(), n = cutoff();
    const gone = db.tx(() => {
      const s = q(`${SLOT} WHERE s.id=?`).get(Number(req.body.id));
      need(s?.series_id && (req.user.admin || s.user_id === req.user.id), 'That booking no longer exists.', 404);
      const rows = q(`${SLOT} WHERE s.series_id=? AND s.date>=?`).all(s.series_id, s.date).filter(x => {
        const start = slotMs(x.date, x.hour);
        return req.user.admin ? start + 36e5 > c.ms : start - c.ms >= n * 36e5;
      });
      need(rows.length, 'It\'s too late to cancel that online. Please contact an administrator.', 403);
      for (const x of rows) q('DELETE FROM slots WHERE id=?').run(x.id);
      return rows;
    });
    cancelMail(req.user, gone);
    res.json({ ok: true });
  });

  function cancelMail(by, gone) {
    const byUser = Map.groupBy(gone.filter(s => s.user_email), s => s.user_id);
    for (const [uid, rows] of byUser) mail({ to: rows[0].user_email, subject: 'Your Masinasin booking was cancelled',
      lines: [uid === by.id ? 'You cancelled:' : 'An administrator cancelled your booking:',
        ...summarize(toRanges(rows)).map(r => r.text)] });
  }

  // ---- Administration ----
  api.get('/admin/members', admin, (req, res) => res.json(
    q(`SELECT id,name,email,admin,disabled,pw IS NOT NULL AS confirmed,created FROM users ORDER BY name COLLATE NOCASE`).all()));

  api.post('/admin/add', admin, async (req, res) => {
    const email = cleanEmail(req.body.email), name = text(req.body.name, 60);
    need(name.length >= 2, 'Please enter their name.');
    const u = q('INSERT INTO users (email,name,admin) VALUES (?,?,?) ON CONFLICT DO NOTHING RETURNING *')
      .get(email, name, req.body.role === 'admin' ? 1 : 0);
    need(u, 'There is already an account with that email address.', 409);
    res.json({ sent: await tryInvite(u) });
  });
  const tryInvite = u => invite(u).then(() => true, e => { console.error('Invitation failed:', e.message); return false; });

  const notJoined = id => {
    const u = q('SELECT * FROM users WHERE id=? AND pw IS NULL').get(Number(id));
    need(u, 'They have already set up their account.');
    return u;
  };
  api.post('/admin/invite', admin, async (req, res) => {
    const u = notJoined(req.body.id);
    need(!u.disabled, 'Turn their account on first.');
    res.json({ sent: await tryInvite(u) });
  });
  // Only for people who never joined, such as a mistyped email. Anyone else is turned off, which keeps the history.
  api.post('/admin/remove', admin, (req, res) => {
    db.tx(() => {
      const u = notJoined(req.body.id);
      q('DELETE FROM slots WHERE user_id=?').run(u.id);
      q('DELETE FROM users WHERE id=?').run(u.id);
    });
    res.json({ ok: true });
  });

  api.post('/admin/member', admin, (req, res) => {
    const { id, field, on } = req.body;
    need(['admin', 'disabled'].includes(field) && Number.isInteger(id), 'Bad request');
    need(id !== req.user.id, 'You can\'t change your own access. Ask another administrator.');
    const u = q('SELECT * FROM users WHERE id=?').get(id);
    need(u, 'Member not found.', 404);
    need(field !== 'admin' || !on || u.pw, 'They need to accept their invitation first.');
    db.tx(() => {
      q(`UPDATE users SET ${field}=? WHERE id=?`).run(on ? 1 : 0, id);
      if (field === 'disabled' && on) {
        const c = clock();
        q('DELETE FROM sessions WHERE user_id=?').run(id);
        q('DELETE FROM slots WHERE user_id=? AND (date>? OR (date=? AND hour>?))').run(id, c.date, c.date, c.hour);
      }
    });
    res.json({ ok: true });
  });

  api.get('/admin/blocks', admin, (req, res) => {
    const rows = q(`SELECT block_id, space, label, MIN(date) AS first, MAX(date) AS last, MIN(hour) AS hour, MAX(hour)+1 AS endHour,
      COUNT(DISTINCT date) AS days FROM slots WHERE kind='block' AND date>=? GROUP BY block_id, space ORDER BY first, hour`).all(clock().date);
    res.json(rows.map(r => ({ ...r, name: spaceName(r.space) })));
  });

  api.post('/admin/block', admin, (req, res) => {
    const { space, first, last, hour, endHour, repeat } = req.body, reason = text(req.body.reason, 60), c = clock();
    need(spaceName(String(space)) && validDate(first) && validDate(last) && isHour(hour) && Number.isInteger(endHour), 'Please fill in every field.');
    need(endHour > hour && endHour <= 24, 'The end time must be after the start time.');
    need(last >= first, 'The last day can\'t be before the first day.');
    need(last <= addDays(first, 366), 'A block can cover up to one year.');
    need(slotMs(last, endHour) > c.ms, 'That time has already passed.');
    need(reason, 'Please say what the time is for.');
    const step = repeat === 'weekly' ? 7 : 1, blockId = randomUUID();
    db.tx(() => {
      const clashes = [];
      for (let d = first; d <= last; d = addDays(d, step)) for (let h = hour; h < endHour; h++) {
        if (slotMs(d, h) + 36e5 <= c.ms) continue;
        const ok = q(`INSERT INTO slots (space,date,hour,kind,label,block_id) VALUES (?,?,?,'block',?,?)
          ON CONFLICT DO NOTHING RETURNING id`).get(space, d, h, reason, blockId);
        if (!ok) clashes.push({ d, h, name: who(q(`${SLOT} WHERE s.space=? AND s.date=? AND s.hour=?`).get(space, d, h)) });
      }
      need(!clashes.length, `Nothing was blocked, because some of that time is taken: ${clashes.slice(0, 5)
        .map(x => `${dateLabel(x.d)} at ${hourLabel(x.h)} (${x.name})`).join('; ')}${clashes.length > 5 ? `; and ${clashes.length - 5} more` : ''}.`, 409);
    });
    res.json({ ok: true });
  });

  api.post('/admin/unblock', admin, (req, res) => {
    const c = clock();
    q(`DELETE FROM slots WHERE kind='block' AND block_id=? AND (date>? OR (date=? AND hour>=?))`)
      .run(String(req.body.id), c.date, c.date, c.hour);
    res.json({ ok: true });
  });

  api.get('/admin/settings', admin, (req, res) => res.json({ cutoff: cutoff(), spaces: q('SELECT * FROM spaces ORDER BY id').all() }));
  api.post('/admin/settings', admin, (req, res) => {
    const n = req.body.cutoff;
    need(Number.isInteger(n) && n >= 0 && n <= 168, 'The cancellation notice must be between 0 and 168 hours.');
    need(Array.isArray(req.body.spaces), 'Bad request');
    db.tx(() => {
      q("UPDATE settings SET value=? WHERE key='cutoff'").run(String(n));
      for (const s of req.body.spaces)
        q('UPDATE spaces SET info=? WHERE id=?').run(text(s.info, 500), String(s.id));
    });
    res.json({ ok: true });
  });

  // ---- Notices ----
  const NOTICES = 'ORDER BY important DESC, posted DESC, id DESC';
  const notice = n => ({ ...n, important: !!n.important, members: !!n.members });
  api.get('/notices', (req, res) => res.json(q(`SELECT id, title, body, posted, important, members FROM notices
    WHERE (until IS NULL OR until >= ?) AND (members = 0 OR ?) ${NOTICES}`).all(clock().date, req.user ? 1 : 0).map(notice)));

  api.get('/admin/notices', admin, (req, res) => res.json({ today: clock().date, notices: q(`SELECT * FROM notices ${NOTICES}`).all().map(notice) }));

  api.post('/admin/notice', admin, (req, res) => {
    const { id, important, members } = req.body, title = text(req.body.title, 80), body = lines(req.body.body, 2000), until = req.body.until || null, today = clock().date;
    need(title, 'Please give the notice a title.');
    need(until === null || (validDate(until) && until >= today), 'The last day to show it can\'t be in the past.');
    const values = [title, body, until, important === true ? 1 : 0, members === true ? 1 : 0];
    if (id === undefined) q('INSERT INTO notices (title,body,until,important,members,posted) VALUES (?,?,?,?,?,?)').run(...values, today);
    else {
      need(Number.isInteger(id), 'Bad request');
      need(q('UPDATE notices SET title=?, body=?, until=?, important=?, members=? WHERE id=?').run(...values, id).changes, 'Someone has already deleted that notice.', 404);
    }
    res.json({ ok: true });
  });

  api.post('/admin/notice-delete', admin, (req, res) => {
    need(Number.isInteger(req.body.id), 'Bad request');
    q('DELETE FROM notices WHERE id=?').run(req.body.id);
    res.json({ ok: true });
  });

  // Hours per member for one month, or every hour up to now ("all"). Members with none are listed too.
  api.get('/admin/usage', admin, (req, res) => {
    const c = clock(), month = req.query.month || c.date.slice(0, 7), all = month === 'all';
    need(all || validDate(month + '-01'), 'Bad month');
    const when = all ? '(s.date < ?1 OR (s.date = ?1 AND s.hour <= ?2))' : 'substr(s.date,1,7) = ?1';
    const args = all ? [c.date, c.hour] : [month];
    const hours = "SUM(s.space='golf') AS golf, SUM(s.space='gym') AS gym";
    const members = [
      ...q(`SELECT u.name, u.email, u.disabled, ${hours} FROM users u
        LEFT JOIN slots s ON s.user_id=u.id AND s.kind='booking' AND ${when} GROUP BY u.id`).all(...args),
      ...q(`SELECT s.label AS name, 1 AS guest, ${hours} FROM slots s
        WHERE s.kind='booking' AND s.user_id IS NULL AND ${when} GROUP BY s.label`).all(...args),
    ].map(m => ({ name: m.name, email: m.email, guest: !!m.guest, golf: m.golf || 0, gym: m.gym || 0, off: !!m.disabled }))
      .filter(m => !m.off || m.golf + m.gym)
      .sort((a, b) => b.golf + b.gym - a.golf - a.gym || a.name.localeCompare(b.name));
    res.json({ month, thisMonth: c.date.slice(0, 7), members, months: q(`SELECT substr(date,1,7) AS month,
      SUM(space='golf') AS golf, SUM(space='gym') AS gym, COUNT(DISTINCT COALESCE(CAST(user_id AS TEXT), label)) AS people
      FROM slots WHERE kind='booking' GROUP BY month ORDER BY month DESC LIMIT 24`).all() });
  });

  api.get('/admin/bookings.csv', admin, (req, res) => {
    // A leading ' stops a spreadsheet from running a name like "=1+1" as a formula.
    const cell = v => `"${String(v ?? '').replace(/^([=+\-@\t])/, "'$1").replace(/"/g, '""')}"`;
    const rows = q(`${SLOT} ORDER BY s.date, s.hour, s.space`).all();
    res.type('text/csv').attachment('masinasin-bookings.csv').send('\ufeff' + [
      ['Date', 'Start', 'Space', 'Type', 'Name', 'Email'],
      ...rows.map(s => [s.date, hourLabel(s.hour), spaceName(s.space), s.kind, who(s), s.user_email]),
    ].map(r => r.map(cell).join(',')).join('\r\n'));
  });

  api.use((req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status >= 500 && !(err instanceof Oops)) console.error(err);
    res.status(status).json({ ...err.extra, error: err instanceof Oops ? err.message : 'Something went wrong. Please try again.' });
  });

  /** Emails everyone whose booking starts within a day. Safe to call as often as you like. */
  let busy = false;
  async function sendReminders() {
    if (busy) return;
    busy = true;
    try {
      const c = clock();
      const due = q(`${SLOT} WHERE s.kind='booking' AND s.reminded=0 AND s.user_id IS NOT NULL AND s.date BETWEEN ? AND ?`)
        .all(c.date, addDays(c.date, 1)).filter(s => { const d = slotMs(s.date, s.hour) - c.ms; return d > 0 && d <= DAY; });
      for (const first of due) {
        if (first.done) continue;
        // Include the rest of a back-to-back booking, so a two-hour visit gets one email.
        const all = q(`SELECT * FROM slots WHERE user_id=? AND reminded=0 AND date BETWEEN ? AND ?`)
          .all(first.user_id, c.date, addDays(c.date, 2));
        const ranges = toRanges(all).filter(r => r.startMs > c.ms && r.startMs - c.ms <= DAY);
        try {
          if (ranges.length) await send({ to: first.user_email, subject: 'Reminder: your Masinasin booking',
            lines: ['Your booking is coming up:', ...bookingLines(ranges), cancelLine()], button: myBookings });
          for (const id of ranges.flatMap(r => r.ids)) q('UPDATE slots SET reminded=1 WHERE id=?').run(id);
        } catch (e) { console.error('Reminder failed, will retry:', e.message); }
        for (const s of due) if (s.user_id === first.user_id) s.done = true;
      }
    } finally { busy = false; }
  }
  return { app, sendReminders };
}
