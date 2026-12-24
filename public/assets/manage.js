const $ = id => document.getElementById(id);
const italian = document.documentElement.lang === 'it';
const locale = italian ? 'it-IT' : 'en-US';
const pick = pair => pair[italian ? 1 : 0];
const strings = {
  meeting: ['Meeting with Jaack', 'Incontro con Jaack'],
  cancelledTitle: ['Meeting cancelled', 'Incontro annullato'],
  cancelledDetail: ['This meeting is no longer scheduled.', 'Questo incontro non è più in programma.'],
  minutes: ['minutes', 'minuti'],
  started: ['This meeting has already started. Please contact Jaack for changes.', "L'incontro è già iniziato. Per modifiche contatta Jaack."],
  chooseDate: ['Choose a date to see available times.', 'Scegli una data per vedere gli orari liberi.'],
  checking: ['Checking all calendars…', 'Sto controllando tutti i calendari…'],
  noTimes: ['No available times on this date. Choose another date.', "Nessun orario libero in questa data. Scegline un'altra."],
  newTime: ['New time: ', 'Nuovo orario: '],
  cancelling: ['Cancelling your meeting…', "Sto annullando l'incontro…"],
  updating: ['Checking and updating your meeting…', "Sto controllando e aggiornando l'incontro…"],
  cancelled: ['Your meeting is cancelled. A cancellation notice has been requested for the attendees.', "L'incontro è annullato. È stato richiesto l'invio dell'avviso ai partecipanti."],
  updated: ['Your meeting has been updated. The calendar invitation reflects the new time.', "L'incontro è aggiornato. L'invito in calendario riporta il nuovo orario."],
  openTitle: ['Open your invitation link', 'Apri il link del tuo invito'],
  openHelp: ['Use the cancel or reschedule link in your calendar invitation to manage your meeting.', "Per gestire l'incontro usa il link per annullare o spostare che trovi nell'invito."],
  unavailableTitle: ['Meeting unavailable', 'Incontro non disponibile'],
  demo: ['Demo preview · no calendar emails sent', 'Anteprima demo · nessuna email di calendario inviata'],
  site: ['Site', 'Sito'],
};
const text = key => pick(strings[key]);
// The server sends a stable code beside its English text; only the code is shown.
const errors = {
  generic: ['Could not update this meeting. Please try again.', "Non sono riuscito ad aggiornare l'incontro. Riprova."],
  calendar_unavailable: ['The calendar cannot be checked right now. Please try again later.', 'In questo momento non riesco a controllare il calendario. Riprova più tardi.'],
  invalid_request: ['That request was not valid. Reload the page and try again.', 'La richiesta non è valida. Ricarica la pagina e riprova.'],
  slot_unavailable: ['That time is no longer available. Choose another time.', "Quell'orario non è più disponibile. Scegline un altro."],
  contact_jaack: ['This needs a manual check. Please contact Jaack.', 'Serve un controllo manuale. Contatta Jaack.'],
  link_invalid: ['This meeting link is invalid. Open the link from your calendar invitation.', "Il link non è valido. Apri il link dall'invito in calendario."],
  link_unavailable: ['This meeting link is no longer available. Please contact Jaack.', 'Questo link non è più disponibile. Contatta Jaack.'],
  meeting_cancelled: ['This meeting has been cancelled.', 'Questo incontro è stato annullato.'],
  meeting_started: strings.started,
  change_pending: ['An earlier change is awaiting confirmation. Use Retry to finish it.', 'Una modifica precedente è in attesa di conferma. Usa Riprova per completarla.'],
  meeting_changed: ['This meeting changed. Reload it before trying again.', "L'incontro è cambiato. Ricarica la pagina prima di riprovare."],
  keep_length: ['Keep the original meeting length when rescheduling.', "Spostando l'incontro la durata resta la stessa."],
  verify_failed: ['Unable to verify this meeting. Please try again.', "Non riesco a verificare l'incontro. Riprova."],
  change_refused: ['The calendar could not accept this change. Reload and try again, or contact Jaack.', 'Il calendario non ha accettato la modifica. Ricarica e riprova, o contatta Jaack.'],
  change_unconfirmed: ['The change could not be confirmed. Reload this page and use Retry; your request has been saved.', 'Non sono riuscito a confermare la modifica. Ricarica la pagina e usa Riprova: la richiesta è salvata.'],
  rate_limited: ['Too many requests. Please try again later.', 'Troppe richieste. Riprova più tardi.'],
  service_unavailable: ['Booking is temporarily unavailable. Please try again.', 'Il servizio non è disponibile al momento. Riprova.'],
};
const errorText = code => pick(errors[Object.hasOwn(errors, code) ? code : 'generic']);
const clock = () => italian ? {hour:'2-digit',minute:'2-digit',hourCycle:'h23'} : {hour:'numeric',minute:'2-digit'};
for (const element of document.querySelectorAll('[data-manage-label]')) element.setAttribute('aria-label', text(element.getAttribute('data-manage-label')));
const fragment = new URLSearchParams(window.location.hash.slice(1));
const token = fragment.get('token');
const initialAction = fragment.get('action');
let booking, choice, generation = 0, changing = false;
let timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const supported = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC', 'Europe/Rome'];
for (const zone of [...new Set([timezone, 'UTC', ...supported])].sort()) {
  const option = document.createElement('option'); option.value = zone; option.textContent = zone.replaceAll('_', ' '); option.selected = zone === timezone; $('manage-timezone').append(option);
}
function dateKey(value) { return new Intl.DateTimeFormat('en-CA', {timeZone: timezone, year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date(value)); }
function dateTime(value) { return new Intl.DateTimeFormat(locale, {timeZone: timezone, weekday:'long', month:'long', day:'numeric', ...clock(), timeZoneName:'short'}).format(new Date(value)); }
function status(text = '', error = false) { $('manage-status').textContent = text; $('manage-status').className = `status${error ? ' error' : ''}${text ? '' : ' hidden'}`; }
async function request(action, body = {}) {
  let data, ok = false;
  try {
    const response = await fetch(`/api/booking/${action}`, {method:'POST',headers:{'Content-Type':'application/json','X-Jev-Booking':'1'},body:JSON.stringify({...body,token})});
    ok = response.ok; data = await response.json();
  } catch { ok = false; }
  if (!ok || !data) throw new Error(errorText(data?.code));
  return data;
}
function render() {
  $('meeting-heading').textContent = booking.meetingTitle || text('meeting');
  $('meeting-summary').replaceChildren();
  const title = document.createElement('strong'); title.textContent = booking.status === 'cancelled' ? text('cancelledTitle') : dateTime(booking.start);
  const detail = document.createElement('span'); detail.textContent = booking.status === 'cancelled' ? text('cancelledDetail') : `${(Date.parse(booking.end)-Date.parse(booking.start))/60000} ${text('minutes')} · Google Meet`;
  $('meeting-summary').append(title,detail);
  $('manage-actions').classList.toggle('hidden', !booking.canChange || Boolean(booking.pendingAction));
  $('pending-change').classList.toggle('hidden', !booking.pendingAction);
  $('cancel-confirmation').classList.add('hidden'); $('reschedule-panel').classList.add('hidden');
  if (!booking.canChange && booking.status !== 'cancelled') status(text('started'));
}
async function load() { booking = await request('view'); render(); }
async function loadSlots() {
  const current = ++generation;
  choice = null; $('confirm-reschedule').disabled = true; $('new-time-summary').textContent = '';
  if (!$('new-date').value) { $('new-slots').textContent = text('chooseDate'); return; }
  $('new-slots').textContent = text('checking');
  try {
    const data = await request('slots', {date:$('new-date').value,viewerTimeZone:timezone});
    if (current !== generation) return;
    $('new-slots').replaceChildren();
    if (!data.candidates.length) { $('new-slots').textContent = text('noTimes'); return; }
    for (const slot of data.candidates) {
      const button = document.createElement('button'); button.type='button'; button.className='account-button';
      button.textContent = new Intl.DateTimeFormat(locale,{timeZone:timezone,...clock()}).format(new Date(slot.start));
      button.setAttribute('aria-pressed','false');
      button.addEventListener('click',()=>{
        choice=slot; for(const other of $('new-slots').querySelectorAll('button')) { other.classList.remove('selected');other.setAttribute('aria-pressed','false'); }
        button.classList.add('selected');button.setAttribute('aria-pressed','true');
        $('new-time-summary').textContent = `${text('newTime')}${dateTime(slot.start)}`; $('confirm-reschedule').disabled=false;
      });
      $('new-slots').append(button);
    }
  } catch(error) { if (current === generation) $('new-slots').textContent=error.message; }
}
function showReschedule() {
  status(); $('cancel-confirmation').classList.add('hidden'); $('reschedule-panel').classList.remove('hidden');
  $('new-date').min=dateKey(Date.now());
  $('new-date').value=dateKey(booking.start); $('new-date').focus(); loadSlots();
}
function showCancel() { status(); ++generation; $('reschedule-panel').classList.add('hidden'); $('cancel-confirmation').classList.remove('hidden'); $('keep-meeting').focus(); }
async function change(action, extra = {}) {
  if (changing) return; changing = true; ++generation;
  const buttons = [...document.querySelectorAll('button')]; buttons.forEach(button=>button.disabled=true);
  status(text(action === 'cancel' ? 'cancelling' : 'updating'));
  try {
    booking = await request('change',{action,revision:booking.revision,...extra}); render();
    status(text(booking.status === 'cancelled' ? 'cancelled' : 'updated'));
  } catch(error) {
    const message=error.message; try { await load(); } catch { /* Preserve the original actionable error. */ } status(message,true);
  } finally { changing=false; buttons.forEach(button=>button.disabled=false);$('confirm-reschedule').disabled=true;choice=null; }
}
$('show-reschedule').addEventListener('click',showReschedule);
$('show-cancel').addEventListener('click',showCancel);
$('keep-meeting').addEventListener('click',()=>{ $('cancel-confirmation').classList.add('hidden');$('show-cancel').focus(); });
$('confirm-cancel').addEventListener('click',()=>change('cancel'));
$('retry-change').addEventListener('click',()=>change('retry'));
$('confirm-reschedule').addEventListener('click',()=>{ if(choice) change('reschedule',{...choice,date:$('new-date').value,viewerTimeZone:timezone}); });
$('new-date').addEventListener('change',loadSlots);
$('manage-timezone').addEventListener('change',()=>{ timezone=$('manage-timezone').value; $('new-date').min=dateKey(Date.now()); loadSlots(); });
if (!token) { $('meeting-heading').textContent=text('openTitle');status(text('openHelp'),true); }
else {
  try { await load(); if (booking.canChange && !booking.pendingAction) { if(initialAction==='cancel') showCancel();else if(initialAction==='reschedule') showReschedule(); } }
  catch(error) { $('meeting-heading').textContent=text('unavailableTitle');status(error.message,true); }
}
fetch('/api/config').then(response=>response.json()).then(config=>{ if(config.demo) $('management-demo').textContent=text('demo'); }).catch(()=>{});
