import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {testDocument} from './booking-types-dom.mjs';
import {fixture} from './provider-fixture.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const digest = path => createHash('sha256').update(readFileSync(new URL('../' + path, import.meta.url))).digest('hex').slice(0, 16);
const rome = {viewerTimeZone: 'Europe/Rome', durationMinutes: 30};
const guest = {guestName: 'Maya', guestEmail: 'maya@example.test'};
const answer = 'Whether to fund the second pilot';
const json = async (f, path, body, headers) => { const r = await f.api(path, body, headers); return {status: r.status, ...(await r.json())}; };
const stored = f => f.store.db.prepare('SELECT brief FROM bookings ORDER BY created_at, rowid').all().map(r => r.brief);
const tokenOf = booking => new URLSearchParams(new URL(booking.managementUrl).hash.slice(1)).get('token');

async function createLink(f, extra = {}) {
  const r = await fetch(f.origin + '/api/invites', {method: 'POST', headers: {'Content-Type': 'application/json', ...f.owner}, body: JSON.stringify({guestName: 'Maya', topic: 'The grant budget', durationMinutes: 30, skipCaps: false, ...extra})});
  assert.equal(r.status, 200, await r.clone().text());
  return new URLSearchParams(new URL((await r.json()).invite.link).hash.slice(1)).get('i');
}
/** A booking request for a free time on `date`, through a link when given one. */
async function offer(f, {invite, date = '2030-10-08', index = 0, key = 'synthetic-decision-request'} = {}) {
  const day = await json(f, '/api/availability', {...rome, date, invite});
  assert.equal(day.status, 200, JSON.stringify(day));
  return {...rome, ...day.candidates.at(index), ...guest, date, invite, idempotencyKey: key};
}

test('the booking form asks what to decide in both languages', () => {
  const document = testDocument(read('public/index.html'));
  const input = document.getElementById('meeting-brief');
  assert.equal(input.getAttribute('maxlength'), '240');
  assert.ok(input.required);
  const label = input.closest('label');
  assert.equal(label.querySelector('.lang-en').textContent, 'What should we decide?');
  assert.equal(label.querySelector('.lang-it').textContent, 'Cosa dobbiamo decidere?');
  // One form serves the public and the personal page; only the title is hidden for links.
  assert.doesNotMatch(read('public/assets/public.js'), /meeting-brief[^\n]*classList/);
});

test('a personal link requires an answer and a refused one leaves the link free', async t => {
  const f = await fixture(t);
  const invite = await createLink(f);
  const request = await offer(f, {invite});
  for (const [brief, code] of [
    [undefined, 'brief_required'], [null, 'brief_required'], ['', 'brief_required'], ['   ', 'brief_required'],
    ['é'.repeat(241), 'brief_too_long'], ['two\nlines', 'brief_single_line'], ['sep\u2028arated', 'brief_single_line'],
    [7, 'invalid_request'], [['a'], 'invalid_request'],
  ]) {
    const refused = await json(f, '/api/book', {...request, brief});
    assert.deepEqual([refused.status, refused.code], [400, code], JSON.stringify(brief));
  }
  assert.deepEqual(stored(f), []);
  assert.equal(f.state.creationCount, 0);
  const booked = await json(f, '/api/book', {...request, brief: `  ${'é'.repeat(240)}  `});
  assert.equal(booked.status, 201, JSON.stringify(booked));
  assert.deepEqual(stored(f), ['é'.repeat(240)]);
});

test('older public clients may omit the answer; a sent one is validated', async t => {
  const f = await fixture(t);
  const request = await offer(f);
  for (const [brief, code] of [['', 'brief_required'], ['x'.repeat(241), 'brief_too_long'], ['a\tb', 'brief_single_line'], [false, 'invalid_request']])
    assert.equal((await json(f, '/api/book', {...request, brief})).code, code, JSON.stringify(brief));
  assert.equal((await json(f, '/api/book', request)).status, 201);
  assert.deepEqual(stored(f), [null]);
  const replay = await json(f, '/api/book', request);
  assert.equal(replay.status, 200, JSON.stringify(replay));
  assert.equal((await json(f, '/api/book', {...request, brief: answer})).code, 'request_reused');
});

for (const personal of [true, false]) test(`the answer stays private and is part of the ${personal ? 'invited' : 'public'} request identity`, async t => {
  const f = await fixture(t);
  const invite = personal ? await createLink(f) : undefined;
  const request = {...(await offer(f, {invite})), brief: answer};
  const booked = await json(f, '/api/book', request);
  assert.equal(booked.status, 201, JSON.stringify(booked));
  const replay = await json(f, '/api/book', request);
  assert.equal(replay.status, 200, JSON.stringify(replay));
  for (const brief of [undefined, 'Something else'])
    assert.notEqual((await json(f, '/api/book', {...request, brief})).status, 200, String(brief));
  assert.equal(f.state.creationCount, 1);
  const view = await json(f, '/api/booking/view', {token: tokenOf(booked.booking)});
  const moved = await json(f, '/api/booking/change', {token: tokenOf(booked.booking), action: 'cancel', revision: 0});
  for (const reply of [booked, replay, view, moved])
    assert.ok(!JSON.stringify(reply).includes(answer) && !/brief/i.test(JSON.stringify(reply)), JSON.stringify(reply));
  const google = JSON.stringify([...f.state.events.values(), ...f.state.calls]);
  assert.ok(!google.includes(answer), 'Neither the event nor any provider call carries the answer');
});

test('an invited booking stored before the question replays without one', async t => {
  const f = await fixture(t);
  const invite = await createLink(f);
  const request = await offer(f, {invite});
  assert.equal((await json(f, '/api/book', {...request, brief: answer})).status, 201);
  f.store.db.prepare('UPDATE bookings SET brief=NULL').run();
  const replay = await json(f, '/api/book', request);
  assert.equal(replay.status, 200, JSON.stringify(replay));
});

test('an unconfirmed invited booking stored before the question replays after its type is removed', async t => {
  const bookingTypes = [
    {id: 'personal', label: 'Personal', accountId: 'owner@example.test', calendarId: 'primary', default: true},
    {id: 'team1', label: 'Team1', accountId: 'team@team.example.test', calendarId: 'team-work@group.example.test'},
  ];
  const f = await fixture(t, {bookingTypes, bookingAccounts: true});
  const invite = await createLink(f, {bookingType: 'team1'});
  const request = await offer(f, {invite});
  f.state.loseCreate = true;
  assert.equal((await json(f, '/api/book', {...request, brief: answer})).status, 503);
  f.store.db.prepare('UPDATE bookings SET brief=NULL').run();
  f.store.putSetting('bookingTypes', [bookingTypes[0]]);
  // The unconfirmed booking is reported before the missing answer, so no second one is invited.
  assert.equal((await json(f, '/api/book', {...request, idempotencyKey: 'synthetic-second-attempt'})).code, 'invite_pending');
  assert.equal((await json(f, '/api/book', {...request, brief: answer})).code, 'request_reused');
  const replay = await json(f, '/api/book', request);
  assert.equal(replay.status, 200, JSON.stringify(replay));
  assert.equal(f.state.creationCount, 1);
  assert.deepEqual(stored(f), [null]);
  assert.deepEqual([...f.state.eventDestinations.values()].map(d => d.calendar), ['team-work@group.example.test']);
});

const upcoming = async (f, headers = f.owner) => fetch(f.origin + '/api/meetings', {headers, redirect: 'manual'});

test('only the signed-in owner lists upcoming meetings with their answers', async t => {
  const f = await fixture(t);
  assert.equal((await upcoming(f, {})).status, 401);
  assert.deepEqual(await (await upcoming(f)).json(), {meetings: []});
  const invite = await createLink(f);
  const later = {...(await offer(f, {date: '2030-10-09', key: 'synthetic-later'})), meetingTitle: 'Roadmap'};
  const first = {...(await offer(f, {invite, date: '2030-10-08', key: 'synthetic-first'})), brief: answer};
  assert.equal((await json(f, '/api/book', later)).status, 201);
  assert.equal((await json(f, '/api/book', first)).status, 201);
  const insert = f.store.db.prepare('INSERT INTO bookings (idempotency_key,source_id,start,end,buffer_minutes,guest_name,meeting_title,status,created_at,brief) VALUES (?,?,?,?,10,?,?,?,?,?)');
  insert.run('past', 'past', '2020-01-01T09:00:00Z', '2020-01-01T09:30:00Z', 'Past', 'Past', 'confirmed', '2020-01-01T00:00:00Z', 'Old answer');
  insert.run('gone', 'gone', '2030-11-01T09:00:00Z', '2030-11-01T09:30:00Z', 'Gone', 'Gone', 'cancelled', '2030-01-01T00:00:00Z', 'Dropped');
  insert.run('failed', 'failed', '2030-11-02T09:00:00Z', '2030-11-02T09:30:00Z', 'Failed', 'Failed', 'failed', '2030-01-01T00:00:00Z', 'Dropped');
  const response = await upcoming(f);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await response.json()).meetings, [
    {start: first.start, end: first.end, status: 'confirmed', guestName: 'Maya', topic: 'The grant budget', brief: answer},
    {start: later.start, end: later.end, status: 'confirmed', guestName: 'Maya', topic: 'Roadmap', brief: null},
  ]);
});

async function dashboard(reply) {
  const html = read('public/owner.html');
  for (const asset of ['owner.js', 'owner-app.css']) assert.ok(html.includes(`/assets/${asset}?v=${digest('public/assets/' + asset)}`), asset);
  const document = testDocument(html);
  const context = vm.createContext({document, window: {addEventListener() {}, location: {search: ''}}, location: {search: ''}, history: {replaceState() {}}, navigator: {language: 'en-US'},
    Intl, Date, URL, URLSearchParams, Map, Set, console, setTimeout: () => 1, clearTimeout() {}, setInterval() {},
    fetch: async path => path === '/api/meetings' ? reply : {ok: true, json: async () => path === '/api/settings' ? {hours: {start: 9, end: 18}} : {}},
  });
  vm.runInContext(`(async () => {${read('public/assets/owner.js')}\n})().catch(e => console.log(e))`, context);
  for (let i = 0; i < 8; i += 1) await new Promise(resolve => setImmediate(resolve));
  return id => document.getElementById(id);
}

test('dashboard lists each meeting with its time, guest, topic and answer as text', async () => {
  const meeting = {start: '2030-10-08T07:00:00.000Z', end: '2030-10-08T07:30:00.000Z', status: 'confirmed', guestName: '<b>Maya</b>', topic: '<i>Budget</i>', brief: '<img src=x> fund it?'};
  const get = await dashboard({ok: true, json: async () => ({meetings: [meeting, {...meeting, status: 'pending', topic: null, brief: null}]})});
  const [first, second] = get('meeting-list').children;
  assert.match(first.textContent, /<i>Budget<\/i>.*October.*\d{2}:00 · <b>Maya<\/b>To decide: <img src=x> fund it\?/);
  assert.match(second.textContent, /Booked meeting.*awaiting confirmation.*No answer given\./);
  assert.equal(get('meeting-list').querySelectorAll('img, b, i').length, 0);
});

test('dashboard says when nothing is coming up or the list cannot load', async () => {
  const empty = await dashboard({ok: true, json: async () => ({meetings: []})});
  assert.equal(empty('meeting-status').textContent, 'No upcoming meetings.');
  const failed = await dashboard({ok: false, json: async () => ({error: 'Owner sign-in required'})});
  assert.equal(failed('meeting-status').textContent, 'Owner sign-in required');
});

test('the JAACK OS bookings reads carry the answer only when asked', async t => {
  const read = 'synthetic-read-'.padEnd(40, 'r'), write = 'synthetic-write-'.padEnd(40, 'w');
  const f = await fixture(t, {env: {JEV_JAACK_OS_READ_TOKEN: read, JEV_JAACK_OS_WRITE_TOKEN: write}});
  const request = {...(await offer(f)), brief: answer};
  assert.equal((await json(f, '/api/book', request)).status, 201);
  const api = '/api/integrations/jaack-os/bookings';
  const get = async (path, token = read) => { const r = await f.api(path, undefined, {Authorization: 'Bearer ' + token}); return {status: r.status, text: await r.text()}; };
  const plain = (await get(api)).text;
  const [record] = JSON.parse(plain).bookings;
  // The exact bytes clients received before this field existed.
  const fields = ['id', 'source', 'start', 'end', 'status', 'revision', 'pendingAction', 'createdAt'];
  assert.deepEqual(Object.keys(record), fields);
  assert.equal(plain, JSON.stringify({bookings: [record], hasMore: false, limit: 50, offset: 0}));
  const one = (await get(`${api}/${record.id}`)).text;
  assert.equal(one, JSON.stringify({booking: record}));
  for (const query of ['include=', 'include=all', 'include=briefs', 'include=Brief', 'brief=1']) {
    assert.equal((await get(`${api}?${query}`)).text, plain, query);
    assert.equal((await get(`${api}/${record.id}?${query}`)).text, one, query);
  }
  assert.deepEqual(JSON.parse((await get(`${api}?include=brief`)).text).bookings, [{...record, brief: answer}]);
  assert.deepEqual(JSON.parse((await get(`${api}/${record.id}?include=brief`)).text).booking, {...record, brief: answer});
  for (const token of ['', write, 'x'.repeat(40)]) {
    const refused = await get(`${api}?include=brief`, token);
    assert.equal(refused.status, 401);
    assert.ok(!refused.text.includes(answer));
  }
  const changed = await f.api(`${api}/${record.id}/change?include=brief`, {action: 'cancel', revision: 0}, {Authorization: 'Bearer ' + write, 'Idempotency-Key': '7f3c2a10-6b4d-4c8e-9a21-5d0f3e8b1c42'});
  assert.equal(changed.status, 200, await changed.clone().text());
  assert.ok(!(await changed.text()).includes('brief'));
});
