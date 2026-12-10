import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { SecretBox } from '../reference/lib/store.js';
import { BookingLinks } from '../reference/lib/booking-management.js';
import { AddressSelectionCodec } from '../reference/lib/address-search.js';
import * as scheduling from '../reference/lib/scheduling.js';
import * as workload from '../reference/lib/workload.js';
import { writeFileSync } from 'node:fs';
const cases=[];
function add(operation,input,expected){cases.push({operation,input,expected});}
function addArrangement(contract,input,expected){cases.push({operation:'arrangeWorkloadSlots',contract,input,expected});}
const zones=['Europe/Rome','America/New_York','Asia/Tokyo','Australia/Sydney','Pacific/Auckland','Asia/Kathmandu','Asia/Kolkata','Pacific/Chatham','UTC'];
const days=['2030-03-09','2030-03-10','2030-03-11','2030-03-30','2030-03-31','2030-04-01','2030-10-26','2030-10-27','2030-10-28','2030-11-02','2030-11-03','2030-11-04'];
for(const zone of zones)for(const day of days){
 for(const hour of [0,2,9,18,24])add('zonedEpoch',{day,hour,zone},scheduling.zonedEpoch(day,hour,zone));
 for(const durationMinutes of [15,30,60,90])for(const bufferMinutes of [0,10,30]){
  const a=scheduling.zonedEpoch(day,10,zone),b=scheduling.zonedEpoch(day,12,zone);
  const busy=[{start:new Date(a).toISOString(),end:new Date(b).toISOString()},{start:new Date(scheduling.zonedEpoch(day,23,zone)).toISOString(),end:new Date(scheduling.zonedEpoch(day,24,zone)).toISOString()}];
  const input={day,zone,hours:{start:9,end:18},durationMinutes,bufferMinutes,busy,limit:96,notBefore:scheduling.zonedEpoch(day,9.5,zone)};
  const expected=scheduling.generateCandidates(input);add('generateCandidates',input,expected);
  for(const slot of expected.slice(0,3))add('hardConstraint',{...slot,busy,bufferMinutes},scheduling.hardConstraint({...slot,busy,bufferMinutes}));
 }
}
const rules=workload.normalizeProjectRules(workload.DEFAULT_PROJECT_RULES);
for(let pattern=0;pattern<32;pattern++){
 const day='2030-10-07',zone='Europe/Rome',hours={start:9,end:18},busy=[],events=[];
 for(let n=0;n<7;n++){
  const d=scheduling.shiftDay(day,n),start=new Date(scheduling.zonedEpoch(d,9+(pattern+n)%5,zone)).toISOString(),end=new Date(scheduling.zonedEpoch(d,11+(pattern+n)%5,zone)).toISOString();
  busy.push({start,end});if(n%2===0)busy.push({start:new Date(Date.parse(start)+30*60000).toISOString(),end});
  events.push({start,end,summary:['Team1 [meeting]','Redbridge call','THICC [focus]','Jaack Website deep work','Team1 [deadline]','Unassigned'][ (pattern+n)%6 ],calendarId:'fixture',calendarName:'fixture'});
 }
 const input={day,zone,hours,busy,events,rules,learning:{baselineBusyMinutes:135,typicalProjectMinutes:{'Team1 Italy':120}},weekBusy:busy,weekEvents:events};
 const candidates=scheduling.generateCandidates({...input,durationMinutes:30,bufferMinutes:10,limit:96});input.candidates=candidates;
 add('dayWorkload',input,workload.dayWorkload(input));
 // #7 superseded Node's arrangeWorkloadSlots heuristics, not the other workload oracles.
 // Each weekday has 120/540 booked minutes (9 points rounded), at most 5 more
 // for a call or deadline, and no switches or travel. All are light, and at
 // most two weekdays score below Monday, so Monday gets one default slot.
 // Focus keeps the first edge; otherwise the slot 10 min after the busy block
 // beats any earlier slot (the half-hour grid leaves 30 min before the block).
 const focus = pattern%6 === 2 || pattern%6 === 3;
 const start = focus ? candidates[0].start : new Date(Date.parse(busy[0].end)+10*60000).toISOString();
 const end = new Date(Date.parse(start)+30*60000).toISOString();
 addArrangement(`#7 default Monday slot, pattern ${pattern}`,input,[{start,end}]);
 add('weeklyDatePreference',input,workload.weeklyDatePreference(input));
 const rank={candidates,zone,busy,meetingDay:true,feedback:[{start:candidates[0]?.start||busy[0].start,outcome:'confirmed'},{start:busy[1].start,outcome:'cancelled'}]};add('rankCandidateSlots',rank,workload.rankCandidateSlots(rank));
 const learning={...input,startDay:day,days:28};const learned=workload.learnWorkload(learning);delete learned.updatedAt;add('learnWorkload',learning,learned);
 const alert={...input,days:Array.from({length:5},(_,n)=>scheduling.shiftDay(day,n))};add('weeklyWorkloadAlert',alert,workload.weeklyWorkloadAlert(alert));
}
// Published #7 contract (CONTRACT.md / 220d214): check full ordered slot arrays
// from hand-picked examples, not Rust output or a port of its scoring logic.
{
 const monday = '2030-10-07';
 const date = offset => scheduling.shiftDay(monday,offset);
 const at = (day,time) => `${day}T${time}:00.000Z`;
 const fixture = (offset,overrides={}) => {
  const day = date(offset);
  const candidates = ['09','10','11','12','13'].map(hour => ({start:at(day,`${hour}:00`),end:at(day,`${hour}:30`)}));
  return {day,zone:'UTC',hours:{start:9,end:18},busy:[],events:[],rules,candidates,...overrides};
 };
 const check = (name,input,...indices) => addArrangement(`#7 ${name}`,input,indices.map(index=>input.candidates[index]));
 const normal = {mode:'normal'}, heavy = {mode:'heavy'};
 check('normal mode offers four light-day slots',fixture(0,{loadMode:normal}),0,1,2,3);
 check('540 off-calendar minutes score 40 and offer two in normal mode',fixture(0,{loadMode:normal,offCalendarLoad:{byDate:{[monday]:540}}}),0,1);
 for(let offset=0;offset<5;offset++){
  check(`default 1/day and 3/week, weekday ${offset}`,fixture(offset),...(offset<3?[0]:[]));
  check(`heavy 2/day and 6/week, weekday ${offset}`,fixture(offset,{loadMode:heavy}),...(offset<3?[0,1]:[]));
 }
 const weekContext = {
  offCalendarLoad:{byDate:{[monday]:135}}, // Monday scores 10, the other days score 0.
  weekBookings:[{start:at(date(3),'09:00'),status:'pending'},{start:at(date(4),'09:00'),status:'confirmed'},{start:at(date(2),'09:00'),status:'cancelled'}]
 };
 for(let offset=0;offset<5;offset++){
  check(`one remaining slot goes to the earliest lightest day, weekday ${offset}`,fixture(offset,weekContext),...(offset===1?[0]:[]));
 }
 const event = {summary:'Team1 [meeting]',start:at(monday,'15:00'),end:at(monday,'17:00'),inPerson:true};
 const normalDay = {loadMode:normal};
 check('in-person work closes a day',fixture(0,{...normalDay,events:[event]}));
 check('virtual location does not close a day',fixture(0,{...normalDay,events:[{...event,location:'Zoom'}]}),0,1,2,3);
 check('training does not close a day',fixture(0,{...normalDay,events:[{...event,calendarName:'Training'}]}),0,1,2,3);
 check('work entirely outside hours does not close a day',fixture(0,{...normalDay,events:[{...event,start:at(monday,'18:00'),end:at(monday,'19:00')}]}),0,1,2,3);
 const focus = {...event,summary:'THICC [focus]',inPerson:false};
 check('heavy mode retains both focus edges with weekly capacity available',fixture(0,{loadMode:{mode:'heavy',tiers:{heavy:{maxPerWeek:10}}},events:[focus],busy:[focus]}),0,4);
}
// Reusing compiled workload matchers must preserve keyword boundaries and priority.
for (const summary of ['Project CALL','Project call-back','Project callback','Project calligraphy','Project sync','Project async','Project 1:1','Project meeting','Project meetings','Project [focus] call','Project [deadline] meeting','Project focus block']) {
 const input={day:'2030-10-07',zone:'Europe/Rome',hours:{start:9,end:18},busy:[],events:[{summary,start:'2030-10-07T08:00:00Z',end:'2030-10-07T09:00:00Z'}],rules:[{name:'Project',type:'focus',keywords:['Project'],calendarIds:[]}]};
 add('dayWorkload',input,workload.dayWorkload(input));
}
const secret='synthetic-cross-language-secret',plaintext=JSON.stringify({refresh_token:'synthetic-token',scope:'synthetic'}),ciphertext=new SecretBox(secret).encrypt(plaintext);
add('decrypt',{secret,ciphertext},plaintext);
const links=new BookingLinks({secret,publicOrigin:'https://example.test'});add('managementToken',{secret,key:'synthetic-booking-key'},links.token('synthetic-booking-key'));add('managementKey',{secret,token:links.token('synthetic-booking-key')},'synthetic-booking-key');
const address=new AddressSelectionCodec(secret),selection={providerId:'N:42',text:'Test Street 1, Rome, Italy',latitude:41.9,longitude:12.5};const token=address.encode(selection);add('addressDecode',{secret,token},address.decode(token));
const child=spawnSync(new URL('../target/debug/jev-calendar',import.meta.url).pathname,['--evaluate'],{input:cases.map(({operation,input})=>JSON.stringify({operation,input})).join('\n')+'\n',encoding:'utf8',maxBuffer:64*1024*1024});
assert.equal(child.status,0,child.stderr);const actual=child.stdout.trim().split('\n').map(line=>JSON.parse(line));assert.equal(actual.length,cases.length);
for(let i=0;i<cases.length;i++){try{assert.deepEqual(actual[i],cases[i].expected)}catch(e){writeFileSync(new URL('../evidence/differential-failure.json',import.meta.url),JSON.stringify({case:i,...cases[i],actual:actual[i]},null,2));throw new Error(`Case ${i} ${cases[i].operation}${cases[i].contract ? ` (${cases[i].contract})` : ''}: ${e.message}`)}}
const encrypted=spawnSync(new URL('../target/debug/jev-calendar',import.meta.url).pathname,['--evaluate'],{input:JSON.stringify({operation:'encrypt',input:{secret,plaintext}})+'\n',encoding:'utf8'});assert.equal(encrypted.status,0,encrypted.stderr);assert.equal(new SecretBox(secret).decrypt(JSON.parse(encrypted.stdout)),plaintext);
const contractChecks=cases.filter(({contract})=>contract).length,nodeRustComparisons=cases.length-contractChecks;
writeFileSync(new URL('../evidence/differential-result.json',import.meta.url),JSON.stringify({cases:cases.length,pass:cases.length,nodeRustComparisons,contractChecks,crypto:'bidirectional',zones,days},null,2)+'\n');
console.log(`${nodeRustComparisons} Node/Rust comparisons and ${contractChecks} workload contract checks passed; encrypted tokens verified in both directions`);
