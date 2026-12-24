// Personal links: owner API, guest rules, single use and the shipped pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createServer, request} from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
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
  for (const path of ['/api/invites', '/api/invites/', '/api/invites?id=x']) for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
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
  const page = await dashboard({invites: [row('one', 'active'), row('two', 'used'), row('three', 'expired'), row('four', 'revoked')], clipboard: {writeText: async v => copied.push(v)}});
  assert.ok(page.get('invite-calendar').classList.contains('hidden'));
  const list = page.get('invite-list');
  assert.equal(list.children.length, 4);
  assert.match(list.children[0].textContent, /<b>one<\/b> · Topic.*Active.*30 min.*until 7 January/);
  assert.equal(list.querySelectorAll('b').length, 0, 'Names are text, never markup');
  assert.deepEqual(list.children.map(li => li.querySelectorAll('button').length), [2, 0, 0, 0]);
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
