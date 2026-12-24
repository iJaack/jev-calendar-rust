// Shipped-file checks for the guest basics: dashboard closures, link previews and Italian.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {testDocument} from './booking-types-dom.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const digest = path => createHash('sha256').update(readFileSync(new URL('../' + path, import.meta.url))).digest('hex').slice(0, 16);
const settle = () => new Promise(resolve => setImmediate(resolve));

test('dashboard edits holidays and closed dates through the settings form', async () => {
  const html = read('public/owner.html');
  for (const asset of ['owner.js', 'owner-app.css']) assert.ok(html.includes(`/assets/${asset}?v=${digest('public/assets/' + asset)}`), asset);
  const document = testDocument(html);
  let settings = {hours: {start: 9, end: 18}, durationMinutes: 30, minimumTravelBufferMinutes: 10, observeHolidays: false, closedDates: ['2030-03-03', '2030-03-04']};
  const saved = [];
  const context = vm.createContext({document, window: {addEventListener() {}, location: {search: ''}}, location: {search: ''}, history: {replaceState() {}}, navigator: {language: 'en-US', languages: ['en-US']},
    Intl, Date, URL, URLSearchParams, Map, Set, console, setTimeout: () => 1, clearTimeout() {}, setInterval() {},
    fetch: async (path, options = {}) => {
      if (path === '/api/settings' && options.method === 'PUT') {
        const body = JSON.parse(options.body); saved.push(body); settings = {...settings, ...body};
        return {ok: true, json: async () => ({ok: true, settings})};
      }
      return {ok: true, json: async () => path === '/api/settings' ? settings : {}};
    },
  });
  vm.runInContext(`(async () => {${read('public/assets/owner.js')}\n})().catch(e => console.log(e))`, context);
  for (let i = 0; i < 5; i += 1) await settle();
  const observe = document.getElementById('observe-holidays'), dates = document.getElementById('closed-dates');
  assert.equal(observe.checked, false);
  assert.equal(dates.value, '2030-03-03\n2030-03-04');
  observe.checked = true; dates.value = ' 2030-05-02 \n\n2030-05-03\n';
  for (const fn of document.getElementById('settings-form').listeners.submit) await fn({preventDefault() {}});
  assert.equal(saved.at(-1).observeHolidays, true);
  assert.deepEqual([...saved.at(-1).closedDates], ['2030-05-02', '2030-05-03']);
});

test('a shared booking link has a description and a 1200x630 preview image', () => {
  const document = testDocument(read('public/index.html'));
  const meta = name => document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? document.querySelector(`meta[property="${name}"]`)?.getAttribute('content');
  const image = `https://book.jaack.me/assets/og.png?v=${digest('public/assets/og.png')}`;
  assert.ok(meta('description'));
  for (const name of ['og:description', 'twitter:description']) assert.equal(meta(name), meta('description'), name);
  for (const name of ['og:title', 'twitter:title']) assert.equal(meta(name), 'Meet with Jaack', name);
  for (const name of ['og:image', 'twitter:image']) assert.equal(meta(name), image, name);
  assert.equal(meta('og:url'), 'https://book.jaack.me/');
  assert.equal(meta('og:type'), 'website');
  assert.equal(meta('twitter:card'), 'summary_large_image');
  const png = readFileSync(new URL('../public/assets/og.png', import.meta.url));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), meta('og:image:width'), meta('og:image:height')], [1200, 630, '1200', '630']);
  assert.ok(png.length < 200_000);
});

// Every text a guest reads on the page, in one language.
function visibleText(node, lang) {
  if (node.classList.contains(lang === 'it' ? 'lang-en' : 'lang-it')) return '';
  return node._text + node.children.map(child => visibleText(child, lang)).join('');
}
const booking = {meetingTitle: '', start: '2030-10-07T13:00:00.000Z', end: '2030-10-07T13:30:00.000Z', status: 'confirmed', revision: 0, canChange: true};
const slot = {start: '2030-10-08T13:00:00.000Z', end: '2030-10-08T13:30:00.000Z'};

async function managePage(lang, {hash = '#token=synthetic', replies = {}} = {}) {
  const document = testDocument(read('public/manage.html'));
  document.documentElement = document.querySelector('html');
  document.documentElement.lang = lang;
  const calls = [];
  const context = vm.createContext({document, window: {location: {hash}}, Intl: {DateTimeFormat: function (...args) {
      return args.length ? new Intl.DateTimeFormat(...args) : {resolvedOptions: () => ({timeZone: 'Europe/Rome'})};
    }, supportedValuesOf: () => ['Europe/Rome']}, Date, URLSearchParams, Set,
    fetch: async (path, options) => {
      calls.push({path, body: options?.body && JSON.parse(options.body)});
      const reply = replies[path] ?? (path === '/api/booking/view' ? {body: booking} : path === '/api/booking/slots' ? {body: {candidates: [slot]}} : {body: {}});
      if (reply.offline) throw new TypeError('Failed to fetch');
      return {ok: !reply.status, json: async () => reply.body};
    },
  });
  vm.runInContext(`globalThis.ready = (async () => {${read('public/assets/manage.js')}\n})()`, context);
  await context.ready;
  await settle();
  const get = id => document.getElementById(id);
  const fire = async (id, event = 'click') => { for (const fn of get(id).listeners[event] || []) await fn({target: get(id)}); await settle(); };
  return {document, get, fire, calls, seen: () => visibleText(document.querySelector('body'), lang)};
}

test('manage page reads Italian, with dates and times, and keeps the token in the request body', async () => {
  const page = await managePage('it', {hash: '#token=synthetic&action=reschedule'});
  assert.equal(page.get('meeting-heading').textContent, 'Incontro con Jaack');
  assert.match(page.get('meeting-summary').textContent, /lunedì 7 ottobre.*15:00.*30 minuti · Google Meet/);
  const button = page.get('new-slots').querySelector('button');
  assert.equal(button.textContent, '15:00');
  button.click();
  assert.match(page.get('new-time-summary').textContent, /^Nuovo orario: martedì 8 ottobre.*15:00/);
  for (const english of [/meeting/i, /cancel/i, /choose/i, /new date/i, /time zone/i, /booking/i, /keep /i]) assert.doesNotMatch(page.seen(), english);
  assert.deepEqual(page.calls.filter(c => c.path.startsWith('/api/booking/')).map(c => c.body.token), ['synthetic', 'synthetic']);
});

test('manage page keeps its English wording', async () => {
  const page = await managePage('en');
  assert.equal(page.get('meeting-heading').textContent, 'Meeting with Jaack');
  assert.match(page.get('meeting-summary').textContent, /Monday, October 7.*3:00.PM.*30 minutes · Google Meet/);
  assert.match(page.seen(), /Reschedule meeting/);
  assert.doesNotMatch(page.seen(), /incontro|Annulla/);
});

test('every fixed text on the manage page has both languages', () => {
  const body = testDocument(read('public/manage.html')).querySelector('body');
  const untranslated = node => node.classList.contains('lang-en') || node.classList.contains('lang-it') ? [] :
    [node._text.trim(), ...node.children.flatMap(untranslated)].filter(text => /\p{L}/u.test(text));
  assert.deepEqual(untranslated(body), ['jaack', 'me', 'Giacomo Barbieri / Jaack ·', 'Privacy']);
  assert.equal(body.querySelectorAll('.lang-en').length, body.querySelectorAll('.lang-it').length);
});

test('manage page translates server codes and never shows unknown English to Italians', async () => {
  const failure = (code, error = 'Raw server English') => ({status: 400, body: {error, ...(code ? {code} : {})}});
  for (const [reply, it, en] of [
    [failure('link_invalid'), 'Il link non è valido. Apri il link dall\'invito in calendario.', 'This meeting link is invalid. Open the link from your calendar invitation.'],
    [failure('a_code_from_the_future'), 'Non sono riuscito ad aggiornare l\'incontro. Riprova.', 'Could not update this meeting. Please try again.'],
    [failure(), 'Non sono riuscito ad aggiornare l\'incontro. Riprova.', 'Could not update this meeting. Please try again.'],
    [{offline: true}, 'Non sono riuscito ad aggiornare l\'incontro. Riprova.', 'Could not update this meeting. Please try again.'],
  ]) for (const [lang, expected] of [['it', it], ['en', en]]) {
    const page = await managePage(lang, {replies: {'/api/booking/view': reply}});
    assert.equal(page.get('manage-status').textContent, expected);
    assert.equal(page.get('meeting-heading').textContent, lang === 'it' ? 'Incontro non disponibile' : 'Meeting unavailable');
  }
  const page = await managePage('it', {hash: '#token=synthetic&action=cancel', replies: {'/api/booking/change': failure('change_unconfirmed')}});
  await page.fire('confirm-cancel');
  assert.match(page.get('manage-status').textContent, /^Non sono riuscito a confermare la modifica/);
  const empty = await managePage('it', {hash: ''});
  assert.equal(empty.get('meeting-heading').textContent, 'Apri il link del tuo invito');
});

test('both pages translate every code the server sends', () => {
  const codes = new Set([...read('src/guest.rs').matchAll(/(?:=>\s*\{?\s*)"([a-z_]+)"/g)].map(m => m[1]));
  assert.ok(codes.size > 20, [...codes].join());
  const booking = read('public/assets/public.js');
  const bookingContext = vm.createContext({});
  vm.runInContext(booking.slice(0, booking.indexOf('const $ =')), bookingContext);
  const manage = read('public/assets/manage.js');
  const manageContext = vm.createContext({italian: true, document: {querySelectorAll: () => []}});
  vm.runInContext(manage.slice(manage.indexOf('const pick ='), manage.indexOf('const clock =')), manageContext);
  const generic = vm.runInContext(`[bookingError('it', 'nope'), errorText('nope')]`, Object.assign(bookingContext, {errorText: vm.runInContext('errorText', manageContext)}));
  for (const code of codes) {
    const texts = vm.runInContext(`[bookingError('it', '${code}'), errorText('${code}')]`, bookingContext);
    assert.ok(texts[0] !== generic[0] || texts[1] !== generic[1], code);
  }
});

test('manage page assets carry their digests and share the language detection', () => {
  const html = read('public/manage.html');
  for (const asset of ['manage.js', 'book-lang.js']) assert.ok(html.includes(`/assets/${asset}?v=${digest('public/assets/' + asset)}`), asset);
  for (const [pathname, languages, lang, title] of [['/manage', ['it-IT'], 'it', 'Gestisci il tuo incontro · Jaack'], ['/manage', ['en-US'], 'en', 'Manage your meeting · Jaack'], ['/', ['it-IT'], 'it', 'Prenota un incontro con Jaack']]) {
    const document = {documentElement: {}};
    vm.runInContext(read('public/assets/book-lang.js'), vm.createContext({document, navigator: {languages}, location: {pathname, search: ''}, URLSearchParams}));
    assert.deepEqual([document.documentElement.lang, document.title], [lang, title]);
  }
});
