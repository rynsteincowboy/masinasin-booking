// ---- Small helpers ----
/** Build an element. Text always goes in as text, never as HTML, so names can't inject anything. */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(k => k != null && k !== false));
  return el;
}
const $ = id => document.getElementById(id);
const hour = n => `${n % 12 || 12} ${n % 24 < 12 ? 'AM' : 'PM'}`;
const asDate = d => new Date(d + 'T00:00:00Z');
const fmtDate = (d, o = { weekday: 'long', month: 'long', day: 'numeric' }) => asDate(d).toLocaleDateString('en-CA', { timeZone: 'UTC', ...o });
const addDays = (d, n) => new Date(+asDate(d) + n * 864e5).toISOString().slice(0, 10);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

let me = null;
async function api(path, body) {
  let r;
  try {
    r = await (window.demoFetch || fetch)('/api' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  } catch { throw new Error('No connection. Please check your internet and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && me) { me = null; location.hash = '#/login'; route(); }
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: r.status, data });
  return data;
}
let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 6000);
}
/** Runs an action with its button disabled, and shows any problem. */
async function act(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message); } finally { btn.disabled = false; }
}
function ask(title, lines, yes, { danger = true, no = 'Go back', extra } = {}) {
  return new Promise(done => {
    const d = h('dialog', { 'aria-labelledby': 'dlg', onclose: () => { d.remove(); done(d.returnValue); } },
      h('div', { class: 'stack' }, h('h2', { id: 'dlg' }, title), lines.map(l => (typeof l === 'string' ? h('p', {}, l) : l))),
      h('div', { class: 'acts' },
        yes && h('button', { class: 'btn' + (danger ? ' danger' : ''), onclick: () => d.close('yes') }, yes),
        extra && h('button', { class: 'btn danger', onclick: () => d.close('extra') }, extra),
        h('button', { class: 'btn plain', onclick: () => d.close('') }, yes ? no : 'Close')));
    document.body.append(d);
    d.showModal();
  });
}
const field = (label, input, note) => h('label', { class: 'field' }, label, input, note && h('small', {}, note));
const NAME_NOTE = h('strong', { class: 'important' }, 'Other members will see this on the schedule.');
const phone = n => h('a', { class: 'tel', href: 'tel:+1-' + n }, n);
const callUs = () => ['contact Audrey at ', phone('403-647-6687'), ' or Lee at ', phone('403-360-1111'), '.'];
const input = (name, props = {}) => h('input', { name, required: true, ...props });
function form(kids, submitLabel, onsubmit) {
  const err = h('p', { class: 'err', role: 'alert' }), btn = h('button', { class: 'btn' }, submitLabel);
  return h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try { await onsubmit(Object.fromEntries(new FormData(e.target)), e.target); }
    catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
  } }, kids, err, btn);
}

// ---- Notices ----
/** Turns web addresses, emails and phone numbers into links. */
function linked(txt) {
  const out = [];
  let at = 0;
  for (const m of txt.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/gi)) {
    const t = m[0].replace(/[.,;:!?)'\]]+$/, ''), web = /^(https?:|www\.)/i.test(t);
    const href = web ? (/^http/i.test(t) ? t : 'https://' + t) : t.includes('@') ? 'mailto:' + t : 'tel:+1' + t.replace(/\D/g, '');
    out.push(txt.slice(at, m.index), h('a', { href, target: web && '_blank', rel: web && 'noopener' }, t));
    at = m.index + t.length;
  }
  return [...out, txt.slice(at)];
}
const noticeDate = d => fmtDate(d, { month: 'long', day: 'numeric', year: 'numeric' });
function noticeCard(n, brief) {
  const start = n.body.split('\n').slice(0, 4).join('\n');
  const short = start.length > 140 ? start.slice(0, 140).replace(/\s+\S*$/, '') : start, cut = brief && short.length < n.body.length;
  return h('article', { class: 'panel notice' + (n.important ? ' urgent' : '') },
    n.important && h('p', { class: 'flag' }, 'Important'),
    h('h2', {}, n.title),
    n.body && h('p', { class: 'words' }, linked(cut ? short + '…' : n.body)),
    cut && h('p', {}, h('a', { href: '#/notices' }, 'Read more')),
    h('p', { class: 'muted' }, 'Posted ' + noticeDate(n.posted) + (n.members ? '. Members only' : '')));
}
/** The newest notices, for the top of the schedule. Problems here must never hide the schedule. */
async function loadNotices(box) {
  const list = await api('/notices').catch(() => null), now = JSON.stringify(list);
  if (!list || box.shown === now) return;
  box.shown = now;
  box.replaceChildren(...(list.length ? [h('section', { class: 'stack notices', 'aria-label': 'Notices' }, list.slice(0, 3).map(n => noticeCard(n, true)),
    list.length > 3 && h('a', { href: '#/notices' }, `See all ${list.length} notices`))] : []));
}

// ---- My bookings ----
const times = b => `${hour(b.hour)} to ${hour(b.endHour)}`;
const cancelBtn = (label, question, lines, yes, fn) => h('button', { class: 'btn plain', onclick: async e => {
  const btn = e.currentTarget;
  if (await ask(question, lines, yes, { no: 'Keep it' })) act(btn, async () => { await fn(); toast('Booking cancelled.'); route(); });
} }, label);
const cancelOne = b => (b.canCancel
  ? cancelBtn('Cancel', 'Cancel this booking?', [`${b.name}, ${fmtDate(b.date)}, ${times(b)}`,
    ...(b.hours > 1 ? ['To give up just one hour, tap that hour on the schedule instead.'] : [])], 'Cancel booking', () => api('/cancel', { ids: b.ids }))
  : h('p', { class: 'muted' }, 'Too late to cancel online'));
const single = b => h('div', { class: 'item' },
  h('div', {}, h('h2', {}, b.name), h('p', {}, `${fmtDate(b.date)}, ${times(b)}`), b.info && h('p', { class: 'muted' }, b.info)), cancelOne(b));
function series(g) {
  const b = g[0], day = fmtDate(b.date, { weekday: 'long' }), from = g.find(x => x.canCancel);
  return h('div', { class: 'item' },
    h('div', {}, h('h2', {}, b.name), h('p', {}, `Every ${day}, ${times(b)}`),
      h('p', {}, `Next: ${fmtDate(b.date)}. ${plural(g.length, 'date')} left, until ${fmtDate(g.at(-1).date, { month: 'long', day: 'numeric', year: 'numeric' })}.`),
      b.info && h('p', { class: 'muted' }, b.info)),
    from && cancelBtn('Cancel all', `Cancel every ${day}?`, [`${b.name}, ${times(b)}. This cancels ${plural(g.filter(x => x.canCancel).length, 'date')}.`], 'Cancel all', () => api('/cancel-series', { id: from.ids[0] })),
    h('details', {}, h('summary', {}, 'See or cancel single dates'),
      g.map(x => h('div', { class: 'item' }, h('div', {}, `${fmtDate(x.date)}, ${times(x)}`), cancelOne(x)))));
}

// ---- Signing in ----
// Home is the sign-in page for visitors, and today's schedule for members.
const homeLink = (cls, ...kids) => {
  const hash = me ? '#/book' : '#/login';
  return h('a', { class: cls, href: hash, onclick: () => {
    view.date = null;
    if (location.hash === hash) { scrollTo(0, 0); route(); } // Already there, so the address won't change.
  } }, ...kids);
};
function gate(title, ...kids) {
  return h('div', { class: 'gate stack' },
    homeLink('home', h('img', { class: 'logo', src: 'logo.svg', alt: 'Masinasin Golf, with a 1953-54 champions basketball. Home', width: 260, height: 260 })),
    h('h1', {}, 'Masinasin Community Center'),
    h('div', { class: 'panel stack' }, h('h2', {}, title), kids));
}
const emailField = () => field('Email', input('email', { type: 'email', autocomplete: 'email', inputmode: 'email' }));
const swap = node => { $('main').replaceChildren(node); $('main').focus(); };
const sent = email => swap(gate('Check your email',
  h('p', {}, `If ${email} belongs to a member, we've sent it a link to choose a password.`),
  h('p', { class: 'muted' }, 'Nothing after a few minutes? Look in your junk folder, or try again.'),
  h('a', { href: '#/login' }, 'Back to sign in')));

const pages = {
  login: () => gate('Sign in to book golf or the gym',
    form([emailField(), field('Password', input('password', { type: 'password', autocomplete: 'current-password' }))], 'Sign in',
      async v => { await api('/login', v); await start('#/book'); }),
    h('p', {}, h('a', { href: '#/forgot' }, 'Forgot your password?')),
    h('a', { class: 'btn plain', href: '#/book' }, 'See the schedule'),
    h('p', { class: 'muted' }, 'Anyone can see the schedule, but only members can book. To become a member, ', ...callUs())),

  forgot: () => gate('Choose a new password',
    form([emailField()], 'Email me a link', async v => { await api('/forgot', v); sent(v.email); }),
    h('a', { href: '#/login' }, 'Back to sign in')),

  async set(token) {
    let t;
    try { t = await api('/token', { token }); }
    catch (e) { return gate('That link didn\'t work', h('p', {}, e.message), h('a', { class: 'btn', href: '#/forgot' }, 'Get a new link')); }
    return gate(t.isNew ? 'Welcome! Set up your account' : 'Choose a new password',
      form([
        h('input', { type: 'hidden', name: 'username', autocomplete: 'username', value: t.email }),
        t.isNew && field('Your name', input('name', { value: t.name, autocomplete: 'name', maxlength: 60 }), NAME_NOTE.cloneNode(true)),
        field('Password', input('password', { type: 'password', autocomplete: 'new-password', minlength: 8 }), 'At least 8 characters.'),
      ], t.isNew ? 'Start booking' : 'Save password',
      async v => { await api('/password', { token, name: v.name, password: v.password }); await start('#/book'); }));
  },

  // ---- Schedule ----
  async book() {
    const root = h('div');
    view.notices = h('div');
    await Promise.all([loadDay(view.date), loadNotices(view.notices)]);
    view.root = root;
    drawDay();
    return h('div', {}, view.notices, root);
  },

  async notices() {
    const list = await api('/notices');
    return h('div', { class: 'stack' }, h('h1', {}, 'Notices'),
      list.length ? list.map(n => noticeCard(n)) : h('div', { class: 'panel' }, h('p', {}, 'There are no notices right now.')),
      h('div', {}, h('a', { class: 'btn plain', href: '#/book' }, 'Back to the schedule')));
  },

  async mine() {
    const { bookings, cutoff } = await api('/mine');
    return h('div', { class: 'stack' }, h('h1', {}, 'My bookings'),
      bookings.length ? h('div', { class: 'panel' }, [...Map.groupBy(bookings, b => b.series || b).values()].map(g => (g.length > 1 ? series(g) : single(g[0]))))
        : h('div', { class: 'panel stack' }, h('p', {}, 'You have nothing booked.'), h('div', {}, h('a', { class: 'btn', href: '#/book' }, 'Book a time'))),
      cutoff > 0 && h('p', { class: 'muted' }, `You can cancel up to ${plural(cutoff, 'hour')} before your booking starts.`));
  },

  account: () => h('div', { class: 'stack' }, h('h1', {}, 'My account'),
    h('div', { class: 'panel' }, form([
      field('Your name', input('name', { value: me.name, autocomplete: 'name', maxlength: 60 }), NAME_NOTE.cloneNode(true)),
      h('p', {}, 'Email: ', me.email),
      h('h2', {}, 'Change password'),
      field('Current password', input('current', { type: 'password', autocomplete: 'current-password', required: false })),
      field('New password', input('password', { type: 'password', autocomplete: 'new-password', minlength: 8, required: false }), 'Leave blank to keep your current one.'),
    ], 'Save changes', async v => { await api('/account', v); toast('Changes saved.'); await start('#/account'); })),
    h('div', {}, h('button', { class: 'btn plain', onclick: signOut }, 'Sign out'))),

  // ---- Administration ----
  async admin(tab = 'members') {
    if (!me.admin) { location.hash = '#/book'; return h('div'); }
    const tabs = { members: 'Members', notices: 'Notices', block: 'Block time', settings: 'Instructions and rules', usage: 'Usage' };
    if (!tabs[tab]) tab = 'members';
    return h('div', { class: 'stack' }, h('h1', {}, 'Admin'),
      h('div', { class: 'sub' }, Object.entries(tabs).map(([k, v]) => h('a', { href: '#/admin/' + k, 'aria-current': k === tab && 'page' }, v))),
      await adminTabs[tab]());
  },
};

const view = { date: null, data: null, sel: new Set(), early: false, root: null };
const key = (space, hr) => `${space} ${hr}`;
async function loadDay(date) {
  const data = await api('/day' + (date ? '?date=' + date : ''));
  if (me && !data.member) { me = null; location.hash = '#/login'; route(); throw new Error('Please sign in again.'); }
  if (data.date !== view.date) { view.sel.clear(); view.early = false; }
  view.date = data.date; view.data = data;
  // Drop anything someone else has just taken.
  let lost = 0;
  for (const s of data.slots) if (view.sel.delete(key(s.space, s.hour))) lost++;
  if (lost) toast('Someone just booked a time you had picked.');
}
const goDay = d => loadDay(d).then(drawDay, e => toast(e.message));

function drawDay() {
  const { date, now, spaces, slots } = view.data;
  const at = new Map(slots.map(s => [key(s.space, s.hour), s]));
  const isToday = date === now.date, past = hr => date < now.date || (isToday && hr < now.hour);
  // Hours that are over, or the middle of the night, start folded away.
  const foldTo = date < now.date ? 0 : isToday ? now.hour : 6;
  const folded = view.early ? 0 : foldTo;
  const foldedBooked = slots.filter(s => s.hour < foldTo).length;
  const monday = addDays(date, -((asDate(date).getUTCDay() + 6) % 7));
  const day = d => h('button', { 'aria-pressed': String(d === date), class: d === now.date && 'today', 'aria-label': fmtDate(d), onclick: () => goDay(d) },
    fmtDate(d, { weekday: 'short' }).replace('.', ''), h('b', {}, String(asDate(d).getUTCDate())));

  const cell = (sp, hr) => {
    const s = at.get(key(sp.id, hr)), label = `${sp.name}, ${hour(hr)}`;
    if (s) {
      const cls = 'cell ' + (s.kind === 'block' ? 'block' : s.mine ? 'mine' : 'taken');
      const txt = !me ? 'Booked' : s.mine ? 'You' : s.who;
      return s.mine || (me?.admin && s.kind === 'booking')
        ? h('button', { class: cls, 'aria-label': `${label}, booked by ${txt}. See options`, onclick: e => openSlot(e.currentTarget, sp, s) }, txt)
        : h('div', { class: cls }, txt);
    }
    if (past(hr)) return h('div', { class: 'cell past muted' }, 'Past');
    if (!me) return h('div', { class: 'cell free' }, 'Open');
    const k = key(sp.id, hr), on = view.sel.has(k);
    return h('button', { class: 'cell open' + (on ? ' sel' : ''), 'data-k': k, 'aria-pressed': String(on), 'aria-label': `${label}, open`,
      onclick: () => {
        on ? view.sel.delete(k) : view.sel.add(k);
        drawDay();
        view.root.querySelector(`[data-k="${k}"]`)?.focus({ preventScroll: true });
      } }, on ? '✓ Picked' : 'Open');
  };
  const rows = [];
  for (let hr = folded; hr < 24; hr++) rows.push(h('div', { class: 'row' }, h('div', { class: 'time' }, hour(hr)), spaces.map(sp => cell(sp, hr))));

  view.root.replaceChildren(...[
    !me && h('div', { class: 'panel visitor' }, h('p', {}, 'Only members can book. To become a member, ', ...callUs()), h('a', { class: 'btn', href: '#/login' }, 'Sign in to book')),
    h('div', { class: 'dayhead' }, h('h1', {}, (isToday ? 'Today, ' : '') + fmtDate(date, isToday ? { month: 'long', day: 'numeric' } : undefined)),
      h('div', { class: 'acts' }, !isToday && h('button', { class: 'btn plain', onclick: () => goDay(now.date) }, 'Today'),
        h('input', { type: 'date', 'aria-label': 'Go to a date', value: date, onchange: e => e.target.value && goDay(e.target.value) }))),
    h('div', { class: 'week' },
      h('button', { class: 'arrow', 'aria-label': 'Previous week', onclick: () => goDay(addDays(date, -7)) }, '‹'),
      Array.from({ length: 7 }, (_, i) => day(addDays(monday, i))),
      h('button', { class: 'arrow', 'aria-label': 'Next week', onclick: () => goDay(addDays(date, 7)) }, '›')),
    h('div', { class: 'grid' },
      h('div', { class: 'row heads' }, h('div'), spaces.map(s => h('div', {}, s.name))),
      foldTo > 0 && !view.early && h('button', { class: 'link early', onclick: () => { view.early = true; drawDay(); } },
        `Show ${isToday ? 'earlier hours' : `12 AM to ${hour(foldTo)}`}${foldedBooked ? ` (${foldedBooked} booked)` : ''}`),
      rows)].filter(Boolean));
  drawBar();
}

let members = null, barLabel = () => {};
function drawBar() {
  const n = view.sel.size;
  if (!n || !view.root?.isConnected && location.hash.slice(2, 6) !== 'book') return void $('bar').replaceChildren();
  if ($('bar').firstChild) return barLabel();
  const guest = h('input', { placeholder: 'Their name', 'aria-label': 'Name of the person', maxlength: 60, hidden: true });
  const pick = me.admin && h('select', { onchange: () => { guest.hidden = pick.value !== 'guest'; if (!guest.hidden) guest.focus(); } },
    h('option', { value: '' }, 'Myself'), h('option', { value: 'guest' }, 'A guest (no account)'));
  if (pick) (members ? Promise.resolve(members) : api('/admin/members')).then(list => {
    members = list;
    pick.append(...list.filter(m => !m.disabled && m.id !== me.id).map(m => h('option', { value: m.id }, m.name)));
  }).catch(e => toast(e.message));
  const day = fmtDate(view.date, { weekday: 'long' }), date = view.date;
  const until = h('input', { type: 'date', 'aria-label': 'Repeat until', value: addDays(date, 84), min: addDays(date, 7), max: addDays(date, 364), hidden: true, onchange: () => barLabel() });
  const repeat = h('select', { onchange: () => { until.hidden = !repeat.value; barLabel(); } },
    h('option', { value: '' }, 'Just this day'), h('option', { value: 'weekly' }, `Every ${day} until`));
  const weeks = () => (repeat.value && until.value >= addDays(date, 7) ? Math.floor((asDate(until.value) - asDate(date)) / 6048e5) + 1 : 1);
  barLabel = () => { $('bar').querySelector('.btn').textContent = `Book ${plural(view.sel.size, 'hour')}` + (weeks() > 1 ? ` on ${weeks()} ${day}s` : ''); };
  $('bar').replaceChildren(h('div', { class: 'in' },
    h('label', {}, 'Repeat', repeat, until),
    pick && h('label', {}, 'Booking for', pick, guest),
    h('div', { class: 'acts' },
      h('button', { class: 'link', onclick: () => { view.sel.clear(); drawDay(); } }, 'Clear'),
      h('button', { class: 'btn', onclick: e => act(e.currentTarget, async () => {
        if (pick?.value === 'guest' && !guest.value.trim()) { guest.focus(); throw new Error('Please enter their name.'); }
        const slots = [...view.sel].map(k => { const [space, hr] = k.split(' '); return { space, date: view.date, hour: +hr }; });
        if (repeat.value && !until.value) { until.focus(); throw new Error('Please choose the last date.'); }
        const what = { slots, ...(repeat.value && { repeatUntil: until.value }), ...(pick?.value === 'guest' ? { guest: guest.value } : pick?.value ? { memberId: +pick.value } : {}) };
        try {
          try { await api('/book', what); } catch (err) {
            const { clashes, free } = err.data || {};
            if (!clashes) throw err;
            if (!await ask('Some dates are taken', [`${plural(clashes.length, 'date')} can't be booked:`,
              h('ul', { class: 'clashes' }, clashes.map(x => h('li', {}, `${fmtDate(x.date)}, ${hour(x.hour)} (${x.who})`))),
              `Do you want to book the other ${plural(free, 'date')}?`], `Book ${plural(free, 'date')}`, { danger: false })) return;
            await api('/book', { ...what, skip: true });
          }
          view.sel.clear();
          if (!pick?.value) { location.hash = '#/mine'; toast('You\'re booked. A confirmation is on its way to your email.'); }
          else { toast('Booked.'); await goDay(view.date); }
        } catch (err) { if (err.status === 409) await goDay(view.date); throw err; }
      }) }, `Book ${plural(n, 'hour')}`))));
}

async function openSlot(btn, sp, s) {
  const { now, cutoff } = view.data;
  const away = (asDate(view.date) - asDate(now.date)) / 36e5 + s.hour - now.hour;
  const over = away < 0, allowed = !over && (me.admin || away > cutoff || away >= cutoff && cutoff === 0);
  const yes = await ask(`${sp.name}, ${hour(s.hour)} to ${hour(s.hour + 1)}`,
    [fmtDate(view.date), s.mine ? 'This is your booking.' : `Booked by ${s.who}.`, ...(s.repeats ? ['It repeats every week.'] : []),
      ...(s.mine && !over ? [h('p', {}, h('a', { href: '#/mine', onclick: e => e.target.closest('dialog').close('') }, 'See it in My bookings'))] : []),
      ...(!allowed && !over ? [`It's too late to cancel online. Bookings can be cancelled up to ${plural(cutoff, 'hour')} ahead.`] : [])],
    allowed && 'Cancel this hour', { no: 'Keep it', extra: allowed && s.repeats && 'Cancel this and all later weeks' });
  if (yes) act(btn, async () => {
    await (yes === 'extra' ? api('/cancel-series', { id: s.id }) : api('/cancel', { ids: [s.id] }));
    toast(yes === 'extra' ? 'Those weeks are open again.' : 'That hour is open again.');
    await goDay(view.date); });
}

const adminTabs = {
  async members() {
    const list = members = await api('/admin/members');
    const set = (m, f, on) => async e => {
      const btn = e.currentTarget;
      const q = f === 'admin'
        ? on ? [`Make ${m.name} an administrator?`, ['They will be able to manage members, bookings and rules.'], 'Make administrator', { danger: false }]
          : [`Remove ${m.name} as an administrator?`, ['They can still book as a member.'], 'Remove']
        : on ? [`Turn off ${m.name}'s account?`, ['They won\'t be able to sign in, and their upcoming bookings will be cancelled.'], 'Turn off'] : null;
      if (q && !await ask(...q)) return;
      act(btn, async () => { await api('/admin/member', { id: m.id, field: f, on }); route(); });
    };
    const tell = (r, m) => toast(r.sent ? `Invitation sent to ${m.email}.` : `We couldn't send the email to ${m.email}. Try "Send invitation again" in a few minutes.`);
    const again = m => e => act(e.currentTarget, async () => tell(await api('/admin/invite', { id: m.id }), m));
    const remove = m => async e => {
      const btn = e.currentTarget;
      if (await ask(`Remove ${m.name}?`, ['Their invitation will stop working, and anything booked for them will be cancelled.'], 'Remove'))
        act(btn, async () => { await api('/admin/remove', { id: m.id }); route(); });
    };
    return h('div', { class: 'stack' },
      h('div', { class: 'panel stack' }, h('h2', {}, 'Add a person'),
        h('p', { class: 'muted' }, 'We\'ll email them a link to choose their own password. Their email address is their username.'),
        form([h('div', { class: 'two' }, field('Name', input('name', { maxlength: 60, autocomplete: 'off' })), field('Email', input('email', { type: 'email', autocomplete: 'off' }))),
          field('Role', h('select', { name: 'role' }, h('option', { value: 'member' }, 'Member: can book'), h('option', { value: 'admin' }, 'Administrator: can also manage members, bookings and rules')))], 'Add and send invitation',
          async v => { tell(await api('/admin/add', v), v); route(); })),
      h('div', { class: 'panel' }, h('h2', {}, plural(list.length, 'member')), list.map(m => h('div', { class: 'item' },
        h('div', {}, h('b', {}, m.name), m.admin ? ' (administrator)' : '', h('p', { class: 'muted' }, m.email),
          m.disabled ? h('p', { class: 'err' }, 'Account turned off') : !m.confirmed && h('p', { class: 'muted' }, 'Invited, hasn\'t set a password yet')),
        m.id === me.id ? h('span', { class: 'muted' }, 'You') : h('div', { class: 'acts' }, m.confirmed || m.disabled ? [
          !m.disabled && h('button', { class: 'btn plain', onclick: set(m, 'admin', !m.admin) }, m.admin ? 'Remove as admin' : 'Make admin'),
          h('button', { class: 'btn plain', onclick: set(m, 'disabled', !m.disabled) }, m.disabled ? 'Turn on' : 'Turn off')] : [
          h('button', { class: 'btn plain', onclick: again(m) }, 'Send invitation again'),
          h('button', { class: 'btn plain', onclick: remove(m) }, 'Remove')])))));
  },

  async block() {
    const [blocks, day] = await Promise.all([api('/admin/blocks'), api('/day')]);
    const hours = (name, from, to, val) => h('select', { name }, Array.from({ length: to - from + 1 }, (_, i) => h('option', { value: i + from, selected: i + from === val }, i + from === 24 ? '12 AM (midnight)' : hour(i + from))));
    const first = input('first', { type: 'date', value: day.now.date, min: day.now.date }), last = input('last', { type: 'date', value: day.now.date, min: day.now.date });
    first.addEventListener('change', () => { if (last.value < first.value) last.value = first.value; });
    return h('div', { class: 'stack' },
      h('div', { class: 'panel stack' }, h('h2', {}, 'Block off time'), h('p', { class: 'muted' }, 'For events, maintenance or regular activities. Members see the reason on the schedule and can\'t book over it.'),
        form([
          field('What is it for?', input('reason', { maxlength: 60, placeholder: 'Volleyball' })),
          field('Space', h('select', { name: 'space' }, day.spaces.map(s => h('option', { value: s.id }, s.name)))),
          h('div', { class: 'two' }, field('First day', first), field('Last day', last)),
          h('div', { class: 'two' }, field('From', hours('hour', 0, 23, 18)), field('Until', hours('endHour', 1, 24, 20))),
          field('Repeats', h('select', { name: 'repeat' }, h('option', { value: 'daily' }, 'Every day in those dates'), h('option', { value: 'weekly' }, 'Once a week, same weekday as the first day'))),
        ], 'Block this time', async v => { await api('/admin/block', { ...v, hour: +v.hour, endHour: +v.endHour }); toast('Time blocked.'); route(); })),
      h('div', { class: 'panel' }, h('h2', {}, 'Coming up'), blocks.length ? blocks.map(b => h('div', { class: 'item' },
        h('div', {}, h('b', {}, b.label), h('p', {}, `${b.name}, ${hour(b.hour)} to ${hour(b.endHour)}`),
          h('p', { class: 'muted' }, b.days === 1 ? fmtDate(b.first) : `${plural(b.days, 'day')}, ${fmtDate(b.first)} to ${fmtDate(b.last)}`)),
        h('button', { class: 'btn plain', onclick: async e => {
          const btn = e.currentTarget;
          if (await ask(`Remove "${b.label}"?`, ['All of its upcoming hours will open up for booking.'], 'Remove')) act(btn, async () => { await api('/admin/unblock', { id: b.block_id }); route(); });
        } }, 'Remove'))) : h('p', { class: 'muted' }, 'Nothing is blocked off.')));
  },

  async notices(editing) {
    const { today, notices } = await api('/admin/notices'), n = editing || {};
    const show = async (btn, x) => act(btn, async () => { const next = await this.notices(x); btn.closest('.notes').replaceWith(next); scrollTo(0, 0); next.querySelector('[name=title]').focus(); });
    const tick = (name, label, note) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', name, checked: !!n[name] }), h('span', {}, label, h('small', {}, note)));
    return h('div', { class: 'stack notes' },
      h('div', { class: 'panel stack' }, h('h2', {}, editing ? 'Change this notice' : 'Post a notice'),
        h('p', { class: 'muted' }, 'Notices show above the schedule, for members and visitors.'),
        form([
          field('Title', input('title', { maxlength: 80, value: n.title, placeholder: 'Gym closed Saturday' })),
          field('Message', h('textarea', { name: 'body', rows: 5, maxlength: 2000, value: n.body }), 'Optional. Web addresses, emails and phone numbers become links.'),
          field('Last day to show it', input('until', { type: 'date', required: false, min: today, value: n.until }), 'Optional. Leave blank to keep it up until you delete it.'),
          tick('important', 'Important', 'Stays at the top and stands out.'),
          tick('members', 'Members only', 'Hidden from visitors who aren\'t signed in.'),
        ], editing ? 'Save changes' : 'Post', async v => {
          await api('/admin/notice', { ...(editing && { id: n.id }), title: v.title, body: v.body, until: v.until, important: !!v.important, members: !!v.members });
          toast(editing ? 'Notice changed.' : 'Notice posted.'); await route();
        }),
        editing && h('div', {}, h('button', { class: 'btn plain', onclick: e => show(e.currentTarget) }, 'Go back without saving'))),
      h('div', { class: 'panel' }, h('h2', {}, plural(notices.length, 'notice')), notices.length ? notices.map(x => h('div', { class: 'item' },
        h('div', {}, h('b', {}, x.title), h('p', { class: 'muted' }, [`Posted ${noticeDate(x.posted)}`, x.important && 'Important', x.members && 'Members only', x.until && x.until >= today && `Shows until ${noticeDate(x.until)}`].filter(Boolean).join('. ')),
          x.until && x.until < today && h('p', { class: 'err' }, `Came down after ${noticeDate(x.until)}`)),
        h('div', { class: 'acts' },
          h('button', { class: 'btn plain', 'aria-label': `Edit ${x.title}`, onclick: e => show(e.currentTarget, x) }, 'Edit'),
          h('button', { class: 'btn plain', 'aria-label': `Delete ${x.title}`, onclick: async e => {
            const btn = e.currentTarget;
            if (await ask(`Delete "${x.title}"?`, ['It will be gone for everyone.'], 'Delete')) act(btn, async () => { await api('/admin/notice-delete', { id: x.id }); toast('Notice deleted.'); route(); });
          } }, 'Delete')))) : h('p', { class: 'muted' }, 'Nothing posted yet.')));
  },

  async settings() {
    const s = await api('/admin/settings');
    return h('div', { class: 'panel' }, form([
      s.spaces.map(sp => h('div', { class: 'stack' }, h('h2', {}, sp.name),
        field('Instructions', h('textarea', { name: 'info-' + sp.id, rows: 2, maxlength: 500, value: sp.info }), 'Optional, such as turning off the lights. Shown to people with a booking, on their bookings page and in their emails.'))),
      h('h2', {}, 'Cancelling'),
      field('Hours of notice members must give', input('cutoff', { type: 'number', min: 0, max: 168, value: s.cutoff, inputmode: 'numeric' }), 'Administrators can cancel at any time.'),
    ], 'Save', async v => {
      await api('/admin/settings', { cutoff: +v.cutoff, spaces: s.spaces.map(sp => ({ id: sp.id, info: v['info-' + sp.id] })) });
      toast('Saved.');
    }));
  },

  async usage(month = '') {
    const u = await api('/admin/usage?month=' + month), name = m => fmtDate(m + '-01', { month: 'long', year: 'numeric' });
    const table = (heads, rows) => h('table', {}, h('thead', {}, h('tr', {}, heads.map(x => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, rows.map(r => h('tr', {}, r.map(x => h('td', {}, x))))));
    const months = [...new Set([u.thisMonth, ...u.months.map(r => r.month)])].sort().reverse();
    const pick = h('select', { onchange: async e => {
      const old = e.target.closest('.usage');
      e.target.disabled = true;
      try { const next = await this.usage(e.target.value); old.replaceWith(next); next.querySelector('select').focus(); }
      catch (err) { e.target.disabled = false; e.target.value = u.month; toast(err.message); }
    } }, months.map(m => h('option', { value: m }, name(m))), h('option', { value: 'all' }, 'All time, up to now'));
    pick.value = u.month;
    return h('div', { class: 'usage stack' },
      h('div', { class: 'panel stack' }, h('h2', {}, 'Hours by member'), field('Show', pick),
        table(['Name', 'Golf', 'Gym', 'Total'], u.members.map(m => [
          [m.name, m.guest ? h('small', { class: 'who' }, 'Guest') : h('small', { class: 'who' }, m.email + (m.off ? ' (access turned off)' : ''))],
          String(m.golf), String(m.gym), String(m.golf + m.gym)])),
        u.month !== 'all' && u.month >= u.thisMonth && h('p', { class: 'muted' }, 'Includes bookings still to come that month.')),
      h('div', { class: 'panel stack' }, h('h2', {}, 'Hours booked by month'),
        u.months.length ? table(['Month', 'Golf', 'Gym', 'People'], u.months.map(r => [fmtDate(r.month + '-01', { month: 'short', year: 'numeric' }), String(r.golf), String(r.gym), String(r.people)]))
          : h('p', { class: 'muted' }, 'No bookings yet.'),
        h('div', {}, h('a', { class: 'btn plain', href: 'api/admin/bookings.csv' }, 'Download all bookings for Excel'))));
  },
};

// ---- Getting around ----
const signOut = e => act(e.currentTarget, async () => { await api('/logout', {}); await start('#/login'); });
const PUBLIC = ['login', 'forgot', 'set'], ANYONE = ['book', 'notices'];
let turn = 0;
async function route() {
  const mineTurn = ++turn;
  let [page, arg] = location.hash.slice(2).split('/');
  if (page !== 'set' && (!Object.hasOwn(pages, page) || (!ANYONE.includes(page) && !me !== PUBLIC.includes(page)))) {
    page = me ? 'book' : 'login';
    history.replaceState(null, '', '#/' + page);
  }
  if (page !== 'book') { view.root = null; view.sel.clear(); }
  $('bar').replaceChildren();
  const open = ANYONE.includes(page) || (me && page !== 'set');
  $('top').replaceChildren(...(open ? [h('div', { class: 'in' },
    h('div', { class: 'top' },
      homeLink('brand', h('img', { src: 'mark.svg', alt: '', width: 52, height: 52 }), 'Masinasin Community Center'),
      me && h('button', { class: 'signout', onclick: signOut }, 'Sign out')),
    h('nav', { 'aria-label': 'Main' }, (!me ? [['book', 'Schedule'], ['login', 'Sign in']] : [['book', 'Book'], ['mine', 'My bookings'], ['account', 'Account'], ...(me.admin ? [['admin', 'Admin']] : [])])
      .map(([k, v]) => h('a', { href: '#/' + k, 'aria-current': k === page && 'page' }, v))))] : []));
  let node;
  try { node = await pages[page](arg); }
  catch (e) { node = h('div', { class: 'panel stack' }, h('p', {}, e.message), h('div', {}, h('button', { class: 'btn', onclick: route }, 'Try again'))); }
  if (mineTurn === turn) $('main').replaceChildren(node);
}
async function start(hash) {
  members = null;
  try { me = (await api('/me')).user; } catch (e) {
    return void $('main').replaceChildren(h('div', { class: 'panel stack' }, h('p', {}, e.message), h('div', {}, h('button', { class: 'btn', onclick: () => start() }, 'Try again'))));
  }
  if (hash) history.replaceState(null, '', hash);
  await route();
  if (hash) scrollTo(0, 0);
}
addEventListener('hashchange', () => { scrollTo(0, 0); route(); });

// Keep the schedule current while someone is looking at it.
const refresh = () => {
  if (document.hidden || !view.root?.isConnected || document.querySelector('dialog') || view.root.contains(document.activeElement) && document.activeElement.type === 'date') return;
  loadNotices(view.notices);
  loadDay(view.date).then(() => {
    const k = document.activeElement?.dataset?.k;
    drawDay();
    if (k) view.root.querySelector(`[data-k="${k}"]`)?.focus({ preventScroll: true });
  }).catch(() => {});
};
setInterval(refresh, 30e3);
document.addEventListener('visibilitychange', refresh);
start();
