function detectBookingLanguage(browser, search = '') {
  const override = new URLSearchParams(search).get('lang');
  if (override === 'it' || override === 'en') return override;
  const first = browser?.languages?.[0] || browser?.language || '';
  return first.toLowerCase().startsWith('it') ? 'it' : 'en';
}
document.documentElement.lang = detectBookingLanguage(typeof navigator === 'undefined' ? undefined : navigator, location.search);
const bookingTitles = location.pathname === '/manage'
  ? ['Manage your meeting · Jaack', 'Gestisci il tuo incontro · Jaack']
  : ['Book a meeting with Jaack', 'Prenota un incontro con Jaack'];
document.title = bookingTitles[document.documentElement.lang === 'it' ? 1 : 0];
// A personal link hides the public calendar before the first paint.
if (location.pathname === '/' && new URLSearchParams(String(location.hash || '').slice(1)).has('i')) document.documentElement.className += ' invite-pending';
