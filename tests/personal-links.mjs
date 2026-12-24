// Personal links: owner API, guest rules, single use and the shipped pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createServer, request} from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createHash, createHmac, randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {testDocument} from './booking-types-dom.mjs';
import {fixture, root, binary, port} from './provider-fixture.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const digest = path => createHash('sha256').update(readFileSync(new URL('../' + path, import.meta.url))).digest('hex').slice(0, 16);
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const call = (f, method, body, headers = f.owner) => fetch(f.origin + '/api/invites', {method, redirect: 'manual', headers: {'Content-Type': 'application/json', ...headers}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
const fields = {guestName: 'Maya', topic: 'The grant budget', durationMinutes: 45, skipCaps: false};
async function createLink(f, extra = {}) {
  const r = await call(f, 'POST', {...fields, ...extra});
  assert.equal(r.status, 200, await r.clone().text());
  const {invite} = await r.json();
  return {...invite, token: new URLSearchParams(new URL(invite.link).hash.slice(1)).get('i')};
}
const listed = async f => (await (await call(f, 'GET')).json()).invites;

test('only the signed-in owner creates, lists and revokes links', async t => {
  const f = await fixture(t);
  for (const method of ['GET', 'POST', 'DELETE']) assert.equal((await call(f, method, method === 'GET' ? undefined : fields, {})).status, 401, method);
  for (const headers of [{Cookie: f.owner.Cookie}, {...f.owner, Origin: 'https://evil.example.test'}, {...f.owner, 'X-Jev-Owner': '0'}]) {
    assert.equal((await call(f, 'POST', fields, headers)).status, 403);
    assert.equal((await call(f, 'DELETE', {id: 'anything'}, headers)).status, 403);
  }
  assert.deepEqual(await listed(f), []);
  const first = await createLink(f, {guestName: '  Maya  '});
  await sleep(5);
  const second = await createLink(f, {guestName: 'Noor', durationMinutes: 60, skipCaps: true});
  assert.equal(first.guestName, 'Maya');
  assert.equal(first.state, 'active');
  assert.equal(Date.parse(first.expiresAt) - Date.parse(first.createdAt), 14 * 86_400_000);
  assert.match(first.link, /^https:\/\/book\.jaack\.me\/#i=[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}$/);
  const all = await listed(f);
  assert.deepEqual(all.map(i => [i.guestName, i.durationMinutes, i.skipCaps, i.state]), [['Noor', 60, true, 'active'], ['Maya', 45, false, 'active']]);
  assert.equal(all[1].link, first.link, 'The list derives the same link again');
  const stored = JSON.stringify(f.store.db.prepare('SELECT * FROM invites').all());
  assert.ok(!stored.includes(first.token.split('.')[1]), 'Tokens are not stored');
  assert.equal((await call(f, 'DELETE', {id: 'missing'})).status, 404);
  assert.equal((await call(f, 'DELETE', {id: second.id})).status, 200);
  assert.equal((await call(f, 'DELETE', {id: second.id})).status, 200);
  assert.deepEqual((await listed(f)).map(i => i.state), ['revoked', 'active']);
  f.store.db.prepare('UPDATE invites SET expires_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), first.id);
  assert.deepEqual((await listed(f)).map(i => i.state), ['revoked', 'expired']);
});

test('a link that can still book stays listed and revocable past 100 newer ones', async t => {
  const f = await fixture(t);
  const active = await createLink(f, {guestName: 'Oldest active'}), expired = await createLink(f, {guestName: 'Oldest expired'}), revoked = await createLink(f, {guestName: 'Oldest revoked'});
  const age = f.store.db.prepare('UPDATE invites SET created_at=? WHERE id=?');
  for (const link of [active, expired, revoked]) age.run('2020-01-01T00:00:00.000Z', link.id);
  f.store.db.prepare('UPDATE invites SET expires_at=? WHERE id=?').run('2020-01-15T00:00:00.000Z', expired.id);
  await call(f, 'DELETE', {id: revoked.id});
  for (let i = 0; i < 101; i += 1) await createLink(f, {guestName: 'Newer ' + i});
  const all = await listed(f);
  assert.equal(all.length, 102, 'The newest 100, plus the two older links still active');
  assert.ok(all.every(i => i.state === 'active'));
  assert.equal(all.at(-1).id, active.id);
  assert.ok(!all.some(i => [expired.id, revoked.id].includes(i.id)), 'Old history stays bounded');
  assert.equal((await call(f, 'DELETE', {id: active.id})).status, 200);
  assert.equal((await listed(f)).length, 101);
  assert.equal((await json(f, '/api/invite/view', {invite: active.token})).code, 'invite_revoked');
});

test('link fields are strictly validated', async t => {
  const f = await fixture(t);
  const bad = [
    {guestName: ''}, {guestName: '   '}, {guestName: 'a'.repeat(81)}, {guestName: 'two\nlines'}, {guestName: 'tab\there'}, {guestName: 'sep\u2028'}, {guestName: 7},
    {topic: ''}, {topic: 'a'.repeat(121)}, {topic: 'two\rlines'}, {topic: 'c1\u0085'}, {topic: null},
    {durationMinutes: 15}, {durationMinutes: 90}, {durationMinutes: '30'}, {durationMinutes: null},
    {skipCaps: 'true'}, {skipCaps: 1}, {skipCaps: undefined}, {bookingType: 'personal'},
  ];
  for (const extra of bad) assert.equal((await call(f, 'POST', {...fields, ...extra})).status, 400, JSON.stringify(extra));
  assert.deepEqual(await listed(f), []);
  await createLink(f, {guestName: 'é'.repeat(80), topic: 'é'.repeat(120), durationMinutes: 30});
});

const types = [
  {id: 'personal', label: 'Personal', accountId: 'owner@example.test', calendarId: 'personal-work@group.example.test', default: true},
  {id: 'team1', label: 'Team1', accountId: 'team@team.example.test', calendarId: 'team-work@group.example.test'},
];

test('a link names a configured booking type and never its destination', async t => {
  const f = await fixture(t, {bookingTypes: types, bookingAccounts: true});
  for (const bookingType of [undefined, null, 'unknown', 7]) assert.equal((await call(f, 'POST', {...fields, bookingType})).status, 400, String(bookingType));
  const made = await createLink(f, {bookingType: 'team1'});
  assert.equal(made.bookingTypeLabel, 'Team1');
  const listing = await (await call(f, 'GET')).text();
  assert.deepEqual(JSON.parse(listing).bookingTypes, [{id: 'personal', label: 'Personal', default: true}, {id: 'team1', label: 'Team1', default: false}]);
  for (const type of types) for (const secret of [type.accountId, type.calendarId]) assert.ok(!listing.includes(secret), secret);
});

test('revoking a link keeps the calendar preview', async t => {
  const f = await fixture(t);
  const made = await createLink(f);
  const month = {month: new Date().toISOString().slice(0, 7), viewerTimeZone: 'Europe/Rome', durationMinutes: 30};
  assert.equal((await f.api('/api/available-dates', month)).status, 200);
  const before = f.state.calls.length;
  assert.equal((await call(f, 'DELETE', {id: made.id})).status, 200);
  await sleep(300);
  assert.equal(f.state.calls.length, before, 'No calendar refresh was triggered');
  assert.equal((await f.api('/api/available-dates', month)).status, 200);
});

test('the owner link API is not part of the public gateway', async t => {
  const calls = [];
  const upstream = createServer((req, res) => { calls.push(req.url); res.end('{}'); }).listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const gatewayPort = await port();
  const child = spawn(binary, ['--public'], {cwd: root, env: {PATH: process.env.PATH, PUBLIC_PORT: String(gatewayPort), PUBLIC_HOST: 'book.example.test', INTERNAL_ORIGIN: `http://127.0.0.1:${upstream.address().port}`}, stdio: ['ignore', 'pipe', 'pipe']});
  t.after(async () => { child.kill(); await once(child, 'exit'); upstream.closeAllConnections(); await new Promise(r => upstream.close(r)); });
  await once(child.stdout, 'data');
  const send = (path, method, headers = {}) => new Promise((resolve, reject) => {
    const req = request({hostname: '127.0.0.1', port: gatewayPort, path, method, headers: {Host: 'book.example.test', 'Content-Type': 'application/json', 'X-Jev-Booking': '1', 'X-Jev-Owner': '1', ...headers}}, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.end();
  });
  for (const path of ['/api/invites', '/api/invites/', '/api/invites?id=x', '/api/meetings', '/api/meetings/']) for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
    assert.equal(await send(path, method), 404, `${method} ${path}`);
  assert.deepEqual(calls, []);
});

async function dashboard({invites = [], types = [], clipboard} = {}) {
  const html = read('public/owner.html');
  for (const asset of ['owner.js', 'owner-app.css']) assert.ok(html.includes(`/assets/${asset}?v=${digest('public/assets/' + asset)}`), asset);
  const document = testDocument(html);
  const sent = [];
  const rows = [...invites];
  const context = vm.createContext({document, window: {addEventListener() {}, location: {search: ''}}, location: {search: ''}, history: {replaceState() {}}, navigator: {language: 'en-US', ...(clipboard ? {clipboard} : {})},
    Intl, Date, URL, URLSearchParams, Map, Set, console, setTimeout: () => 1, clearTimeout() {}, setInterval() {},
    fetch: async (path, options = {}) => {
      if (path !== '/api/invites') return {ok: true, json: async () => path === '/api/settings' ? {hours: {start: 9, end: 18}} : {}};
      const method = options.method || 'GET';
      if (method !== 'GET') sent.push({method, headers: options.headers, body: JSON.parse(options.body)});
      if (method === 'POST') {
        const body = JSON.parse(options.body);
        const invite = {id: 'new', ...body, bookingTypeLabel: null, state: 'active', expiresAt: '2031-01-07T12:00:00Z', link: 'https://book.example.test/#i=synthetic'};
        rows.unshift(invite);
        return {ok: true, json: async () => ({ok: true, invite})};
      }
      if (method === 'DELETE') rows.find(r => r.id === JSON.parse(options.body).id).state = 'revoked';
      return {ok: true, json: async () => ({invites: rows, bookingTypes: types})};
    },
  });
  vm.runInContext(`(async () => {${read('public/assets/owner.js')}\n})().catch(e => console.log(e))`, context);
  await settle();
  const get = id => document.getElementById(id);
  const fire = async (element, event = 'click') => { for (const fn of element.listeners[event] || []) await fn({target: element, preventDefault() {}}); await settle(); };
  return {document, get, fire, sent};
}

test('dashboard creates a link, offers to copy it and lists state with revoke', async () => {
  const copied = [];
  const row = (id, state) => ({id, guestName: '<b>' + id + '</b>', topic: 'Topic', durationMinutes: 30, skipCaps: false, state, expiresAt: '2031-01-07T12:00:00Z', link: 'https://book.example.test/#i=' + id});
  const page = await dashboard({invites: [row('one', 'active'), row('two', 'used'), row('three', 'expired'), row('four', 'revoked'), row('five', 'pending'), row('six', 'unavailable'), {...row('seven', 'revoked'), bookingPending: true}], clipboard: {writeText: async v => copied.push(v)}});
  assert.ok(page.get('invite-calendar').classList.contains('hidden'));
  const list = page.get('invite-list');
  assert.equal(list.children.length, 7);
  assert.match(list.children[4].textContent, /Not yet confirmed/);
  assert.match(list.children[5].textContent, /Unavailable: booking type removed/);
  assert.match(list.children[6].textContent, /Revoked.*booking not yet confirmed/);
  assert.match(list.children[0].textContent, /<b>one<\/b> · Topic.*Active.*30 min.*until 7 January/);
  assert.equal(list.querySelectorAll('b').length, 0, 'Names are text, never markup');
  assert.deepEqual(list.children.map(li => li.querySelectorAll('button').length), [2, 0, 0, 0, 1, 1, 0]);
  page.get('invite-name').value = 'Maya'; page.get('invite-topic').value = 'The grant budget';
  page.get('invite-skip').checked = true;
  await page.fire(page.get('invite-form'), 'submit');
  assert.deepEqual({...page.sent[0].body}, {guestName: 'Maya', topic: 'The grant budget', durationMinutes: 30, bookingType: null, skipCaps: true});
  assert.equal(page.sent[0].headers['X-Jev-Owner'], '1');
  assert.equal(page.get('invite-link').value, 'https://book.example.test/#i=synthetic');
  assert.equal(page.get('invite-link').getAttribute('readonly'), '');
  assert.ok(!page.get('invite-result').classList.contains('hidden'));
  await page.fire(page.get('invite-copy'));
  assert.deepEqual(copied, ['https://book.example.test/#i=synthetic']);
  assert.equal(page.get('invite-status').textContent, 'Link copied.');
  await page.fire(list.children[0].querySelector('.danger'));
  assert.deepEqual([page.sent[1].method, page.sent[1].body.id], ['DELETE', 'new']);
  assert.match(list.children[0].textContent, /Revoked/);
  assert.ok(page.get('invite-result').classList.contains('hidden'), 'A revoked link is no longer offered');
});

test('dashboard selects the link and says so when copying is blocked, and offers calendars', async () => {
  const page = await dashboard({types: [{id: 'personal', label: 'Personal', default: true}, {id: 'team1', label: 'Team1', default: false}], clipboard: {writeText: async () => { throw Error('denied'); }}});
  assert.ok(!page.get('invite-calendar').classList.contains('hidden'));
  page.get('invite-types').querySelectorAll('input')[1].click();
  await page.fire(page.get('invite-form'), 'submit');
  assert.equal(page.sent[0].body.bookingType, 'team1');
  const field = page.get('invite-link');
  let selected = false; field.select = () => { selected = true; };
  await page.fire(page.get('invite-copy'));
  assert.ok(selected);
  assert.match(page.get('invite-status').textContent, /selected/);
});

const rome = {viewerTimeZone: 'Europe/Rome', durationMinutes: 30};
const guest = {guestName: 'Maya', guestEmail: 'maya@example.test', brief: 'Whether to fund the grant'};
const minutes = slot => (Date.parse(slot.end) - Date.parse(slot.start)) / 60_000;
const json = async (f, path, body) => { const r = await f.api(path, body); return {status: r.status, ...(await r.json())}; };
// Without booking types the preview refresh after a booking is asynchronous.
async function ready(f, path, body) {
  for (let i = 0; i < 200; i += 1) {
    const value = await json(f, path, body);
    if (value.code !== 'calendar_refreshing') return value;
    await sleep(20);
  }
  throw Error('Preview never refreshed');
}

test('the guest sees only the link they were given', async t => {
  const f = await fixture(t, {bookingTypes: types, bookingAccounts: true});
  const made = await createLink(f, {bookingType: 'team1'});
  const view = await json(f, '/api/invite/view', {invite: made.token});
  assert.deepEqual(view, {status: 200, guestName: 'Maya', topic: 'The grant budget', durationMinutes: 45, bookingTypeLabel: 'Team1', expiresAt: made.expiresAt});
});

test('anything in the invite field must verify, with no fallback to public rules', async t => {
  const f = await fixture(t);
  const made = await createLink(f);
  const unknown = randomBytes(12).toString('base64url');
  const forged = unknown + '.' + createHmac('sha256', 'synthetic-key').update('jev-booking-invite-v1:' + unknown).digest('base64url');
  const slots = await json(f, '/api/availability', {...rome, date: '2030-10-07', durationMinutes: 45});
  const management = 'eHh4eHh4eHh4eHh4.' + createHmac('sha256', 'synthetic-key').update('jev-booking-management-v1:eHh4eHh4eHh4eHh4').digest('base64url');
  const tampered = made.token.slice(0, -2) + (made.token.endsWith('A_') ? 'B_' : 'A_');
  for (const invite of ['', null, 0, false, {}, [], 'nonsense', forged, management, tampered, ' ' + made.token]) {
    const label = JSON.stringify(invite);
    for (const [path, body] of [['/api/invite/view', {}], ['/api/availability', {...rome, date: '2030-10-07'}], ['/api/available-dates', {...rome, month: '2030-10'}], ['/api/book', {...rome, ...slots.candidates[0], ...guest, date: '2030-10-07', idempotencyKey: 'synthetic-bad-invite'}]]) {
      const value = await json(f, path, {...body, invite});
      assert.deepEqual([value.status, value.code], [400, 'invite_invalid'], `${path} ${label}`);
    }
  }
  assert.equal((await json(f, '/api/invite/view', {})).code, 'invite_invalid');
  assert.equal(f.state.creationCount, 0);
  // A personal link is not a management capability.
  assert.equal((await json(f, '/api/booking/view', {token: made.token})).code, 'link_invalid');
});

test('expired and revoked links say which', async t => {
  const f = await fixture(t);
  const revoked = await createLink(f), expired = await createLink(f);
  await call(f, 'DELETE', {id: revoked.id});
  f.store.db.prepare('UPDATE invites SET expires_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), expired.id);
  for (const [link, code] of [[revoked, 'invite_revoked'], [expired, 'invite_expired']])
    for (const path of ['/api/invite/view', '/api/availability', '/api/available-dates'])
      assert.equal((await json(f, path, {...rome, date: '2030-10-07', month: '2030-10', invite: link.token})).code, code, path);
});

test('load limits are skipped only by a link that allows it, and nothing else is', async t => {
  const f = await fixture(t, {loadMode: null, holidayFlag: ''});
  const strict = await createLink(f, {durationMinutes: 30}), past = await createLink(f, {durationMinutes: 30, skipCaps: true});
  const date = '2030-10-08';
  const publicDay = await json(f, '/api/availability', {...rome, date});
  assert.equal(publicDay.candidates.length, 1, 'Default limits offer one time a day');
  for (const extra of [{skipCaps: true}, {loadMode: {mode: 'normal'}}, {skip_caps: true}, {trust: true}, {settings: {loadMode: {mode: 'normal'}}}])
    assert.deepEqual((await json(f, '/api/availability', {...rome, date, ...extra})).candidates, publicDay.candidates, JSON.stringify(extra));
  assert.deepEqual((await json(f, '/api/availability', {...rome, date, invite: strict.token})).candidates, publicDay.candidates);
  const invited = await json(f, '/api/availability', {...rome, date, invite: past.token});
  assert.ok(invited.candidates.length > 1);
  // Closed days and calendar conflicts still block.
  for (const closed of ['2030-12-25', '2030-10-12']) assert.deepEqual((await json(f, '/api/availability', {...rome, date: closed, invite: past.token})).candidates, []);
  const monday = await json(f, '/api/availability', {...rome, date: '2030-10-07', invite: past.token});
  assert.ok(monday.candidates.every(c => Date.parse(c.start) >= Date.parse('2030-10-07T08:10:00Z')), 'Busy block and its buffer');
});

test('the month preview and the fresh booking check agree past the limits', async t => {
  const f = await fixture(t, {loadMode: {mode: 'ultraHeavy', tiers: {ultraHeavy: {maxPerDay: 1, maxPerWeek: 1}}}});
  const past = await createLink(f, {durationMinutes: 30, skipCaps: true});
  // A Monday, the day a weekly cap of one reaches first.
  const day = new Date(Date.now() + 14 * 86_400_000); while (day.getUTCDay() !== 1) day.setUTCDate(day.getUTCDate() + 1);
  const date = day.toISOString().slice(0, 10), month = {...rome, month: date.slice(0, 7)};
  const first = await ready(f, '/api/availability', {...rome, date});
  assert.equal(first.candidates.length, 1);
  assert.equal((await json(f, '/api/book', {...rome, ...first.candidates[0], ...guest, date, idempotencyKey: 'synthetic-public-first'})).status, 201);
  assert.deepEqual((await ready(f, '/api/availability', {...rome, date})).candidates, [], 'The public week is full');
  const dates = await ready(f, '/api/available-dates', {...month, invite: past.token});
  assert.ok(dates.dates.includes(date));
  assert.ok(!(await ready(f, '/api/available-dates', month)).dates.includes(date));
  const slot = dates.availabilityByDate[date].candidates.at(-1);
  const publicTry = await json(f, '/api/book', {...rome, ...slot, ...guest, date, idempotencyKey: 'synthetic-public-second', skipCaps: true, loadMode: {mode: 'normal'}});
  assert.equal(publicTry.code, 'slot_unavailable');
  const booked = await json(f, '/api/book', {...rome, ...slot, ...guest, date, invite: past.token, idempotencyKey: 'synthetic-past-limits'});
  assert.equal(booked.status, 201, JSON.stringify(booked));
});

const oneADay = {mode: 'ultraHeavy', tiers: {ultraHeavy: {maxPerDay: 1, maxPerWeek: 3}}};
// A whole week inside the month preview's 90 days, away from holidays and month ends.
const [mon, tue, wed, thu, fri] = (() => {
  const day = new Date(Date.now() + 14 * 86_400_000);
  const next = () => day.setUTCDate(day.getUTCDate() + 1);
  const key = offset => new Date(day.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  const holiday = /-(01-01|01-06|04-25|05-01|06-02|08-15|10-04|11-01|12-08|12-25|12-26)$/;
  // Easter Monday is covered by skipping any week that starts in its range.
  const unsuitable = () => day.getUTCDay() !== 1 || key(0).slice(0, 7) !== key(4).slice(0, 7)
    || [0, 1, 2, 3, 4, 7, 8, 9, 10, 11].some(n => holiday.test(key(n))) || /-(03-(1|2|3)|04-([01]|2[0-6]))/.test(key(0));
  while (unsuitable()) next();
  return [0, 1, 2, 3, 4].map(key);
})();
const nextWeek = date => new Date(Date.parse(date) + 7 * 86_400_000).toISOString().slice(0, 10);
let attempts = 0;
async function take(f, date, extra = {}) {
  const day = await ready(f, '/api/availability', {...rome, date, ...(extra.invite ? {invite: extra.invite} : {})});
  assert.ok(day.candidates?.length, date + ' has a time ' + JSON.stringify(day));
  const body = {...rome, ...day.candidates[0], ...guest, date, idempotencyKey: `synthetic-daily-${attempts += 1}`, ...extra};
  const made = await json(f, '/api/book', body);
  assert.equal(made.status, 201, JSON.stringify(made));
  return {body, token: tokenOf(made.booking), start: made.booking.start};
}
const openTimes = async (f, date, extra = {}) => (await ready(f, '/api/availability', {...rome, date, ...extra})).candidates.length;
const openDates = async f => (await ready(f, '/api/available-dates', {...rome, month: mon.slice(0, 7)})).dates.filter(d => d >= mon && d <= fri);
const move = async (f, token, date, slot) => {
  const view = await json(f, '/api/booking/view', {token});
  const reply = await f.api('/api/booking/change', {token, action: 'reschedule', revision: view.revision, date, viewerTimeZone: 'Europe/Rome', start: slot.start, end: slot.end});
  return {http: reply.status, ...(await reply.json())};
};
const cancel = async (f, token) => (await f.api('/api/booking/change', {token, action: 'cancel', revision: 0})).status;
const moves = (f, token, date, extra = {}) => json(f, '/api/booking/slots', {token, date, viewerTimeZone: 'Europe/Rome', ...extra});

test('a booked day stays full when the hours change, for preview and fresh booking', async t => {
  const f = await fixture(t, {loadMode: oneADay});
  const settings = f.store.getSetting('settings');
  // Offered before the first booking, submitted after it.
  f.store.putSetting('settings', {...settings, hours: {start: 14, end: 18}});
  const stale = (await ready(f, '/api/availability', {...rome, date: mon})).candidates[0];
  f.store.putSetting('settings', settings);
  const first = await take(f, mon);
  f.store.putSetting('settings', {...settings, hours: {start: 12, end: 18}});
  assert.equal(await openTimes(f, mon), 0);
  assert.deepEqual(await openDates(f), [tue, wed], 'The booked day is gone and two weekly places remain');
  f.store.putSetting('settings', {...settings, hours: {start: 14, end: 18}});
  const second = await json(f, '/api/book', {...rome, ...stale, ...guest, date: mon, idempotencyKey: 'synthetic-daily-stale'});
  assert.equal(second.code, 'slot_unavailable');
  const link = await createLink(f, {durationMinutes: 30, skipCaps: true});
  assert.ok(await openTimes(f, mon, {invite: link.token}) > 0, 'A link past the limits still offers the day');
  await take(f, mon, {invite: link.token});
  assert.equal(await cancel(f, first.token), 200);
  assert.equal(await openTimes(f, mon), 0, 'The linked booking still counts');
});

test('a full week closes, and cancelling frees its day', async t => {
  const f = await fixture(t, {loadMode: oneADay});
  await take(f, mon);
  await take(f, tue);
  const third = await take(f, wed);
  assert.deepEqual(await openDates(f), []);
  assert.equal(await openTimes(f, thu), 0);
  assert.equal(await cancel(f, third.token), 200);
  assert.deepEqual(await openDates(f), [wed]);
  await take(f, wed);
});

test('an unconfirmed booking holds its day and can still be retried', async t => {
  const f = await fixture(t, {loadMode: oneADay});
  const day = await ready(f, '/api/availability', {...rome, date: mon});
  const body = {...rome, ...day.candidates[0], ...guest, date: mon, idempotencyKey: 'synthetic-daily-pending'};
  f.state.loseCreate = true;
  assert.equal((await json(f, '/api/book', body)).status, 503);
  assert.equal(await openTimes(f, mon), 0);
  // The event never reached the calendar, so the retry checks the slot again.
  f.state.events.clear();
  const retry = await json(f, '/api/book', body);
  assert.equal(retry.status, 201, JSON.stringify(retry));
  assert.equal(f.state.creationCount, 2);
  assert.equal(await openTimes(f, mon), 0);
});

test('rescheduling discounts only the booking being moved', async t => {
  const f = await fixture(t, {loadMode: oneADay});
  const first = await take(f, mon);
  await take(f, tue);
  // One weekly place is taken by others, so the move can land on a free day.
  const other = await moves(f, first.token, wed);
  assert.ok(other.candidates?.length, JSON.stringify(other));
  assert.deepEqual((await moves(f, first.token, tue)).candidates, [], 'Another booking fills that day');
  for (const extra of [{skipCaps: true}, {exclude: tue}, {idempotencyKey: 'synthetic-daily-2'}, {excludeBooking: 'synthetic-daily-2'}])
    assert.deepEqual((await moves(f, first.token, tue, extra)).candidates, [], JSON.stringify(extra));
  const link = await createLink(f, {durationMinutes: 30, skipCaps: true});
  const taken = (await ready(f, '/api/availability', {...rome, date: tue, invite: link.token})).candidates.at(-1);
  assert.equal((await move(f, first.token, tue, taken)).code, 'slot_unavailable');
  const moved = await move(f, first.token, wed, other.candidates[0]);
  assert.equal(moved.http, 200, JSON.stringify(moved));
  assert.equal(await openTimes(f, wed), 0);
  // A full week still lets a booking move within its own day.
  await take(f, mon);
  const same = await moves(f, first.token, wed);
  assert.ok(same.candidates.length, JSON.stringify(same));
  assert.deepEqual((await moves(f, first.token, thu)).candidates, [], 'The week has no fourth place');
  const again = await move(f, first.token, wed, same.candidates.at(-1));
  assert.equal(again.http, 200, JSON.stringify(again));
});

test('rescheduling a link booking keeps its stored permission', async t => {
  const f = await fixture(t, {loadMode: oneADay});
  await take(f, mon);
  const link = await createLink(f, {durationMinutes: 30, skipCaps: true});
  const invited = await take(f, tue, {invite: link.token});
  const slots = await moves(f, invited.token, mon);
  assert.ok(slots.candidates.length);
  assert.equal((await move(f, invited.token, mon, slots.candidates.at(-1))).http, 200);
});

// A calendar that reports the events this service created, as Google does, with
// uneven outside load so that the days of a week rank differently.
async function live(t, {quiet = false} = {}) {
  const f = await fixture(t, {loadMode: oneADay, holidayFlag: ''});
  f.state.reflect = true;
  f.state.busyList = (quiet ? [] : [[tue, 1], [wed, 1.5], [thu, 2]]).map(([day, hours]) => ({start: day + 'T12:00:00.000Z', end: new Date(Date.parse(day + 'T12:00:00.000Z') + hours * 3_600_000).toISOString()}));
  // The preview read at startup predates that load.
  await f.restart();
  return f;
}
const retry = async (f, token) => {
  const view = await json(f, '/api/booking/view', {token});
  const reply = await f.api('/api/booking/change', {token, action: 'retry', revision: view.revision});
  return {http: reply.status, ...(await reply.json())};
};
/** A move saved by this service that Google refused before applying it. */
async function unfinished(f, token, date) {
  const slot = (await moves(f, token, date)).candidates[0];
  assert.ok(slot, date + ' is offered to the move');
  f.state.failMove = true;
  assert.equal((await move(f, token, date, slot)).code, 'change_unconfirmed');
  return slot;
}
const linkFor = async f => (await createLink(f, {durationMinutes: 30, skipCaps: true})).token;

test('an unfinished move keeps its days after others fill the week and a restart', async t => {
  const f = await live(t);
  const first = await take(f, mon);
  await take(f, fri);
  const slot = await unfinished(f, first.token, tue);
  await f.restart();
  const open = await openDates(f);
  assert.ok(!open.includes(mon) && !open.includes(tue), 'Both days are held: ' + open);
  for (const date of open) await take(f, date);
  assert.equal(await openTimes(f, mon) + await openTimes(f, tue), 0, 'Both days stay closed to new guests');
  const done = await retry(f, first.token);
  assert.equal(done.http, 200, JSON.stringify(done));
  assert.equal(Date.parse(done.start), Date.parse(slot.start));
  assert.equal(await openTimes(f, tue), 0);
});

test('an unfinished move to another week keeps its day past a linked booking there', async t => {
  const f = await live(t);
  const first = await take(f, mon);
  const slot = await unfinished(f, first.token, nextWeek(wed));
  await take(f, nextWeek(thu), {invite: await linkFor(f)});
  for (const date of [nextWeek(mon), nextWeek(tue)]) await take(f, date, {invite: await linkFor(f)});
  await f.restart();
  assert.equal(await openTimes(f, mon) + await openTimes(f, nextWeek(wed)), 0);
  const done = await retry(f, first.token);
  assert.equal(done.http, 200, JSON.stringify(done));
  assert.equal(Date.parse(done.start), Date.parse(slot.start));
});

test('a pending booking retries after linked bookings fill its week and shift its day', async t => {
  const f = await live(t);
  const offered = (await ready(f, '/api/availability', {...rome, date: tue})).candidates[0];
  const body = {...rome, ...offered, ...guest, date: tue, idempotencyKey: 'synthetic-held-pending'};
  f.state.loseCreate = true;
  assert.equal((await json(f, '/api/book', body)).status, 503);
  f.state.events.clear();
  for (const date of [mon, wed, thu]) await take(f, date, {invite: await linkFor(f)});
  // An outside meeting before the held time moves the grid of offered times.
  f.state.busyList.push({start: tue + 'T08:00:00.000Z', end: tue + 'T08:05:00.000Z'});
  assert.equal(await openTimes(f, tue), 0);
  const done = await json(f, '/api/book', body);
  assert.equal(done.status, 201, JSON.stringify(done));
});

test('a held time still obeys conflicts, hours, closures and notice', async t => {
  const f = await live(t);
  const first = await take(f, mon);
  const slot = await unfinished(f, first.token, tue);
  const settings = f.store.getSetting('settings');
  const events = f.state.updateCount, outside = [...f.state.busyList];
  const refused = async why => {
    const reply = await retry(f, first.token);
    assert.equal(reply.code, 'slot_unavailable', why + ' ' + JSON.stringify(reply));
  };
  f.state.busyList.push({start: slot.start, end: slot.end});
  await refused('outside conflict');
  f.state.busyList = [...outside, {start: slot.end, end: new Date(Date.parse(slot.end) + 60_000).toISOString()}];
  await refused('buffer');
  f.state.busyList = outside;
  for (const [why, change] of [['hours', {hours: {start: 16, end: 18}}], ['notice', {minimumBookingNoticeMinutes: 60 * 24 * 60}], ['closed date', {closedDates: [tue]}]]) {
    f.store.putSetting('settings', {...settings, ...change});
    await refused(why);
  }
  f.store.putSetting('settings', settings);
  assert.equal(f.state.updateCount, events, 'Nothing reached the calendar');
  assert.equal((await retry(f, first.token)).http, 200);
});

test('a confirmed booking moves within its own day when the calendar reports it', async t => {
  for (const others of [[], [tue, wed]]) {
    const f = await live(t, {quiet: true});
    const first = await take(f, mon);
    for (const date of others) await take(f, date);
    const same = await moves(f, first.token, mon);
    assert.ok(same.candidates.length, 'Own day offered with ' + others.length + ' others: ' + JSON.stringify(same));
    assert.equal(await openTimes(f, mon), 0, 'Only the booking itself gets its place');
    for (const extra of [{own: mon}, {heldDays: [mon]}, {idempotencyKey: first.body.idempotencyKey}])
      assert.equal(await openTimes(f, mon, extra), 0, JSON.stringify(extra));
    const slot = same.candidates[0];
    assert.notEqual(Date.parse(slot.start), Date.parse(first.start));
    const moved = await move(f, first.token, mon, slot);
    assert.equal(moved.http, 200, JSON.stringify(moved));
    assert.equal(await openTimes(f, mon), 0);
    // The same day again, this time interrupted before Google applies it.
    const next = await unfinished(f, first.token, mon);
    await f.restart();
    const done = await retry(f, first.token);
    assert.equal(done.http, 200, JSON.stringify(done));
    assert.equal(Date.parse(done.start), Date.parse(next.start));
  }
});

test('a fresh move to a full day or week is still refused', async t => {
  const f = await live(t);
  const first = await take(f, mon);
  const second = await take(f, fri);
  await take(f, tue);
  assert.deepEqual((await moves(f, first.token, fri)).candidates, [], 'Another booking fills that day');
  const linked = await take(f, thu, {invite: await linkFor(f)});
  assert.deepEqual((await moves(f, second.token, wed)).candidates, [], 'The week is full');
  assert.equal((await move(f, second.token, wed, {start: wed + 'T08:00:00.000Z', end: wed + 'T08:30:00.000Z'})).code, 'slot_unavailable');
  assert.equal(await cancel(f, linked.token), 200);
});

test('length, type and default title come from the link, not the request', async t => {
  const f = await fixture(t, {bookingTypes: types, bookingAccounts: true});
  const made = await createLink(f, {bookingType: 'team1'});
  const asked = {...rome, date: '2030-10-08', invite: made.token, bookingType: 'personal'};
  const day = await json(f, '/api/availability', asked);
  assert.equal(day.durationMinutes, 45);
  assert.ok(day.candidates.length && day.candidates.every(c => minutes(c) === 45));
  const month = await json(f, '/api/available-dates', {...rome, month: new Date().toISOString().slice(0, 7), invite: made.token});
  assert.equal(month.durationMinutes, 45);
  const slot = day.candidates[0];
  const short = {start: slot.start, end: new Date(Date.parse(slot.start) + 30 * 60_000).toISOString()};
  assert.equal((await json(f, '/api/book', {...asked, ...short, ...guest, idempotencyKey: 'synthetic-wrong-length'})).code, 'invalid_request');
  const result = await json(f, '/api/book', {...asked, ...slot, ...guest, meetingTitle: '  ', idempotencyKey: 'synthetic-invited-type'});
  assert.equal(result.status, 201, JSON.stringify(result));
  assert.equal(result.booking.bookingTypeLabel, 'Team1');
  assert.equal(result.booking.meetingTitle, 'The grant budget');
  assert.ok(!JSON.stringify(result).includes(made.id));
  assert.deepEqual([...f.state.eventDestinations.values()].map(d => d.calendar), ['team-work@group.example.test']);
});

test('a link whose booking type was removed fails closed and can still be revoked', async t => {
  for (const remaining of [[types[0]], null]) {
    const f = await fixture(t, {bookingTypes: types, bookingAccounts: true});
    const link = await createLink(f, {bookingType: 'team1'});
    const body = {...(await offer(f, link))(0), idempotencyKey: 'synthetic-removed-type'};
    f.store.putSetting('bookingTypes', remaining);
    for (const [path, extra] of [['/api/invite/view', {}], ['/api/availability', {}], ['/api/available-dates', {month: '2030-10'}], ['/api/book', body]]) {
      const reply = await json(f, path, {...rome, date: '2030-10-08', invite: link.token, ...extra});
      assert.deepEqual([reply.status, reply.code], [400, 'invite_unavailable'], path);
    }
    assert.equal(f.state.creationCount, 0);
    assert.deepEqual(rows(f), []);
    assert.equal((await listed(f))[0].state, 'unavailable');
    assert.equal((await call(f, 'DELETE', {id: link.id})).status, 200);
    assert.equal((await listed(f))[0].state, 'revoked');
  }
});

for (const [name, remaining] of [['one type', [types[0]]], ['every type', null], ['a changed destination', [types[0], {...types[1], accountId: 'owner@example.test', calendarId: 'personal-work@group.example.test'}]]]) {
  for (const invited of [true, false]) test(`${invited ? 'an invited' : 'a public'} retry keeps its stored destination after removing ${name}`, async t => {
    const f = await fixture(t, {bookingTypes: types, bookingAccounts: true});
    // One link per booking, so the confirmed and the pending attempt each get their own.
    const request = async (date, idempotencyKey) => {
      const invite = invited ? (await createLink(f, {bookingType: 'team1'})).token : undefined;
      const day = await json(f, '/api/availability', {...rome, date, invite, durationMinutes: 45});
      return {...rome, ...day.candidates[0], ...guest, date, idempotencyKey, durationMinutes: 45, ...(invited ? {invite} : {bookingType: 'team1'})};
    };
    const confirmed = await request('2030-10-08', 'synthetic-kept-confirmed');
    assert.equal((await json(f, '/api/book', confirmed)).status, 201);
    const pending = await request('2030-10-09', 'synthetic-kept-pending');
    f.state.loseCreate = true;
    assert.equal((await json(f, '/api/book', pending)).status, 503);
    const events = f.state.creationCount;
    f.store.putSetting('bookingTypes', remaining);
    for (const body of [confirmed, pending]) {
      // Invited requests never choose a type; a public one must not change it.
      if (!invited) assert.match((await json(f, '/api/book', {...body, bookingType: 'personal'})).code, /^(request_reused|unknown_type)$/);
      assert.equal((await json(f, '/api/book', {...body, guestEmail: 'other@example.test'})).code, 'request_reused');
      const replay = await json(f, '/api/book', body);
      assert.equal(replay.status, 200, JSON.stringify(replay));
    }
    assert.equal(f.state.creationCount, events);
    assert.deepEqual(f.store.db.prepare('SELECT status, booking_type, google_account_id, calendar_id FROM bookings').all().map(r => Object.values(r)),
      Array(2).fill(['confirmed', 'team1', 'team@team.example.test', 'team-work@group.example.test']));
  });
}

async function offer(f, link, date = '2030-10-08') {
  const day = await json(f, '/api/availability', {...rome, date, invite: link.token});
  assert.equal(day.status, 200, JSON.stringify(day));
  return slot => ({...rome, ...day.candidates.at(slot), ...guest, date, invite: link.token});
}
const rows = f => f.store.db.prepare('SELECT status, invite_id FROM bookings ORDER BY created_at').all().map(r => [r.status, r.invite_id]);
const tokenOf = booking => new URLSearchParams(new URL(booking.managementUrl).hash.slice(1)).get('token');

test('two guests on one link: exactly one booking, one event and no leftover', async t => {
  const f = await fixture(t);
  const link = await createLink(f);
  const request = await offer(f, link);
  const replies = await Promise.all([[0, 'synthetic-race-one'], [-1, 'synthetic-race-two']].map(([slot, idempotencyKey]) => json(f, '/api/book', {...request(slot), idempotencyKey})));
  assert.deepEqual(replies.map(r => r.status).sort(), [201, 400]);
  assert.equal(replies.find(r => r.status === 400).code, 'invite_used');
  assert.deepEqual(rows(f), [['confirmed', link.id]]);
  assert.equal(f.state.creationCount, 1);
  assert.equal((await json(f, '/api/invite/view', {invite: link.token})).code, 'invite_used');
  assert.equal((await json(f, '/api/availability', {...rome, date: '2030-10-09', invite: link.token})).code, 'invite_used');
  assert.equal((await listed(f))[0].state, 'used');
  assert.ok(!JSON.stringify(replies).includes(link.id), 'The link id is never returned');
});

test('replaying a booking works after the link expires or is revoked, and only as the same request', async t => {
  const f = await fixture(t);
  const link = await createLink(f), other = await createLink(f);
  const body = {...(await offer(f, link))(0), idempotencyKey: 'synthetic-replay-confirmed'};
  const booked = await json(f, '/api/book', body);
  assert.equal(booked.status, 201, JSON.stringify(booked));
  for (const change of ['used by itself', 'expired', 'revoked']) {
    if (change === 'expired') f.store.db.prepare('UPDATE invites SET expires_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), link.id);
    if (change === 'revoked') await call(f, 'DELETE', {id: link.id});
    const replay = await json(f, '/api/book', body);
    assert.deepEqual([replay.status, replay.booking?.meetingTitle], [200, 'The grant budget'], change);
  }
  for (const invite of [other.token, undefined]) {
    const mismatch = await json(f, '/api/book', {...body, invite, meetingTitle: 'The grant budget', durationMinutes: 45});
    assert.equal(mismatch.code, 'request_reused', String(Boolean(invite)));
  }
  assert.equal(f.state.creationCount, 1);
  assert.equal((await json(f, '/api/invite/view', {invite: other.token})).status, 200, 'A refused replay claims nothing');
});

test('a pending booking replays after the link is revoked without a second event', async t => {
  const f = await fixture(t);
  const link = await createLink(f);
  const body = {...(await offer(f, link))(0), idempotencyKey: 'synthetic-replay-pending'};
  f.state.loseCreate = true;
  assert.equal((await json(f, '/api/book', body)).status, 503);
  const newKey = {...body, idempotencyKey: 'synthetic-second-attempt'};
  const refusals = [['/api/invite/view', {invite: link.token}], ['/api/availability', {...rome, date: '2030-10-09', invite: link.token}], ['/api/available-dates', {...rome, month: '2030-10', invite: link.token}], ['/api/book', newKey]];
  const refused = async (code, when) => {
    for (const [path, request] of refusals) assert.equal((await json(f, path, request)).code, code, `${path} ${when}`);
  };
  await refused('invite_pending', 'while active');
  const owner = async () => { const [row] = await listed(f); return [row.state, row.bookingPending]; };
  assert.deepEqual(await owner(), ['pending', true]);
  f.store.db.prepare('UPDATE invites SET expires_at=?').run(new Date(Date.now() - 1000).toISOString());
  assert.deepEqual(await owner(), ['pending', true], 'Expiry does not hide an unconfirmed booking');
  await refused('invite_pending', 'after expiry');
  await call(f, 'DELETE', {id: link.id});
  assert.deepEqual(await owner(), ['revoked', true]);
  await refused('invite_pending', 'after revocation: an unconfirmed booking never invites a second one');
  assert.deepEqual(rows(f), [['pending', link.id]], 'No new reservation');
  const replay = await json(f, '/api/book', body);
  assert.equal(replay.status, 200, JSON.stringify(replay));
  assert.equal(f.state.creationCount, 1);
  assert.deepEqual(rows(f), [['confirmed', link.id]]);
  assert.deepEqual((await listed(f)).map(i => [i.state, i.bookingPending]), [['revoked', false]]);
  await refused('invite_revoked', 'once settled');
  assert.equal(f.state.creationCount, 1);
});

test('a cancelled booking frees the link until it expires', async t => {
  const f = await fixture(t);
  const link = await createLink(f);
  const request = await offer(f, link);
  const first = await json(f, '/api/book', {...request(0), idempotencyKey: 'synthetic-cancel-first'});
  const cancelled = await f.api('/api/booking/change', {token: tokenOf(first.booking), action: 'cancel', revision: 0});
  assert.equal(cancelled.status, 200, await cancelled.clone().text());
  assert.equal((await json(f, '/api/invite/view', {invite: link.token})).status, 200);
  assert.equal((await json(f, '/api/book', {...(await offer(f, link))(-1), idempotencyKey: 'synthetic-cancel-second'})).status, 201);
  assert.deepEqual(rows(f), [['cancelled', link.id], ['confirmed', link.id]]);
});

test('a failed booking frees the link and cannot steal it back', async t => {
  const f = await fixture(t);
  const link = await createLink(f);
  const request = await offer(f, link);
  const first = {...request(0), idempotencyKey: 'synthetic-failed-first'};
  f.state.rejectCreate = true;
  assert.equal((await json(f, '/api/book', first)).code, 'creation_unconfirmed');
  assert.deepEqual(rows(f), [['failed', link.id]]);
  assert.equal((await json(f, '/api/invite/view', {invite: link.token})).status, 200);
  f.state.rejectCreate = true;
  assert.equal((await json(f, '/api/book', first)).code, 'creation_unconfirmed', 'The same attempt can be retried');
  assert.equal((await json(f, '/api/book', {...request(-1), idempotencyKey: 'synthetic-failed-second'})).status, 201);
  const stolen = await json(f, '/api/book', first);
  assert.deepEqual([stolen.status, stolen.code], [400, 'invite_used']);
  assert.deepEqual(rows(f), [['failed', link.id], ['confirmed', link.id]]);
  assert.equal(f.state.creationCount, 1);
});

const oneAWeek = {mode: 'ultraHeavy', tiers: {ultraHeavy: {maxPerDay: 1, maxPerWeek: 1}}};
const bearer = {JEV_JAACK_OS_READ_TOKEN: 'synthetic-read-'.padEnd(40, 'r'), JEV_JAACK_OS_WRITE_TOKEN: 'synthetic-write-'.padEnd(40, 'w')};
const next = {date: '2030-10-09', viewerTimeZone: 'Europe/Rome'};

for (const skipCaps of [true, false]) test(`rescheduling an invited booking ${skipCaps ? 'keeps' : 'never gains'} the past-limits permission`, async t => {
  const f = await fixture(t, {loadMode: oneAWeek, env: bearer});
  const link = await createLink(f, {skipCaps});
  // Tuesday is the lightest day, so both kinds of link can book it.
  const booked = await json(f, '/api/book', {...(await offer(f, link))(0), idempotencyKey: 'synthetic-reschedule'});
  assert.equal(booked.status, 201, JSON.stringify(booked));
  const token = tokenOf(booked.booking);
  f.store.db.prepare('UPDATE invites SET expires_at=?, revoked_at=?').run(new Date(Date.now() - 1000).toISOString(), new Date().toISOString());
  const slots = await json(f, '/api/booking/slots', {token, ...next, skipCaps: true, invite: link.token});
  if (!skipCaps) return assert.deepEqual(slots.candidates, []);
  assert.ok(slots.candidates.length > 1);
  const moved = await f.api('/api/booking/change', {token, action: 'reschedule', revision: 0, ...next, ...slots.candidates[0]});
  assert.equal(moved.status, 200, await moved.clone().text());

  const integration = '/api/integrations/jaack-os/bookings';
  const read = () => f.api(integration, undefined, {Authorization: 'Bearer ' + bearer.JEV_JAACK_OS_READ_TOKEN}).then(r => r.text());
  const [record] = JSON.parse(await read()).bookings;
  assert.deepEqual(Object.keys(record).sort(), ['createdAt', 'end', 'id', 'pendingAction', 'revision', 'source', 'start', 'status']);
  const owner = await f.api(`${integration}/${record.id}/change`, {action: 'reschedule', revision: 1, ...next, ...slots.candidates.at(-1)}, {Authorization: 'Bearer ' + bearer.JEV_JAACK_OS_WRITE_TOKEN, 'Idempotency-Key': '7f3c2a10-6b4d-4c8e-9a21-5d0f3e8b1c42'});
  assert.equal(owner.status, 200, await owner.clone().text());
  const after = await owner.text() + await read();
  assert.ok(!after.includes(link.id) && !/invite/i.test(after), after);
});

const view = {guestName: '<img src=x>Maya', topic: 'The {name} budget', durationMinutes: 45, bookingTypeLabel: null, expiresAt: '2031-01-07T12:00:00Z'};
const offered = {start: '2030-10-08T07:00:00.000Z', end: '2030-10-08T07:45:00.000Z'};
/** The shipped index page and scripts, run against scripted replies. */
async function personalPage({hash = '#i=synthetic', lang = 'en', replies = {}} = {}) {
  const document = testDocument(read('public/index.html'));
  document.documentElement = document.querySelector('html');
  document.documentElement.lang = lang;
  const calls = [], listeners = {};
  let reloads = 0;
  const location = {pathname: '/', search: '', hash, reload: () => { reloads += 1; }};
  const day = {date: '2030-10-08', viewerTimeZone: 'Europe/Rome', hostTimezone: 'Europe/Rome', candidates: [offered], snapshotAgeMs: 0, previewMaxAgeMs: 120_000};
  const answers = {'/api/config': {body: {bookingTypes: [{id: 'personal', label: 'Personal'}, {id: 'team1', label: 'Team1'}]}},
    '/api/invite/view': {body: view}, '/api/available-dates': {body: {dates: ['2030-10-08'], firstDateAvailability: day, recommendedDate: null}},
    '/api/availability': {body: day}, '/api/book': {body: {booking: {meetingTitle: view.topic, start: offered.start}}}, ...replies};
  const context = vm.createContext({document, location, navigator: {languages: [lang]}, crypto: {randomUUID: () => 'synthetic-attempt-key'},
    addEventListener: (event, fn) => { listeners[event] = fn; }, performance: {now: () => 0}, setTimeout: () => 1, clearTimeout() {},
    Intl, Date, URL, URLSearchParams, Map, Set, console,
    fetch: async (path, options) => {
      calls.push({path, body: options?.body && JSON.parse(options.body)});
      const reply = answers[path];
      if (reply.gate) await reply.gate;
      if (reply.offline) { reply.offline -= 1; throw new (vm.runInContext('TypeError', context))('Failed to fetch'); }
      return {ok: !reply.status || reply.status < 400, json: async () => reply.body};
    },
  });
  vm.runInContext(read('public/assets/book-lang.js'), context);
  document.documentElement.lang = lang;
  vm.runInContext(read('public/assets/public.js'), context);
  await settle();
  const get = id => document.getElementById(id);
  const fire = async (element, event = 'click') => { for (const fn of element.listeners[event] || []) await fn({target: element, preventDefault() {}}); await settle(); };
  const hidden = id => get(id).classList.contains('hidden');
  const pending = () => document.documentElement.classList.contains('invite-pending');
  return {document, get, fire, calls, hidden, pending, location, listeners, reloads: () => reloads, paths: () => calls.map(c => c.path)};
}

test('index ships the personal page assets with their digests', () => {
  const html = read('public/index.html');
  for (const asset of ['public.js', 'book-lang.js', 'book-orari.css']) assert.ok(html.includes(`/assets/${asset}?v=${digest('public/assets/' + asset)}`), asset);
});

for (const [lang, heading] of [['en', '<img src=x>Maya, pick a time with Jaack'], ['it', '<img src=x>Maya, scegli quando incontrare Jaack']]) {
  test(`a personal link shows the guest their own page in ${lang}`, async () => {
    const page = await personalPage({lang});
    assert.deepEqual(page.paths().filter(p => p !== '/api/config').slice(0, 2), ['/api/invite/view', '/api/available-dates'], 'The link is read before any availability');
    assert.ok(!page.pending() && page.hidden('invite-state'));
    assert.equal(page.get('book-title').textContent, heading);
    assert.equal(page.get('book-title').querySelectorAll('img').length, 0);
    assert.equal(page.get('book-lede').textContent, 'The {name} budget · 45 min · Google Meet');
    assert.equal(page.get('duration-label').textContent, '45 min');
    assert.equal(page.get('guest-name').value, view.guestName);
    assert.ok(page.hidden('length-choice') && page.hidden('meeting-title-field'));
    assert.equal(page.get('booking-type-options').children.length, 0);
    for (const sent of page.calls.filter(c => c.path.startsWith('/api/avail'))) assert.deepEqual([sent.body.invite, sent.body.durationMinutes], ['synthetic', 45]);
    page.get('slots').querySelector('.time-button').click();
    page.get('slots').querySelector('.next-button').click();
    page.get('guest-name').value = 'Maya Edited'; page.get('guest-email').value = 'maya@example.test';
    page.get('meeting-brief').value = 'Fund it or wait';
    await page.fire(page.get('booking-form'), 'submit');
    const sent = page.calls.find(c => c.path === '/api/book').body;
    assert.deepEqual([sent.invite, sent.guestName, sent.meetingTitle, sent.durationMinutes, 'bookingType' in sent, sent.brief], ['synthetic', 'Maya Edited', '', 45, false, 'Fund it or wait']);
  });
}

test('the public calendar never shows while a personal link is loading', async () => {
  let release;
  const page = await personalPage({replies: {'/api/invite/view': {body: view, gate: new Promise(r => { release = r; })}}});
  assert.ok(page.pending() && !page.hidden('invite-state'));
  assert.equal(page.get('invite-message').textContent, 'Opening your link…');
  assert.deepEqual(page.paths().filter(p => p !== '/api/config'), ['/api/invite/view']);
  assert.match(read('public/assets/book-orari.css'), /\.invite-pending \.jk-chs \{ display: none; \}/);
  release(); await settle();
  assert.ok(!page.pending());
});

test('a normal visit is unchanged and any change of link reloads the page', async () => {
  for (const hash of ['', '#scheduler']) {
    const page = await personalPage({hash});
    assert.ok(!page.pending() && page.hidden('invite-state'));
    assert.ok(!page.paths().includes('/api/invite/view'));
    assert.equal(page.get('book-title').querySelectorAll('.lang-en').length, 1);
    assert.ok(!page.hidden('length-choice'));
    assert.equal(page.get('booking-type-options').querySelectorAll('input').length, 2);
    for (const sent of page.calls.filter(c => c.path.startsWith('/api/avail'))) assert.ok(!('invite' in sent.body));
    page.listeners.hashchange(); assert.equal(page.reloads(), 0);
    page.location.hash = '#i=later'; page.listeners.hashchange(); assert.equal(page.reloads(), 1);
  }
  const asked = await personalPage({hash: ''});
  asked.get('slots').querySelector('.time-button').click();
  asked.get('slots').querySelector('.next-button').click();
  asked.get('meeting-brief').value = 'Fund it or wait';
  await asked.fire(asked.get('booking-form'), 'submit');
  assert.equal(asked.calls.find(c => c.path === '/api/book').body.brief, 'Fund it or wait');
  const page = await personalPage();
  for (const hash of ['', '#i=another', '#i=']) { page.location.hash = hash; page.listeners.hashchange(); }
  assert.equal(page.reloads(), 3);
  let prevented = false;
  for (const fn of page.document.querySelector('.skip-link').listeners.click) fn({preventDefault: () => { prevented = true; }});
  assert.ok(prevented, 'Skipping to the booking keeps the link in the address');
});

const refused = code => ({status: 400, body: {error: 'Raw server English', code}});
for (const [code, en, it] of [
  ['invite_invalid', /not valid/, /non è valido/], ['invite_expired', /expired/, /scaduto/],
  ['invite_revoked', /no longer active/, /non è più attivo/], ['invite_used', /already been used/, /già stato usato/],
  ['invite_unavailable', /no longer available\. Ask Jaack for a new one/, /non è più disponibile\. Chiedine uno nuovo a Jaack/],
  ['invite_pending', /not yet confirmed\. Contact Jaack/, /non è ancora confermata\. Contatta Jaack/],
]) test(`a link refused as ${code} is explained and never becomes the public page`, async () => {
  for (const [lang, text] of [['en', en], ['it', it]]) {
    const page = await personalPage({lang, replies: {'/api/invite/view': refused(code)}});
    assert.match(page.get('invite-message').textContent, text);
    assert.doesNotMatch(page.get('invite-message').textContent, /Raw/);
    assert.ok(page.pending() && !page.hidden('invite-state') && page.hidden('invite-retry'));
    assert.equal(page.hidden('invite-public'), code === 'invite_pending', 'An unconfirmed booking never invites a second one');
    if (code === 'invite_pending') assert.doesNotMatch(page.get('invite-message').textContent, /invit/i);
    assert.equal(page.get('invite-public').getAttribute('href'), '/');
    assert.deepEqual(page.paths().filter(p => p !== '/api/config'), ['/api/invite/view'], 'No availability is ever asked');
  }
});

test('an empty personal link is still a personal link', async () => {
  const page = await personalPage({hash: '#i=', replies: {'/api/invite/view': refused('invite_invalid')}});
  assert.equal(page.calls.find(c => c.path === '/api/invite/view').body.invite, '');
  assert.ok(page.pending() && !page.paths().includes('/api/available-dates'));
});

test('a link that stops working while the page is open replaces the calendar', async () => {
  for (const [path, code] of [['/api/available-dates', 'invite_expired'], ['/api/availability', 'invite_revoked'], ['/api/book', 'invite_used'], ['/api/book', 'invite_pending']]) {
    // Without prepared slots the day view is asked for separately.
    const replies = path === '/api/availability' ? {'/api/available-dates': {body: {dates: ['2030-10-08']}}} : {};
    const page = await personalPage({replies: {...replies, [path]: refused(code)}});
    if (path === '/api/book') {
      page.get('slots').querySelector('.time-button').click();
      page.get('slots').querySelector('.next-button').click();
      await page.fire(page.get('booking-form'), 'submit');
    }
    assert.ok(page.pending() && page.hidden('invite-public') === (code === 'invite_pending'), path);
  }
});

test('a failure to reach the service offers a retry and does not blame the link', async () => {
  const offline = await personalPage({replies: {'/api/invite/view': {body: view, offline: 1}}});
  assert.match(offline.get('invite-message').textContent, /Could not open your link\. Check your connection/);
  assert.ok(offline.pending() && !offline.hidden('invite-retry') && offline.hidden('invite-public'));
  await offline.fire(offline.get('invite-retry'));
  assert.ok(!offline.pending() && offline.hidden('invite-state'));
  assert.ok(offline.paths().includes('/api/available-dates'));
  for (const code of ['rate_limited', 'service_unavailable']) {
    const page = await personalPage({replies: {'/api/invite/view': refused(code)}});
    assert.ok(!page.hidden('invite-retry') && page.hidden('invite-public'), code);
  }
});
