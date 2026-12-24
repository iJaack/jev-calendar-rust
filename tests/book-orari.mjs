import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { testDocument } from './booking-types-dom.mjs';
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../public/assets/public.js', import.meta.url), 'utf8');
function helpers(intl = Intl) {
  const context = vm.createContext({ Intl: intl, Date });
  vm.runInContext(source.slice(0, source.indexOf('const $ =')), context);
  return context;
}
const instant = '2026-11-24T14:00:00Z';
test('every clock segment uses only nonbreaking spaces, including ICU narrow-space output', () => {
  for (const separator of [' ', '\u202f', '\t', '\n']) {
    const { bookingTime } = helpers({ DateTimeFormat: function(locale, options) {
      const formatter = new Intl.DateTimeFormat(locale, options);
      if (options.hour && !options.day) return { format: date => formatter.format(date).replace(/\s/g, separator) };
      return formatter;
    } });
    for (const lang of ['en', 'it']) for (const zone of ['America/New_York', 'Europe/Rome', 'Europe/Paris', 'America/Los_Angeles', 'Asia/Tokyo']) {
      const value = bookingTime(instant, zone, 'Europe/Rome', lang);
      for (const key of ['guest', 'host', 'slotLabel', 'summaryGuest', 'summaryHost', 'actionLabel', 'nextLabel']) {
        if (!value[key]) continue;
        const clocks = [...value[key].matchAll(/\d{1,2}:\d{2}(?:\s+[AP]M)?/g)].map(match => match[0]);
        assert.ok(clocks.length, `${lang}/${zone}/${key}: includes a clock`);
        for (const clock of clocks) {
          assert.doesNotMatch(clock.replaceAll('\u00a0', ''), /\s/, `${lang}/${zone}/${key}: no breakable clock whitespace`);
          if (lang === 'en') assert.match(clock, /^\d{1,2}:\d{2}\u00a0[AP]M$/, 'AM/PM uses U+00A0');
        }
      }
    }
  }
});
test('booking markup is compatible with the production script and style CSP', () => {
  const document = testDocument(html);
  for (const script of document.querySelectorAll('script')) {
    assert.ok(script.getAttribute('src'), 'every script must load an external source');
  }
  assert.equal(document.querySelectorAll('style').length, 0, 'styles must be external');
  function checkAttributes(element) {
    for (const name of Object.keys(element.attrs)) {
      assert.doesNotMatch(name, /^(?:style|on.*)$/i, 'no inline style or event-handler attributes');
    }
    element.children.forEach(checkAttributes);
  }
  checkAttributes(document);
});
test('all booking CSS and JS asset URLs have matching content digests', () => {
  const document = testDocument(html);
  const references = [
    ...document.querySelectorAll('script').map(el => el.getAttribute('src')),
    ...document.querySelectorAll('link').map(el => el.getAttribute('href')),
  ].filter(url => /^\/assets\/.*\.(?:css|js)(?:[?#]|$)/.test(url || ''));
  assert.ok(references.some(url => url.startsWith('/assets/book-lang.js?')));
  assert.ok(references.some(url => url.startsWith('/assets/book-orari.css?')));
  const styles = document.querySelectorAll('link').map(el => el.getAttribute('href'));
  assert.ok(styles[styles.findIndex(url => url.startsWith('/assets/app.css?')) + 1].startsWith('/assets/book-orari.css?'), 'booking stylesheet follows app.css');
  for (const page of ['manage.html', 'owner.html', 'privacy.html']) {
    // The guest management page shares the language detection, never the booking styles.
    const only = page === 'manage.html' ? /\/assets\/book-orari\.css/ : /\/assets\/book-(?:lang\.js|orari\.css)/;
    assert.doesNotMatch(readFileSync(new URL('../public/' + page, import.meta.url), 'utf8'), only, 'booking assets remain booking-only');
  }
  for (const reference of references) {
    const url = new URL(reference, 'https://book.example.test');
    const bytes = readFileSync(new URL('../public' + url.pathname, import.meta.url));
    assert.equal(url.searchParams.get('v'), createHash('sha256').update(bytes).digest('hex').slice(0, 16), reference);
  }
});
test('language follows only the first browser preference, with capture overrides', () => {
  const documentMarkup = testDocument(html);
  const scripts = documentMarkup.querySelectorAll('script');
  const languageScript = scripts.find(el => el.getAttribute('src')?.startsWith('/assets/book-lang.js?'));
  assert.ok(languageScript, 'external language script exists');
  for (const attr of ['async', 'defer', 'type']) assert.equal(languageScript.getAttribute(attr), null, 'language script is synchronous and classic');
  for (const asset of ['jaack/theme.js', 'jaack-local.js']) {
    assert.ok(scripts.indexOf(languageScript) < scripts.findIndex(el => el.getAttribute('src')?.startsWith('/assets/' + asset + '?')));
  }
  assert.ok(documentMarkup.querySelector('head').children.includes(languageScript));
  const head = readFileSync(new URL('../public/assets/book-lang.js', import.meta.url), 'utf8');
  const document = { documentElement: {}, title: '' };
  const ctx = vm.createContext({ document, URLSearchParams, location: { search: '' } });
  vm.runInContext(head, ctx);
  for (const languages of [['it'], ['it-IT'], ['it-CH'], ['it-SM'], ['IT-it']]) assert.equal(ctx.detectBookingLanguage({ languages }), 'it');
  for (const languages of [['en-US', 'it'], ['de', 'it-IT'], ['en-IT'], ['en'], []]) assert.equal(ctx.detectBookingLanguage({ languages }), 'en');
  assert.equal(ctx.detectBookingLanguage(), 'en');
  assert.equal(ctx.detectBookingLanguage({ language: 'it-IT' }), 'it');
  assert.equal(ctx.detectBookingLanguage({ languages: [], language: 'it-IT' }), 'it');
  assert.equal(ctx.detectBookingLanguage({ languages: ['en'] }, '?lang=it'), 'it');
  assert.equal(ctx.detectBookingLanguage({ languages: ['it'] }, '?lang=en'), 'en');
  assert.equal(ctx.detectBookingLanguage({ languages: ['it'] }, '?lang=fr'), 'it');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(document.title, 'Book a meeting with Jaack');
  for (const [browser, search, language] of [
    [{ languages: ['it-IT'] }, '', 'it'],
    [{ languages: ['en'] }, '?lang=it', 'it'],
    [{ languages: ['it'] }, '?lang=en', 'en'],
  ]) {
    const doc = { documentElement: {}, title: '' };
    vm.runInNewContext(head, { document: doc, navigator: browser, URLSearchParams, location: { search } });
    assert.equal(doc.documentElement.lang, language);
    assert.equal(doc.title, language === 'it' ? 'Prenota un incontro con Jaack' : 'Book a meeting with Jaack');
  }
});
for (const lang of ['it', 'en']) {
  test(`${lang}: clock and calendar-day comparisons, host wording and accessible names`, () => {
    const { bookingTime, bookingText } = helpers();
    const b = (iso, zone, host = 'Europe/Rome') => bookingTime(iso, zone, host, lang, 45);
    for (const zone of ['Europe/Rome', 'Europe/Paris']) {
      const value = b(instant, zone);
      assert.equal(value.host, ''); assert.equal(value.summaryHost, '');
      assert.equal(value.slotLabel, lang === 'it' ? 'martedì 24 novembre, 15:00' : 'Tuesday, November 24, 3:00\u00a0PM');
    }
    const ny = b(instant, 'America/New_York');
    assert.equal(ny.guest, lang === 'it' ? '09:00' : '9:00\u00a0AM');
    assert.equal(ny.host, lang === 'it' ? '15:00 a Roma' : '3:00\u00a0PM in Rome');
    assert.equal(ny.slotLabel, lang === 'it' ? 'martedì 24 novembre, 09:00 ora di New York, 15:00 ora di Roma' : 'Tuesday, November 24, 9:00\u00a0AM New York time, 3:00\u00a0PM Rome time');
    assert.equal(ny.nextLabel, lang === 'it' ? 'Avanti, continua con martedì alle 09:00' : 'Next, continue with Tuesday at 9:00\u00a0AM');
    assert.equal(ny.actionLabel, lang === 'it' ? 'Prenota martedì alle 09:00' : 'Book Tuesday at 9:00\u00a0AM');
    assert.equal(ny.summaryGuest, lang === 'it' ? 'martedì 24 novembre 2026, 09:00' : 'Tuesday, November 24, 2026, 9:00\u00a0AM');
    assert.equal(ny.summaryMeta, '45 min · Google Meet · America/New York');
    assert.equal(bookingText(lang, 'booking'), lang === 'it' ? 'Sto prenotando…' : 'Booking…');
    const la = b('2026-11-24T05:00:00Z', 'America/Los_Angeles');
    assert.equal(la.host, lang === 'it' ? '06:00, domani a Roma' : '6:00\u00a0AM, tomorrow in Rome');
    assert.equal(la.summaryHost, lang === 'it' ? '06:00, martedì 24 novembre a Roma' : '6:00\u00a0AM, Tuesday, November 24 in Rome');
    assert.equal(la.slotLabel, lang === 'it' ? 'lunedì 23 novembre, 21:00 ora di Los Angeles, 06:00 di martedì ora di Roma' : 'Monday, November 23, 9:00\u00a0PM Los Angeles time, 6:00\u00a0AM Tuesday Rome time');
    const asia = b('2026-11-23T23:00:00Z', 'Asia/Tokyo', 'America/New_York');
    assert.equal(asia.host, lang === 'it' ? '18:00, ieri a America/New York' : '6:00\u00a0PM, yesterday in America/New York');
    const romeYesterday = b('2026-11-23T22:00:00Z', 'Asia/Tokyo');
    assert.equal(romeYesterday.host, lang === 'it' ? '23:00, ieri a Roma' : '11:00\u00a0PM, yesterday in Rome');
    // Extreme offsets can cross two calendar dates; use a weekday rather than tomorrow.
    const far = b('2026-11-24T11:00:00Z', 'Etc/GMT+12', 'Pacific/Kiritimati');
    assert.match(far.host, lang === 'it' ? /mercoledì a Pacific\/Kiritimati/ : /Wednesday in Pacific\/Kiritimati/);
    // Comparison happens at the instant, including mismatched daylight-saving transitions.
    assert.notEqual(b('2026-03-20T14:00:00Z', 'Europe/London').host, '');
  });
}
test('host header and time-zone control structure', () => {
  const document = testDocument(html);
  assert.doesNotMatch(document.querySelector('.book-host').textContent, /Europe\/Rome|host-timezone/);
  const panel = document.querySelector('.times-panel');
  assert.ok(panel.querySelector('#viewer-timezone'));
  const step = panel.querySelector('#times-step');
  assert.ok(step.children.indexOf(step.querySelector('.timezone-row')) < step.children.indexOf(step.querySelector('#times-date')));
  assert.equal(document.querySelector('label[for="viewer-timezone"]').textContent.includes('Change'), true);
  assert.equal(document.getElementById('timezone-live').getAttribute('aria-live'), 'polite');
  assert.equal(document.getElementById('slots').getAttribute('aria-live'), 'polite');
});
test('summaries share complete safe text, including the invitation destination', () => {
  const { bookingTime, renderTimeSummary } = helpers();
  for (const lang of ['it', 'en']) for (const zone of ['America/New_York', 'Europe/Rome', 'Europe/Paris', 'America/Los_Angeles']) {
    const document = testDocument('<div id="summary"></div><div id="success"></div>');
    const value = bookingTime('2026-11-24T05:00:00Z', zone, 'Europe/Rome', lang, 30);
    const summary = document.getElementById('summary'), success = document.getElementById('success');
    renderTimeSummary(document, summary, value);
    renderTimeSummary(document, success, value, lang === 'it' ? "Controlla l'email a nome@example.com" : 'Check the email sent to name@example.com');
    for (const el of [summary, success]) {
      assert.equal(el.querySelector('.summary-guest').textContent, value.summaryGuest);
      assert.equal(el.querySelector('.summary-host')?.textContent || '', value.summaryHost);
      assert.equal(el.querySelector('.summary-meta').textContent, value.summaryMeta);
    }
    assert.ok(success.textContent.includes('nome@example.com') || success.textContent.includes('name@example.com'));
  }
});

async function bookingFixture(lang = 'en', zone = 'America/New_York', options = {}) {
  const document = testDocument(html);
  document.documentElement = document.querySelector('html');
  document.documentElement.lang = lang;
  const calls = [];
  const NativeDate = Date;
  class FixtureDate extends NativeDate {
    constructor(...args) { super(...(args.length ? args : ['2026-11-18T12:00:00Z'])); }
    static now() { return NativeDate.parse('2026-11-18T12:00:00Z'); }
  }
  const fixtureIntl = { ...Intl, DateTimeFormat: function(locale, config) {
    return config ? new Intl.DateTimeFormat(locale, config) : { resolvedOptions: () => ({ timeZone: zone }) };
  } };
  const ctx = vm.createContext({ document, Intl: fixtureIntl, Date: FixtureDate, TypeError, URLSearchParams, performance: { now: () => 1000 },
    setTimeout: () => 1, clearTimeout() {}, crypto: { randomUUID: () => 'synthetic-booking-key' },
    fetch: async (path, config = {}) => {
      const input = config.body ? JSON.parse(config.body) : null; calls.push({ path, input });
      if (path === '/api/book' && options.book) return options.book(input);
      let value;
      const date = input?.date || (input?.month === '2026-12' ? '2026-12-10' : '2026-11-24');
      const availability = { date, viewerTimeZone: input?.viewerTimeZone || zone, hostTimezone: 'Europe/Rome', candidates: options.emptyDay ? [] : [{ start: `${date}T14:00:00Z`, end: `${date}T14:30:00Z` }] };
      if (path === '/api/config') value = { hostTimezone: 'Europe/Rome' };
      if (path === '/api/available-dates') {
        if (options.monthError) throw new TypeError('Synthetic network error');
        value = { dates: options.emptyMonth ? [] : options.otherDays && date === '2026-11-24' ? [date, '2026-11-25'] : [date], firstDateAvailability: availability };
      }
      if (path === '/api/availability') value = availability;
      if (path === '/api/book') value = { booking: { meetingTitle: 'Synthetic meeting' } };
      return { ok: true, json: async () => value };
    },
  });
  vm.runInContext(source, ctx);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  return { document, calls, ctx, settle, async event(id, name, event = {}) {
    for (const fn of document.getElementById(id).listeners[name] || []) await fn({ preventDefault() {}, ...event });
    await settle();
  }, details() { vm.runInContext('showDetails(state.availability.candidates[0])', ctx); } };
}
function assertPlate(plate, fullDate, parts) {
  assert.ok(plate);
  assert.equal(plate.getAttribute('role'), 'img');
  assert.equal(plate.getAttribute('aria-label'), fullDate);
  assert.equal(plate.getAttribute('aria-live'), null);
  assert.equal(plate.querySelectorAll('button, a, [tabindex]').length, 0);
  const palettes = plate.querySelectorAll('.date-palette');
  assert.deepEqual(palettes.map(p => p.textContent), parts);
  for (const palette of palettes) assert.equal(palette.getAttribute('aria-hidden'), 'true');
  return palettes.map(p => p.querySelector('.date-palette-label'));
}

test('date plate typography, borders and motion use the approved CSS contracts', () => {
  const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.date-plate\s*\{[^}]*border-radius:\s*var\(--jk-r-panel\)/);
  assert.match(css, /\.date-palette\s*\{[^}]*font-size:\s*15px;[^}]*font-variant-caps:\s*small-caps;[^}]*letter-spacing:\s*0\.06em/);
  assert.match(css, /\.date-palette-number\s*\{[^}]*font-size:\s*44px;[^}]*font-weight:\s*650;[^}]*font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /@media \(width < 520px\)\s*\{\s*\.date-palette-number\s*\{[^}]*font-size:\s*36px/);
  assert.match(css, /\.date-plate-confirm \.date-palette-number\s*\{[^}]*font-size:\s*64px/);
  assert.match(css, /\.date-palette \+ \.date-palette\s*\{[^}]*border-inline-start:\s*1px solid var\(--jk-line\)/);
  const [, forcedColors] = css.match(/@media \(forced-colors: active\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/) ?? [];
  assert.ok(forcedColors, 'expected a forced-colors media block');
  assert.match(forcedColors, /\.date-palette \+ \.date-palette\s*\{[^}]*border-inline-start-color:\s*CanvasText\s*;/);
  // Both the times panel and the large confirmation plate use .date-plate.
  assert.match(forcedColors, /\.date-plate\s*\{[^}]*\bborder-color:\s*CanvasText\s*;/,
    'the shared date plate outer border should use CanvasText in forced colors');
  assert.match(css, /animation:\s*date-palette-flip 140ms ease-out/);
  assert.match(css, /@keyframes date-palette-flip\s*\{\s*from\s*\{[^}]*transform:\s*translateY\(4px\);[^}]*opacity:\s*0/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.date-palette-flip[^{]*\{[^}]*animation:\s*none/);
  assert.match(css, /html\.jk-rm \.date-palette-flip[^{]*\{[^}]*animation:\s*none/);
  assert.match(css, /\.calendar-grid button:not\(:disabled\):hover/);
  assert.match(css, /\.calendar-grid button:disabled\s*\{[^}]*color:\s*var\(--jk-t3\)/);
});

test('forced colors pair the booking canvas and date plate with readable system text', () => {
  const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  const [, forcedColors] = css.match(/@media \(forced-colors: active\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/) ?? [];
  assert.ok(forcedColors, 'expected a forced-colors media block');
  const [, bookingCanvas = ''] = forcedColors.match(/html:has\(body\.booking-page > #scheduler\)\s*\{([^}]*)\}/) ?? [];
  const [, plate = ''] = forcedColors.match(/\.date-plate\s*\{([^}]*)\}/) ?? [];
  for (const [surface, declarations] of [['booking canvas', bookingCanvas], ['date plate', plate]]) {
    assert.match(declarations, /\bbackground-color:\s*Canvas\s*;/, `${surface} must paint the system Canvas`);
    assert.match(declarations, /(?:^|[;\s])color:\s*CanvasText\s*;/, `${surface} must use CanvasText on Canvas`);
  }
  assert.match(bookingCanvas, /\bcolor-scheme:\s*light dark\s*;/, 'the app theme must not lock the forced color scheme');
  assert.doesNotMatch(forcedColors, /\bforced-color-adjust:\s*none\b/);
});

test('forced booking content uses readable system text instead of dark theme tokens', () => {
  const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  const [, forcedColors] = css.match(/@media \(forced-colors: active\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/) ?? [];
  const [, content = ''] = (forcedColors ?? '').match(/\.booking-page > #scheduler\s*\{([^}]*)\}/) ?? [];
  const colors = Object.fromEntries([...content.matchAll(/([\w-]+):\s*([^;]+);/g)].map(([, property, value]) => [property, value.trim()]));
  for (const token of ['color', '--jk-ink', '--jk-ink-2', '--jk-t2', '--jk-t3']) {
    assert.equal(colors[token], 'CanvasText', `${token} must be readable on the booking canvas`);
  }
  assert.equal(colors['--jk-accent-text'], 'LinkText');
  assert.equal(colors['background-color'], 'Canvas');
  assert.equal(colors['--jk-text-shadow'], 'none');
});

test('month navigation and grid clicks flip only labels that changed', async () => {
  const f = await bookingFixture('it', 'Europe/Rome', { otherDays: true });
  const plate = f.document.getElementById('times-date-plate');
  const first = assertPlate(plate, 'martedì 24 novembre 2026', ['mar', '24', 'nov']);
  assert.ok(first.every(n => !n.classList.contains('date-palette-flip')), 'opening does not animate');
  const unavailable = f.document.querySelector('[data-date="2026-11-26"]');
  assert.equal(unavailable.disabled, true);
  assert.equal(unavailable.getAttribute('aria-disabled'), 'true');
  assert.match(unavailable.getAttribute('aria-label'), /nessun orario libero/);
  unavailable.click(); await f.settle();
  assert.deepEqual(plate.querySelectorAll('.date-palette-label'), first);
  f.document.querySelector('[data-date="2026-11-25"]').click(); await f.settle();
  const second = assertPlate(plate, 'mercoledì 25 novembre 2026', ['mer', '25', 'nov']);
  assert.deepEqual(second.map((n, i) => n === first[i]), [false, false, true]);
  assert.deepEqual(second.map(n => n.classList.contains('date-palette-flip')), [true, true, false]);
  await f.event('retry-dates', 'click');
  assert.deepEqual(plate.querySelectorAll('.date-palette-label'), second);
  await f.event('next-month', 'click');
  const third = assertPlate(plate, 'giovedì 10 dicembre 2026', ['gio', '10', 'dic']);
  assert.ok(third.every(n => n.classList.contains('date-palette-flip')));
  assert.equal(f.document.getElementById('slots').getAttribute('aria-labelledby'), plate.id);
});

test('either reduced-motion setting updates the date without scheduling a flip', async () => {
  for (const setting of ['media', 'class']) {
    const f = await bookingFixture('en', 'Europe/Rome', { otherDays: true });
    if (setting === 'media') f.document.defaultView = { matchMedia: query => ({ matches: query === '(prefers-reduced-motion: reduce)' }) };
    else f.document.documentElement.classList.add('jk-rm');
    f.document.querySelector('[data-date="2026-11-25"]').click(); await f.settle();
    await f.event('next-month', 'click');
    const plate = f.document.getElementById('times-date-plate');
    const labels = assertPlate(plate, 'Thursday, December 10, 2026', ['Thu', '10', 'Dec']);
    assert.ok(labels.every(n => !n.classList.contains('date-palette-flip')), setting);
  }
});

test('equal weekday, number or month labels keep their nodes across date changes', () => {
  const { renderDatePlate } = helpers();
  const document = testDocument('<div id="plate" role="img"></div>');
  const plate = document.getElementById('plate');
  renderDatePlate(document, plate, '2026-12-10', 'en-US');
  const first = assertPlate(plate, 'Thursday, December 10, 2026', ['Thu', '10', 'Dec']);
  renderDatePlate(document, plate, '2026-12-17', 'en-US');
  const next = assertPlate(plate, 'Thursday, December 17, 2026', ['Thu', '17', 'Dec']);
  assert.deepEqual(next.map((node, i) => node === first[i]), [true, false, true]);
  renderDatePlate(document, plate, '2026-09-17', 'en-US');
  const otherMonth = assertPlate(plate, 'Thursday, September 17, 2026', ['Thu', '17', 'Sep']);
  assert.deepEqual(otherMonth.map((node, i) => node === next[i]), [true, true, false]);
  assert.deepEqual(otherMonth.map(node => node.classList.contains('date-palette-flip')), [false, false, true]);
});

for (const lang of ['it', 'en']) {
  test(`${lang}: shipped flow translates, changes zones, restores named action after failure and prevents duplicate submit`, async () => {
    let finish;
    const f = await bookingFixture(lang, 'Europe/Rome', { book: () => new Promise(resolve => { finish = resolve; }) });
    const get = id => f.document.getElementById(id);
    assert.equal(f.document.querySelectorAll('.time-host').length, 0);
    get('viewer-timezone').value = 'America/New_York'; await f.event('viewer-timezone', 'change');
    assert.equal(f.document.querySelector('.time-host').textContent, lang === 'it' ? '15:00 a Roma' : '3:00\u00a0PM in Rome');
    assert.equal(get('timezone-live').textContent, lang === 'it' ? 'Orari ora mostrati nel fuso America/New York' : 'Times now shown in America/New York');
    const fullDate = lang === 'it' ? 'martedì 24 novembre 2026' : 'Tuesday, November 24, 2026';
    const shortDate = lang === 'it' ? ['mar', '24', 'nov'] : ['Tue', '24', 'Nov'];
    assertPlate(get('times-date-plate'), fullDate, shortDate);
    assert.equal(get('month-label').textContent, lang === 'it' ? 'novembre 2026' : 'November 2026');
    f.details();
    assert.equal(get('date-step').classList.contains('hidden'), false, 'desktop calendar stays mounted');
    assert.equal(get('times-step').classList.contains('hidden'), true);
    assert.equal(get('guest-name').getAttribute('placeholder'), lang === 'it' ? 'Il tuo nome' : 'Your name');
    get('guest-email').value = 'nome@example.com';
    const button = get('booking-form').querySelector('button[type="submit"]');
    const label = button.textContent;
    const assertStatusAnnounceable = () => {
      assert.equal(get('booking-status').getAttribute('role'), 'status');
      for (let node = get('booking-status'); node; node = node.parentElement) {
        assert.ok(!node.inert && node.getAttribute('inert') === null, `booking status must not be inert (${node.id || node.tagName})`);
      }
    };
    const pending = f.event('booking-form', 'submit', { submitter: button });
    assert.equal(button.disabled, true);
    assert.equal(button.textContent, lang === 'it' ? 'Sto prenotando…' : 'Booking…');
    assertStatusAnnounceable();
    assert.equal(get('booking-status').textContent, lang === 'it' ? "Sto ricontrollando la disponibilità e creando l'evento…" : 'Rechecking availability and creating your event…');
    await f.event('booking-form', 'submit', { submitter: button });
    assert.equal(f.calls.filter(c => c.path === '/api/book').length, 1);
    finish({ ok: false, json: async () => ({ error: 'Booking conflict: busy', code: 'slot_unavailable' }) }); await pending;
    assert.equal(button.disabled, false); assert.equal(button.textContent, label);
    assertStatusAnnounceable();
    assert.equal(get('booking-status').textContent, lang === 'it' ? "Quell'orario non è più disponibile. Torna indietro e scegline un altro." : 'That time is no longer available. Go back and choose another.');
    const success = f.event('booking-form', 'submit', { submitter: button });
    finish({ ok: true, json: async () => ({ booking: { meetingTitle: '<Synthetic>', meetLink: 'https://meet.example.test/synthetic', managementUrl: '/manage#synthetic' } }) }); await success;
    assert.equal(get('success-step').classList.contains('hidden'), false);
    const summary = get('success-summary');
    assertPlate(summary.children[0], fullDate, shortDate);
    assert.ok(summary.children[0].classList.contains('date-plate-confirm'));
    assert.equal(summary.children[1].textContent, lang === 'it' ? '09:00' : '9:00\u00a0AM');
    assert.equal(get('meet-link').href, 'https://meet.example.test/synthetic');
    assert.equal(get('manage-booking').href, '/manage#synthetic');
    assert.ok(get('success-summary').textContent.includes('nome@example.com'));
    assert.ok(get('success-summary').textContent.includes('30 min · Google Meet · America/New York'));
    assert.equal(get('confirmed-title').textContent, '<Synthetic>');
    assert.equal(f.calls.filter(c => c.path === '/api/book')[0].input.idempotencyKey, f.calls.filter(c => c.path === '/api/book')[1].input.idempotencyKey);
  });
  test(`${lang}: empty month and empty day have distinct readable states`, async () => {
    const emptyMonth = await bookingFixture(lang, 'Europe/Rome', { emptyMonth: true });
    assert.equal(emptyMonth.document.getElementById('times-date-message').textContent, lang === 'it' ? 'Scegli una data' : 'Choose a date');
    assert.equal(emptyMonth.document.getElementById('availability-status').textContent, lang === 'it' ? 'Nessuna data con orari liberi in questo mese.' : 'No dates with available times this month.');
    assert.equal(emptyMonth.document.getElementById('retry-dates').classList.contains('hidden'), false);
    assert.ok(emptyMonth.document.getElementById('times-date-plate').hidden);
    const failed = await bookingFixture(lang, 'Europe/Rome', { monthError: true });
    assert.ok(failed.document.getElementById('times-date-plate').hidden);
    assert.equal(failed.document.getElementById('times-date-message').textContent, failed.document.getElementById('availability-status').textContent);
    const emptyDay = await bookingFixture(lang, 'Europe/Rome', { emptyDay: true });
    assert.equal(emptyDay.document.querySelector('.times-empty').textContent, lang === 'it' ? 'Nessun orario libero in questo giorno: prova il prossimo' : 'No times free on this day: try the next one');
  });
}
