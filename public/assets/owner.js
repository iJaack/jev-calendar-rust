const $ = (id) => document.getElementById(id);
const status = $('status');
const addressInput = $('base-location');
const addressResults = $('address-results');
const addressHelp = $('address-help');
const addressLanguage = (navigator.language || 'en').split('-')[0];
let selectedProviderId = '';
let selectedAddressToken = '';
let selectedAddress = '';
let addressTimer;
let addressRequest;
let activeAddressIndex = -1;

for (let hour = 0; hour <= 24; hour += 1) {
  const text = `${String(hour).padStart(2, '0')}:00`;
  for (const id of ['start-hour', 'end-hour']) {
    const option = document.createElement('option'); option.value = hour; option.textContent = text; $(id).append(option);
  }
}

function message(text, error = false) { status.textContent = text; status.className = `status${error ? ' error' : ''}`; }
async function request(path, options) {
  const response = await fetch(path, options); const json = await response.json();
  if (!response.ok) throw new Error(json.error || 'Request failed');
  return json;
}
function detectedTimeZone() { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
async function syncTimeZone() {
  if (document.visibilityState === 'hidden') return;
  const timezone = detectedTimeZone();
  try {
    const result = await request('/api/timezone', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ timezone }) });
    $('current-timezone').textContent = `${result.timezone.replaceAll('_', ' ')} · synced now`;
  } catch {
    $('current-timezone').textContent = `${timezone.replaceAll('_', ' ')} · sync unavailable`;
  }
}

function hideAddressResults() {
  addressResults.replaceChildren();
  addressResults.classList.add('hidden');
  addressInput.setAttribute('aria-expanded', 'false');
  addressInput.removeAttribute('aria-activedescendant');
  activeAddressIndex = -1;
}

function selectAddress(suggestion) {
  selectedProviderId = '';
  selectedAddressToken = suggestion.selectionToken;
  selectedAddress = suggestion.text;
  addressInput.value = selectedAddress;
  addressInput.classList.remove('invalid');
  addressHelp.textContent = 'Complete address selected and ready to save.';
  addressHelp.className = 'verified';
  hideAddressResults();
}

function renderAddressResults(suggestions) {
  addressResults.replaceChildren();
  activeAddressIndex = -1;
  for (const [index, suggestion] of suggestions.entries()) {
    const option = document.createElement('button');
    option.type = 'button'; option.className = 'address-option'; option.id = `address-option-${index}`; option.setAttribute('role', 'option');
    const main = document.createElement('strong'); main.textContent = suggestion.mainText;
    const secondary = document.createElement('span'); secondary.textContent = suggestion.secondaryText;
    option.append(main, secondary);
    option.addEventListener('mousedown', (event) => event.preventDefault());
    option.addEventListener('click', () => selectAddress(suggestion));
    addressResults.append(option);
  }
  addressResults.classList.toggle('hidden', suggestions.length === 0);
  addressInput.setAttribute('aria-expanded', String(suggestions.length > 0));
}

async function searchAddresses() {
  const input = addressInput.value.trim();
  if (input.length < 3 || input === selectedAddress) return hideAddressResults();
  addressRequest?.abort(); addressRequest = new AbortController();
  addressHelp.textContent = 'Searching complete addresses…'; addressHelp.className = '';
  try {
    const result = await request('/api/address-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input, languageCode: addressLanguage }), signal: addressRequest.signal });
    renderAddressResults(result.suggestions);
    addressHelp.textContent = result.suggestions.length ? 'Choose the correct complete address.' : 'No matching address found. Try adding the city or postal code.';
  } catch (error) {
    if (error.name === 'AbortError') return;
    hideAddressResults(); addressHelp.textContent = error.message; addressHelp.className = 'error';
  }
}

addressInput.addEventListener('input', () => {
  if (addressInput.value.trim() !== selectedAddress) { selectedProviderId = ''; selectedAddressToken = ''; addressInput.classList.remove('valid'); }
  addressInput.classList.remove('invalid');
  clearTimeout(addressTimer); addressTimer = setTimeout(searchAddresses, 250);
});
addressInput.addEventListener('keydown', (event) => {
  const options = [...addressResults.querySelectorAll('.address-option')];
  if (!options.length) return;
  if (event.key === 'Escape') return hideAddressResults();
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault(); activeAddressIndex = event.key === 'ArrowDown' ? (activeAddressIndex + 1) % options.length : (activeAddressIndex - 1 + options.length) % options.length;
    options.forEach((option, index) => option.classList.toggle('active', index === activeAddressIndex));
    addressInput.setAttribute('aria-activedescendant', options[activeAddressIndex].id);
  } else if (event.key === 'Enter' && activeAddressIndex >= 0) { event.preventDefault(); options[activeAddressIndex].click(); }
});
addressInput.addEventListener('blur', () => setTimeout(hideAddressResults, 120));

try {
  const settings = await request('/api/settings');
  addressInput.value = settings.baseLocation || '';
  selectedAddress = settings.baseLocationProviderId ? settings.baseLocation || '' : '';
  selectedProviderId = settings.baseLocationProviderId || '';
  if (selectedProviderId) { addressHelp.textContent = 'Verified complete address.'; addressHelp.className = 'verified'; }
  else if (settings.baseLocation) { addressHelp.textContent = 'This older value is unverified. Search and choose the complete address before saving.'; addressHelp.className = 'error'; }
  $('start-hour').value = settings.hours.start;
  $('end-hour').value = settings.hours.end;
  $('default-duration').value = settings.durationMinutes;
  $('min-buffer').value = settings.minimumTravelBufferMinutes;
  $('min-notice-hours').value = (settings.minimumBookingNoticeMinutes || 0) / 60;
  fillClosedDays(settings);
  $('current-timezone').textContent = `${(settings.timezone || detectedTimeZone()).replaceAll('_', ' ')} · ${settings.timezoneSource || 'saved'}`;
  fillLoadSettings(settings);
  await syncTimeZone();
} catch (error) { message(error.message, true); }


function fillClosedDays(settings) {
  $('observe-holidays').checked = settings.observeHolidays !== false;
  $('closed-dates').value = (settings.closedDates || []).join('\n');
}

function fillLoadSettings(settings) {
  const mode = settings.loadMode || {};
  const tiers = mode.tiers || {};
  $('load-mode').value = mode.mode || 'ultraHeavy';
  $('load-mode-until').value = mode.until || '';
  $('heavy-max-day').value = tiers.heavy?.maxPerDay ?? 2;
  $('heavy-max-week').value = tiers.heavy?.maxPerWeek ?? 6;
  $('ultra-max-day').value = tiers.ultraHeavy?.maxPerDay ?? 1;
  $('ultra-max-week').value = tiers.ultraHeavy?.maxPerWeek ?? 3;
  const off = settings.offCalendarLoad || {};
  $('off-calendar-weekly').value = off.weeklyMinutes ?? 0;
  const lines = [];
  for (const [day, minutes] of Object.entries(off.byDate || {})) lines.push(`${day} ${minutes}`);
  for (const [day, minutes] of Object.entries(off.byWeek || {})) lines.push(`week ${day} ${minutes}`);
  $('off-calendar-extra').value = lines.join('\n');
}
function parseOffCalendarExtra(text) {
  const byDate = {}, byWeek = {};
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim();
    if (!line) continue;
    const week = /^week\s+(\d{4}-\d{2}-\d{2})\s+(\d+(?:\.\d+)?)$/i.exec(line);
    const date = /^(\d{4}-\d{2}-\d{2})\s+(\d+(?:\.\d+)?)$/.exec(line);
    if (week) byWeek[week[1]] = Number(week[2]);
    else if (date) byDate[date[1]] = Number(date[2]);
    else throw new Error('Use lines like 2026-11-16 120 or week 2026-11-16 300');
  }
  return { byDate, byWeek };
}
function loadModeMessage(text, error = false) {
  $('load-mode-status').textContent = text;
  $('load-mode-status').className = `status${error ? ' error' : ''}`;
}
$('load-mode-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const current = await request('/api/settings');
    const extra = parseOffCalendarExtra($('off-calendar-extra').value);
    const body = {
      baseLocation: current.baseLocation || '',
      baseLocationProviderId: current.baseLocationProviderId || '',
      hours: current.hours,
      durationMinutes: current.durationMinutes,
      minimumTravelBufferMinutes: current.minimumTravelBufferMinutes,
      minimumBookingNoticeMinutes: current.minimumBookingNoticeMinutes,
      loadMode: {
        mode: $('load-mode').value,
        until: $('load-mode-until').value || null,
        tiers: {
          heavy: { maxPerDay: Number($('heavy-max-day').value), maxPerWeek: Number($('heavy-max-week').value) },
          ultraHeavy: { maxPerDay: Number($('ultra-max-day').value), maxPerWeek: Number($('ultra-max-week').value) }
        }
      },
      offCalendarLoad: { weeklyMinutes: Number($('off-calendar-weekly').value), byDate: extra.byDate, byWeek: extra.byWeek }
    };
    const result = await request('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    fillLoadSettings(result.settings);
    loadModeMessage('Load settings saved. New availability previews will use them.');
  } catch (error) { loadModeMessage(error.message, true); }
});

$('settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const baseLocation = addressInput.value.trim();
  if (baseLocation && ((!selectedProviderId && !selectedAddressToken) || baseLocation !== selectedAddress)) {
    addressInput.classList.add('invalid'); addressHelp.textContent = 'Choose a complete address from the search results first.'; addressHelp.className = 'error'; addressInput.focus(); return;
  }
  try {
    const noticeHours = Number($('min-notice-hours').value);
    if (!Number.isFinite(noticeHours) || noticeHours < 0 || noticeHours > 168 || !Number.isInteger(noticeHours * 60)) throw new Error('Enter advance notice between 0 and 168 hours');
    const result = await request('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseLocation, baseLocationProviderId: selectedProviderId, addressSelectionToken: selectedAddressToken, hours: { start: Number($('start-hour').value), end: Number($('end-hour').value) }, durationMinutes: Number($('default-duration').value), minimumTravelBufferMinutes: Number($('min-buffer').value), minimumBookingNoticeMinutes: noticeHours * 60, observeHolidays: $('observe-holidays').checked, closedDates: $('closed-dates').value.split('\n').map((line) => line.trim()).filter(Boolean) }) });
    fillClosedDays(result.settings);
    addressInput.value = result.settings.baseLocation || ''; selectedAddress = addressInput.value; selectedProviderId = result.settings.baseLocationProviderId || ''; selectedAddressToken = '';
    addressHelp.textContent = selectedProviderId ? 'Verified complete address.' : 'Start typing, then choose a complete address.'; addressHelp.className = selectedProviderId ? 'verified' : '';
    message('Settings saved locally. Jev will refresh the advance notice in the background every six hours.');
  } catch (error) { message(error.message, true); }
});

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncTimeZone(); });
window.addEventListener('focus', syncTimeZone);
setInterval(syncTimeZone, 60_000);

let workloadRules = [];
let workloadCalendars = [];
function workloadMessage(text, error = false) {
  const element = $('workload-status');
  element.textContent = text;
  element.className = `status${error ? ' error' : ''}`;
}
function projectInput(label, value, placeholder = '') {
  const wrapper = document.createElement('label');
  wrapper.textContent = label;
  const input = document.createElement('input');
  input.value = value; input.placeholder = placeholder;
  wrapper.append(input);
  return [wrapper, input];
}
function renderWorkloadRules() {
  const container = $('project-rules'); container.replaceChildren();
  for (const [index, rule] of workloadRules.entries()) {
    const row = document.createElement('details'); row.className = 'project-rule'; row.open = !rule.name;
    const heading = document.createElement('summary'); heading.textContent = rule.name || 'New project'; row.append(heading);
    const fields = document.createElement('div'); fields.className = 'project-fields';
    const [nameLabel, nameInput] = projectInput('Project', rule.name, 'Project name');
    nameInput.maxLength = 80; nameInput.addEventListener('input', () => { rule.name = nameInput.value; heading.textContent = rule.name || 'New project'; }); fields.append(nameLabel);
    const [keywordsLabel, keywordsInput] = projectInput('Title or calendar keywords', rule.keywords.join(', '), 'Separate keywords with commas');
    keywordsInput.addEventListener('input', () => { rule.keywords = keywordsInput.value.split(',').map(word => word.trim()).filter(Boolean); }); fields.append(keywordsLabel);
    const typeLabel = document.createElement('label'); typeLabel.textContent = 'Workload type';
    const typeSelect = document.createElement('select');
    for (const [value, label] of [['meetings', 'Meetings - cluster slots'], ['focus', 'Focus - protect middle hours'], ['deadline', 'Deadline - close heavy days']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = label; typeSelect.append(option);
    }
    typeSelect.value = rule.type; typeSelect.addEventListener('change', () => { rule.type = typeSelect.value; }); typeLabel.append(typeSelect); fields.append(typeLabel);
    const calendarsLabel = document.createElement('label'); calendarsLabel.textContent = 'Matching calendars';
    const calendarsSelect = document.createElement('select'); calendarsSelect.multiple = true; calendarsSelect.size = Math.min(4, Math.max(2, workloadCalendars.length));
    for (const calendar of workloadCalendars) {
      const option = document.createElement('option'); option.value = calendar.id; option.textContent = calendar.name; option.selected = rule.calendarIds.includes(calendar.id); calendarsSelect.append(option);
    }
    calendarsSelect.addEventListener('change', () => { rule.calendarIds = [...calendarsSelect.selectedOptions].map(option => option.value); });
    calendarsLabel.append(calendarsSelect); fields.append(calendarsLabel);
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'account-button danger'; remove.textContent = 'Remove project';
    remove.addEventListener('click', () => { workloadRules.splice(index, 1); renderWorkloadRules(); }); fields.append(remove);
    row.append(fields);
    container.append(row);
  }
}
async function loadWorkload() {
  try {
    const result = await request('/api/workload');
    workloadRules = result.rules; workloadCalendars = result.calendars;
    $('workload-learning').textContent = result.learning?.updatedAt
      ? `Last checked ${new Date(result.learning.updatedAt).toLocaleString()}. Typical busy-day threshold: ${result.learning.baselineBusyMinutes} minutes. Current advance notice: ${(result.learning.bookingNotice?.minutes ?? 0) / 60} hours (${result.learning.bookingNotice?.source === 'jev' ? 'Jev' : 'base setting'}).`
      : 'The first private workload check is pending. Availability still uses the current calendar.';
    const alert = result.learning?.weekAlert;
    const suggestions = { cluster_meetings: 'Group new calls onto existing meeting days.', protect_focus: 'Keep the quieter days open for focused work.', protect_deadline: 'Reduce new meetings before the deadline.' };
    $('weekly-alert').textContent = alert
      ? `Coming week: ${alert.heavyDays} unusually busy days and ${Math.round(alert.busyMinutes / 60)} hours committed. ${alert.source === 'jev' ? 'Jev suggests' : 'Suggested adjustment'}: ${suggestions[alert.suggestion] || 'Review your calendar.'} This is for your review; no calendar changes were made.`
      : result.learning?.updatedAt ? 'No unusual workload detected in the next five workdays.' : 'The coming-week check is pending.';
    renderWorkloadRules();
  } catch (error) { workloadMessage(error.message, true); }
}
$('add-project').addEventListener('click', () => { workloadRules.push({ name: '', keywords: [], calendarIds: [], type: 'meetings' }); renderWorkloadRules(); });
$('workload-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const result = await request('/api/workload', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Jev-Owner': '1' }, body: JSON.stringify({ rules: workloadRules }) });
    workloadRules = result.rules; renderWorkloadRules(); workloadMessage('Project rules saved. The workload baseline will refresh in the background.');
  } catch (error) { workloadMessage(error.message, true); }
});
void loadWorkload();


function meetingMessage(text, error = false) {
  $('meeting-status').textContent = text;
  $('meeting-status').className = `status${error ? ' error' : ''}`;
}
function renderMeetings(meetings) {
  const list = $('meeting-list'); list.replaceChildren();
  for (const meeting of meetings) {
    const row = document.createElement('li');
    const details = document.createElement('div');
    const topic = document.createElement('strong'); topic.textContent = meeting.topic || 'Booked meeting';
    const meta = document.createElement('span'); meta.className = 'note';
    const time = new Date(meeting.start).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    meta.textContent = [time, meeting.guestName, meeting.status === 'pending' ? 'awaiting confirmation' : ''].filter(Boolean).join(' · ');
    const brief = document.createElement('span'); brief.className = 'meeting-brief';
    brief.textContent = meeting.brief ? `To decide: ${meeting.brief}` : 'No answer given.';
    details.append(topic, meta, brief); row.append(details); list.append(row);
  }
}
async function loadMeetings() {
  try {
    const { meetings = [] } = await request('/api/meetings');
    renderMeetings(meetings);
    if (!meetings.length) meetingMessage('No upcoming meetings.');
  } catch (error) { meetingMessage(error.message, true); }
}
void loadMeetings();


function inviteMessage(text, error = false) {
  $('invite-status').textContent = text;
  $('invite-status').className = `status${error ? ' error' : ''}`;
}
function showInviteLink(invite) {
  $('invite-link-label').textContent = `Link for ${invite.guestName}`;
  $('invite-link').value = invite.link;
  $('invite-result').classList.remove('hidden');
}
async function copyInviteLink() {
  const field = $('invite-link');
  try {
    await navigator.clipboard.writeText(field.value);
    inviteMessage('Link copied.');
  } catch {
    field.focus(); field.select();
    inviteMessage('Copy was blocked. The link is selected: press ⌘C or Ctrl+C.', true);
  }
}
function renderInviteTypes(types) {
  const group = $('invite-types');
  const chosen = group.querySelector('input:checked')?.value;
  group.replaceChildren();
  $('invite-calendar').classList.toggle('hidden', !types.length);
  for (const type of types) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio'; radio.name = 'invite-type'; radio.value = type.id;
    radio.checked = chosen ? chosen === type.id : type.default;
    const caption = document.createElement('span'); caption.textContent = type.label;
    label.append(radio, caption); group.append(label);
  }
}
const inviteStates = { active: 'Active', used: 'Used', pending: 'Not yet confirmed', expired: 'Expired', revoked: 'Revoked', unavailable: 'Unavailable: booking type removed' };
function renderInvites(invites) {
  const list = $('invite-list'); list.replaceChildren();
  for (const invite of invites) {
    const row = document.createElement('li');
    const details = document.createElement('div');
    const name = document.createElement('strong'); name.textContent = `${invite.guestName} · ${invite.topic}`;
    const meta = document.createElement('span'); meta.className = 'note';
    const day = new Date(invite.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
    meta.textContent = [inviteStates[invite.state], `${invite.durationMinutes} min`, invite.bookingTypeLabel, invite.skipCaps ? 'past load limits' : '', invite.state === 'active' ? `until ${day}` : '', invite.state === 'revoked' && invite.bookingPending ? 'booking not yet confirmed' : ''].filter(Boolean).join(' · ');
    details.append(name, meta); row.append(details);
    // Only an active link is worth sending; any link still held open can be revoked.
    if (['active', 'pending', 'unavailable'].includes(invite.state)) {
      const actions = document.createElement('div'); actions.className = 'account-actions';
      const show = document.createElement('button'); show.type = 'button'; show.className = 'account-button'; show.textContent = 'Copy link';
      show.setAttribute('aria-label', `Copy link for ${invite.guestName}`);
      show.addEventListener('click', async () => { showInviteLink(invite); await copyInviteLink(); });
      const revoke = document.createElement('button'); revoke.type = 'button'; revoke.className = 'account-button danger'; revoke.textContent = 'Revoke';
      revoke.setAttribute('aria-label', `Revoke link for ${invite.guestName}`);
      revoke.addEventListener('click', async () => {
        revoke.disabled = true;
        try {
          await accountRequest('/api/invites', 'DELETE', { id: invite.id });
          if ($('invite-link').value === invite.link) $('invite-result').classList.add('hidden');
          inviteMessage(`Link for ${invite.guestName} revoked.`);
          await loadInvites();
        } catch (error) { inviteMessage(error.message, true); revoke.disabled = false; }
      });
      if (invite.state === 'active') actions.append(show);
      actions.append(revoke); row.append(actions);
    }
    list.append(row);
  }
}
async function loadInvites() {
  try {
    const result = await request('/api/invites');
    renderInviteTypes(result.bookingTypes || []);
    renderInvites(result.invites || []);
  } catch (error) { inviteMessage(error.message, true); }
}
$('invite-copy').addEventListener('click', copyInviteLink);
$('invite-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter; if (button) button.disabled = true;
  try {
    const length = $('invite-form').querySelector('input[name="invite-length"]:checked');
    const type = $('invite-types').querySelector('input:checked');
    const result = await accountRequest('/api/invites', 'POST', { guestName: $('invite-name').value, topic: $('invite-topic').value, durationMinutes: Number(length?.value), bookingType: type?.value ?? null, skipCaps: Boolean($('invite-skip').checked) });
    showInviteLink(result.invite);
    $('invite-name').value = ''; $('invite-topic').value = '';
    inviteMessage(`Link ready for ${result.invite.guestName}. It works for one booking, for 14 days.`);
    await loadInvites();
  } catch (error) { inviteMessage(error.message, true); }
  finally { if (button) button.disabled = false; }
});
void loadInvites();


function accountMessage(text, error = false) {
  $('account-status').textContent = text;
  $('account-status').className = `status${error ? ' error' : ''}`;
}
async function accountRequest(path, method, body) {
  return request(path, { method, headers: { 'Content-Type': 'application/json', 'X-Jev-Owner': '1' }, body: JSON.stringify(body) });
}
function accountButton(label, action, className = 'account-button') {
  const button = document.createElement('button');
  button.type = 'button'; button.className = className; button.textContent = label;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await action(); } catch (error) { accountMessage(error.message, true); } finally { button.disabled = false; }
  });
  return button;
}
async function connectAccount(accountId) {
  accountMessage('Opening Google…');
  const result = await accountRequest('/api/google/connect', 'POST', { accountId });
  window.location.assign(result.url);
}
function renderAccounts({ accounts, demo, bookingTypes, bookingTypesEnabled }) {
  // Account mutations omit configuration, so retain the previous listing then.
  if (bookingTypes !== undefined) {
    $('booking-types-state').textContent = !bookingTypes?.length ? 'No valid booking types configured. New bookings use the selected account’s primary calendar.' : bookingTypesEnabled ? 'Configured destinations for new bookings.' : 'Booking types are disabled. New bookings use the selected account’s primary calendar.';
    $('booking-types-list').replaceChildren();
    for (const type of bookingTypes || []) {
      const row = document.createElement('li');
      row.dataset.account = type.accountId;
      row.dataset.description = `${type.label} (${type.id}) · ${type.accountId} · ${type.calendarId}${type.default ? ' · Default' : ''}`;
      $('booking-types-list').append(row);
    }
  }
  for (const row of $('booking-types-list').children) {
    const connected = accounts.some(account => account.id === row.dataset.account);
    row.textContent = row.dataset.description + (connected ? '' : ' · Account not connected');
    row.classList.toggle('error', !connected);
  }
  const list = $('google-accounts'); list.replaceChildren(); list.setAttribute('aria-busy', 'false');
  $('google-connect').textContent = accounts.length ? 'Connect another account' : 'Connect Google account';
  $('google-connect').disabled = demo;
  if (demo) $('connection-copy').textContent = 'Demo preview. Google authorization is available in the live dashboard.';
  if (!accounts.length) {
    const empty = document.createElement('p'); empty.className = 'note';
    empty.textContent = demo ? 'No real Google accounts are connected in this demo.' : 'No accounts connected. Availability is paused until you connect Google.';
    list.append(empty);
  }
  for (const account of accounts) {
    const row = document.createElement('article'); row.className = 'google-account'; row.setAttribute('aria-label', account.email);
    const details = document.createElement('div'); details.className = 'account-details';
    const email = document.createElement('strong'); email.textContent = account.email;
    const state = document.createElement('span'); state.className = 'account-state';
    state.textContent = account.needsReconnect ? 'Connection needs attention · reconnect this account' : account.allCalendarsAuthorized ? account.receivesBookings ? 'New bookings · primary calendar' : 'Availability checks' : 'Reconnect to grant all calendar permissions';
    if (account.needsReconnect || !account.allCalendarsAuthorized) state.classList.add('error');
    details.append(email, state);
    const actions = document.createElement('div'); actions.className = 'account-actions';
    if (!account.receivesBookings) actions.append(accountButton('Use for new bookings', async () => {
      renderAccounts(await accountRequest('/api/google/accounts', 'PUT', { accountId: account.id }));
      accountMessage(`New bookings will go to ${account.email}.`);
    }));
    if (!demo) actions.append(accountButton('Reconnect', () => connectAccount(account.id)));
    const confirmation = document.createElement('div'); confirmation.className = 'account-confirm hidden';
    const explanation = document.createElement('p');
    explanation.textContent = accounts.length === 1 ? 'Disconnect your last account? New bookings will pause until you connect an account. Existing meetings stay unchanged.' : `Stop checking calendars for ${account.email}? Existing meetings stay unchanged.`;
    const confirmButton = accountButton('Confirm disconnect', async () => {
      renderAccounts(await accountRequest('/api/google/accounts', 'DELETE', { accountId: account.id }));
      accountMessage(`${account.email} disconnected. Existing meetings were kept.`);
      $('google-connect').focus();
    }, 'account-button danger');
    let disconnect;
    const cancel = accountButton('Cancel', () => { confirmation.classList.add('hidden'); disconnect.setAttribute('aria-expanded', 'false'); disconnect.focus(); });
    confirmation.append(explanation, confirmButton, cancel);
    disconnect = accountButton('Disconnect', () => {
      confirmation.classList.remove('hidden'); disconnect.setAttribute('aria-expanded', 'true'); cancel.focus();
    }, 'account-button danger');
    disconnect.setAttribute('aria-expanded', 'false');
    if (account.receivesBookings && accounts.length > 1) {
      disconnect.disabled = true;
      const hint = document.createElement('small'); hint.className = 'account-disconnect-hint'; hint.textContent = 'Choose another account for new bookings before disconnecting this one.'; details.append(hint);
    }
    actions.append(disconnect); row.append(details, actions, confirmation); list.append(row);
  }
}
$('google-connect').addEventListener('click', async () => {
  $('google-connect').disabled = true;
  try { await connectAccount(); } catch (error) { accountMessage(error.message, true); $('google-connect').disabled = false; }
});
try {
  renderAccounts(await request('/api/google/accounts'));
  const error = new URLSearchParams(window.location.search).get('connectionError');
  if (error) { accountMessage(error, true); window.history.replaceState(null, '', '/owner'); }
} catch (error) {
  $('google-accounts').setAttribute('aria-busy', 'false');
  $('google-accounts').textContent = 'Could not load Google accounts. Reload this page to try again.';
  accountMessage(error.message, true);
}
