// A pretend server for the GitHub Pages demo. Everything stays in this browser; no email is sent
// and passwords are never kept. The real rules live in src/app.js.
import { localNow, slotMs, addDays, toRanges, hourLabel, dateLabel } from './time.js';

const KEY = 'masinasin-demo-1';
const H = 36e5;
function seed() {
  const today = localNow().date;
  const s = { next: 1, me: null, cutoff: 2, tokens: {}, slots: [],
    users: [['Sample Admin', 'admin@example.com', 1], ['Sample Member', 'member@example.com', 0], ['Joan Sample', 'joan@example.com', 0], ['Ted Sample', 'ted@example.com', 0]]
      .map(([name, email, admin], i) => ({ id: i + 1, name, email, admin, disabled: 0, confirmed: 1 })),
    spaces: [{ id: 'golf', name: 'Virtual golf', info: 'Sample instructions: turn off the projector when you leave.' }, { id: 'gym', name: 'Gymnasium', info: '' }] };
  const put = (space, day, hour, user_id, label) => s.slots.push({ id: s.next++, space, date: addDays(today, day), hour,
    kind: user_id ? 'booking' : 'block', user_id: user_id || null, label: label || null, block_id: label ? 'b1' : null });
  for (const [sp, d, h, u] of [['golf', 0, 19, 3], ['golf', 0, 20, 3], ['gym', 0, 21, 4], ['golf', 1, 10, 4], ['golf', 1, 18, 2], ['golf', 1, 19, 2], ['gym', 2, 16, 3], ['golf', 3, 13, 3]]) put(sp, d, h, u);
  for (const w of [1, 8, 15]) for (const h of [19, 20]) put('gym', w, h, 0, 'Volleyball');
  return s;
}
let s;
try { s = JSON.parse(localStorage.getItem(KEY)); } catch { /* start fresh */ }
s ||= seed();
s.notices ||= [{ id: s.next++, title: 'Sample notice: volleyball starts this week', body: 'Everyone is welcome. Bring indoor shoes.', posted: localNow().date, until: null, important: false, members: false }];
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private browsing */ } };

const need = (ok, error, status = 400) => { if (!ok) throw { status, error }; };
const fresh = () => 'r' + s.next++;
const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const user = id => s.users.find(u => u.id === id);
const space = id => s.spaces.find(x => x.id === id);
const who = x => user(x.user_id)?.name || x.label;
const taken = (sp, d, h) => s.slots.find(x => x.space === sp && x.date === d && x.hour === h);
const over = x => slotMs(x.date, x.hour) + H <= localNow().ms;

const sorted = () => [...s.notices].sort((a, b) => b.important - a.important || b.posted.localeCompare(a.posted) || b.id - a.id);

const routes = {
  '/me': () => ({ user: user(s.me) || null }),
  '/forgot': b => { const u = s.users.find(x => x.email === clean(b.email, 254).toLowerCase()); return u ? link(u) : {}; },
  '/token': b => { const u = user(s.tokens[b.token]); need(u, 'This link has expired or was already used. Please ask for a new one.'); return { name: u.name, email: u.email, isNew: !u.confirmed }; },
  '/password': b => {
    const u = user(s.tokens[b.token]); need(u, 'This link has expired or was already used. Please ask for a new one.');
    need(String(b.password).length >= 8, 'Your password needs at least 8 characters.');
    if (!u.confirmed && clean(b.name, 60)) u.name = clean(b.name, 60);
    u.confirmed = 1; s.tokens = {}; s.me = u.id; mail = null; return {};
  },
  '/login': b => {
    const u = s.users.find(x => x.email === clean(b.email, 254).toLowerCase() && x.confirmed);
    need(u, 'No demo account has that email. Use the buttons at the top, or add a member as the admin.', 400);
    need(!u.disabled, 'This account has been turned off. Please contact an administrator.', 403);
    s.me = u.id; return {};
  },
  '/logout': () => { s.me = null; return {}; },
  '/account': (b, me) => { need(clean(b.name, 60).length > 1, 'Please enter your name.'); me.name = clean(b.name, 60); return {}; },
  '/day': (b, me, q) => {
    const c = localNow(), date = q.get('date') || c.date;
    return { member: !!me, date, now: { date: c.date, hour: c.hour }, cutoff: s.cutoff, spaces: s.spaces.map(({ id, name }) => ({ id, name })),
      slots: s.slots.filter(x => x.date === date).sort((a, z) => a.hour - z.hour).map(x => (!me ? { space: x.space, hour: x.hour, kind: 'taken' } : { id: x.id, space: x.space, hour: x.hour, kind: x.kind, who: who(x), mine: x.user_id === me.id, repeats: !!x.series_id })) };
  },
  '/book': (b, me) => {
    const guest = clean(b.guest, 60), uid = guest ? null : b.memberId || me.id;
    for (const x of b.slots) need(!over(x), 'That hour has already passed.');
    const first = b.slots[0].date, last = b.repeatUntil || first, rows = [], clashes = [];
    need(!b.repeatUntil || last >= addDays(first, 7), 'The last date needs to be at least a week later.');
    need(last <= addDays(first, 366), 'Bookings can repeat for up to one year.');
    const series = new Map((b.repeatUntil ? toRanges(b.slots.map((x, id) => ({ ...x, id }))) : []).flatMap(r => { const id = fresh(); return r.ids.map(i => [i, id]); }));
    let free = 0;
    for (let n = 0; addDays(first, n) <= last; n += 7) {
      const week = b.slots.map((x, i) => ({ space: x.space, date: addDays(x.date, n), hour: x.hour, kind: 'booking', user_id: uid, label: guest || null, series_id: series.get(i) || null }));
      const hit = week.map(x => taken(x.space, x.date, x.hour)).find(Boolean);
      if (hit) clashes.push({ date: hit.date, hour: hit.hour, name: space(hit.space).name, who: who(hit) }); else { free++; rows.push(...week); }
    }
    if (clashes.length && !b.repeatUntil) need(false, `Sorry, ${clashes[0].name} at ${hourLabel(clashes[0].hour)} was just taken. Nothing was booked; please pick again.`, 409);
    need(free, 'Every one of those dates is already taken. Nothing was booked.', 409);
    if (clashes.length && !b.skip) throw { status: 409, error: 'Some of those dates are already taken. Nothing was booked.', extra: { clashes, free } };
    for (const x of rows) s.slots.push({ ...x, id: s.next++ });
    return {};
  },
  '/mine': (b, me) => ({ cutoff: s.cutoff, bookings: toRanges(s.slots.filter(x => x.user_id === me.id && !over(x))).map(r => {
    const { name, info } = space(r.space);
    return { ...r, name, info, canCancel: !!me.admin || r.startMs - localNow().ms >= s.cutoff * H };
  }) }),
  '/cancel-series': (b, me) => {
    const first = s.slots.find(x => x.id === b.id);
    need(first?.series_id && (me.admin || first.user_id === me.id), 'That booking no longer exists.', 404);
    s.slots = s.slots.filter(x => x.series_id !== first.series_id || x.date < first.date
      || (me.admin ? over(x) : slotMs(x.date, x.hour) - localNow().ms < s.cutoff * H));
    return {};
  },
  '/cancel': (b, me) => {
    for (const id of b.ids) {
      const x = s.slots.find(y => y.id === id);
      need(x && (me.admin || x.user_id === me.id), 'That booking no longer exists.', 404);
      need(me.admin || slotMs(x.date, x.hour) - localNow().ms >= s.cutoff * H, `Bookings can be cancelled up to ${s.cutoff} hours before they start.`, 403);
    }
    s.slots = s.slots.filter(x => !b.ids.includes(x.id)); return {};
  },
  '/admin/members': () => [...s.users].sort((a, b) => a.name.localeCompare(b.name)),
  '/admin/add': b => {
    const email = clean(b.email, 254).toLowerCase(), name = clean(b.name, 60);
    need(name.length > 1, 'Please enter their name.');
    need(!s.users.some(u => u.email === email), 'There is already an account with that email address.', 409);
    const u = { id: Math.max(...s.users.map(x => x.id)) + 1, email, name, admin: b.role === 'admin' ? 1 : 0, disabled: 0, confirmed: 0 };
    s.users.push(u); link(u); return { sent: true };
  },
  '/admin/invite': b => { link(user(b.id)); return { sent: true }; },
  '/admin/remove': b => { s.users = s.users.filter(u => u.id !== b.id); s.slots = s.slots.filter(x => x.user_id !== b.id); s.tokens = {}; mail = null; return {}; },
  '/admin/member': b => {
    const u = user(b.id); u[b.field] = b.on ? 1 : 0;
    if (b.field === 'disabled' && b.on) s.slots = s.slots.filter(x => x.user_id !== u.id || slotMs(x.date, x.hour) <= localNow().ms);
    return {};
  },
  '/admin/blocks': () => Object.values(Object.groupBy(s.slots.filter(x => x.kind === 'block' && x.date >= localNow().date), x => x.block_id)).map(g => {
    const d = g.map(x => x.date).sort(), h = g.map(x => x.hour);
    return { block_id: g[0].block_id, label: g[0].label, name: space(g[0].space).name, first: d[0], last: d.at(-1), days: new Set(d).size, hour: Math.min(...h), endHour: Math.max(...h) + 1 };
  }),
  '/admin/block': b => {
    need(b.endHour > b.hour, 'The end time must be after the start time.');
    need(b.last >= b.first, 'The last day can\'t be before the first day.');
    need(b.last <= addDays(b.first, 366), 'A block can cover up to one year.');
    const rows = [];
    for (let d = b.first; d <= b.last; d = addDays(d, b.repeat === 'weekly' ? 7 : 1)) for (let h = b.hour; h < b.endHour; h++) if (!over({ date: d, hour: h })) rows.push({ space: b.space, date: d, hour: h });
    need(rows.length, 'That time has already passed.');
    const clash = rows.map(x => taken(x.space, x.date, x.hour)).find(Boolean);
    need(!clash, clash && `Nothing was blocked, because some of that time is taken: ${dateLabel(clash.date)} at ${hourLabel(clash.hour)} (${who(clash)}).`, 409);
    const block_id = 'b' + s.next;
    for (const x of rows) s.slots.push({ ...x, id: s.next++, kind: 'block', user_id: null, label: clean(b.reason, 60), block_id });
    return {};
  },
  '/notices': (b, me) => sorted().filter(n => (!n.until || n.until >= localNow().date) && (me || !n.members)),
  '/admin/notices': () => ({ today: localNow().date, notices: sorted() }),
  '/admin/notice': b => {
    const title = clean(b.title, 80), today = localNow().date;
    need(title, 'Please give the notice a title.');
    need(!b.until || b.until >= today, 'The last day to show it can\'t be in the past.');
    const v = { title, body: String(b.body || '').trim().slice(0, 2000), until: b.until || null, important: !!b.important, members: !!b.members };
    if (b.id) Object.assign(s.notices.find(n => n.id === b.id) || {}, v); else s.notices.push({ id: s.next++, posted: today, ...v });
    return {};
  },
  '/admin/notice-delete': b => { s.notices = s.notices.filter(n => n.id !== b.id); return {}; },
  '/admin/unblock': b => { s.slots = s.slots.filter(x => x.block_id !== b.id || over(x)); return {}; },
  '/admin/settings': b => {
    if (!b) return { cutoff: s.cutoff, spaces: s.spaces };
    s.cutoff = b.cutoff; for (const x of b.spaces) space(x.id).info = clean(x.info, 500);
    return {};
  },
  '/admin/usage': (b, me, p) => {
    const c = localNow(), month = p.get('month') || c.date.slice(0, 7), booked = s.slots.filter(x => x.kind === 'booking');
    const sum = g => ({ golf: g.filter(x => x.space === 'golf').length, gym: g.filter(x => x.space === 'gym').length });
    const chosen = booked.filter(x => month === 'all' ? x.date < c.date || (x.date === c.date && x.hour <= c.hour) : x.date.startsWith(month));
    const guests = Object.entries(Object.groupBy(chosen.filter(x => !x.user_id), x => x.label));
    return { month, thisMonth: c.date.slice(0, 7),
      members: [...s.users.map(u => ({ name: u.name, email: u.email, guest: false, off: !!u.disabled, ...sum(chosen.filter(x => x.user_id === u.id)) })),
        ...guests.map(([name, g]) => ({ name, guest: true, off: false, ...sum(g) }))]
        .filter(m => !m.off || m.golf + m.gym).sort((x, y) => y.golf + y.gym - x.golf - x.gym || x.name.localeCompare(y.name)),
      months: Object.entries(Object.groupBy(booked, x => x.date.slice(0, 7))).sort().reverse()
        .map(([m, g]) => ({ month: m, ...sum(g), people: new Set(g.map(who)).size })) };
  },
};
let mail = null;
function link(u) {
  const t = Math.random().toString(36).slice(2); s.tokens = { [t]: u.id };
  mail = '#/set/' + t; drawBanner(); return {};
}

window.demoFetch = async (url, opts) => {
  const u = new URL(url, 'https://demo'), path = u.pathname.slice(4), open = ['/me', '/day', '/notices', '/forgot', '/token', '/password', '/login', '/logout'];
  const reply = (status, data) => ({ ok: status < 400, status, json: async () => structuredClone(data) });
  try {
    const me = user(s.me);
    need(me || open.includes(path), 'Please sign in.', 401);
    need(!path.startsWith('/admin') || me.admin, 'Administrators only.', 403);
    const out = routes[path](opts && JSON.parse(opts.body), me, u.searchParams);
    save(); drawBanner();
    return reply(200, out);
  } catch (e) {
    if (!e.status) { console.error(e); return reply(500, {}); }
    return reply(e.status, { ...e.extra, error: e.error });
  }
};

function drawBanner() {
  const btn = (label, id) => {
    const b = document.createElement('button');
    b.textContent = label;
    if (id !== undefined) b.setAttribute('aria-pressed', String(s.me === id));
    b.onclick = () => {
      if (id === undefined) { s = seed(); } else { s.me = id; user(id).disabled = 0; user(id).admin = id === 1 ? 1 : 0; }
      mail = null; save(); location.hash = ''; location.reload();
    };
    return b;
  };
  const p = document.createElement('p');
  p.textContent = 'Demo only. Bookings here aren\'t real and stay on this device.';
  const box = document.createElement('div');
  box.append(p, btn('Try as member', 2), btn('Try as admin', 1), btn('Start over'));
  if (mail) {
    const m = document.createElement('p'), a = document.createElement('a');
    m.className = 'mail'; a.href = mail; a.textContent = `Open the pretend email to ${user(Object.values(s.tokens)[0])?.name}`;
    m.append('The demo doesn\'t send email. ', a);
    box.append(m);
  }
  document.getElementById('demo').replaceChildren(box);
}
drawBanner();
// The spreadsheet download needs the real server.
document.addEventListener('click', e => {
  if (e.target.closest?.('a[href$="bookings.csv"]')) { e.preventDefault(); alert('The download works on the real site, not in this demo.'); }
});
