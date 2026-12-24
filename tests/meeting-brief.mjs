import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {testDocument} from './booking-types-dom.mjs';
import {fixture} from './provider-fixture.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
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
