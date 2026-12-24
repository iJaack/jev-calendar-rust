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
