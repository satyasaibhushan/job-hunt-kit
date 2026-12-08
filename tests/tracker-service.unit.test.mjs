import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { tracker } from '../server/tracker/service.mjs';
import { openStore } from '../server/tracker/store.mjs';
import { importCsv, validatePatch, blankJob, viewJob, exportCsv, trackerToday } from '../server/tracker/model.mjs';
import { authorize, handle } from '../server/tracker/http.mjs';
import { scopeOf, slimTextFields, closeReasonLimit, slimRow } from '../server/tracker/scope.mjs';
import { intakeDiscoveries } from '../server/discover/intake.mjs';
process.env.PROFILE_DIR=path.join(import.meta.dirname,'fixtures/profile');
const dir=await mkdtemp(path.join(tmpdir(),'job-hunt-kit-service-test-'));
const store=openStore(path.join(dir,'jobs.json'));
const stored=async()=>JSON.parse(await readFile(store.file,'utf8'));
const service=tracker(store);
test.after(()=>rm(dir,{recursive:true,force:true}));
// A legacy spreadsheet export: tracker columns plus source-only columns the tracker must carry through untouched.
const sourceRows=Array.from({length:40},(_,i)=>({
 'Record ID':`legacy-${String(i).padStart(3,'0')}`,'Employer':`Fixture Co ${i}`,'Role':i%2?'Backend Engineer':'Full-stack Engineer',
 'Location / mode':i%3?'Bengaluru, India (Hybrid)':'Remote, India','Queue':i%4?'Next run':'Excluded',
 'Application stage (edit here)':'Not applied','Your notes (edit here)':'','Fit gaps / exclusion reason':i%4?'':'Outside the target level',
 'Collector score':String(50+i),'Collector notes':`Synthetic row ${i}, with a comma`
}));
const legacyCsv=stringify(sourceRows,{header:true});
const command=(action,data)=>({action,requestId:randomUUID(),...data});
test('imports every legacy source row without losing original fields; repeated import cannot overwrite edits',async()=>{
 const csv=legacyCsv;
 const source=parse(csv,{columns:true,skip_empty_lines:true});
 const input=command('import',{csv});
 assert.deepEqual(await service.mutate(input,'agent'),{imported:40,skipped:0});
 assert.deepEqual(await service.mutate(input,'agent'),{imported:40,skipped:0});
 const row=await service.detail(source[0]['Record ID']);
 assert.deepEqual(row.source,source[0]);
 const change=command('update',{id:row.job.id,version:row.job.version,patch:{notes:'User edit survives re-import',stage:'Preparing'}});
 await service.mutate(change,'browser');
 assert.deepEqual(await service.mutate(command('import',{csv}),'agent'),{imported:0,skipped:40});
 assert.equal((await service.detail(row.job.id)).job.notes,'User edit survives re-import');
 const exported=parse(await service.csv(),{columns:true});
 assert.equal(exported.length,40);
 const mapped=new Map(exported.map(r=>[r['Record ID'],r]));
 const editable=new Set(['Application stage (edit here)','Your notes (edit here)']);
 for(const original of source)for(const [key,value]of Object.entries(original))if(!editable.has(key))assert.equal(mapped.get(original['Record ID'])[key],value,`${original['Record ID']}: ${key}`);
 assert.equal(importCsv(await service.csv()).length,40);
});
test('list retains the complete editable role while source evidence remains available only in detail',async()=>{
 const {jobs,stages:listedStages}=await service.list();
 assert.equal(jobs.length,40);
 assert.ok(listedStages.includes('Preparing'));
 for(const job of [jobs[0],jobs.at(-1)]){
  const detail=await service.detail(job.id);
  assert.deepEqual(job,detail.job);
  assert.ok(Object.keys(detail.source).length>0);
  assert.equal(Object.hasOwn(job,'source'),false);
 }
 assert.ok(jobs.some(job=>job.notes==='User edit survives re-import'));
});
test('two writers cannot silently overwrite one another',async()=>{
 const created=await service.mutate(command('create',{job:{company:'Concurrency fixture',role:'Engineer'}}),'agent');
 const update=patch=>command('update',{id:created.job.id,version:1,patch});
 const results=await Promise.allSettled([service.mutate(update({notes:'First writer'}),'agent'),service.mutate(update({notes:'Second writer'}),'browser')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
 const saved=await service.detail(created.job.id);assert.equal(saved.job.version,2);assert.equal(saved.events.length,2);
});
test('concurrent retries create exactly one record and one event',async()=>{
 const input=command('create',{job:{company:'Retry fixture',role:'Engineer'}});
 const [a,b]=await Promise.all([service.mutate(input,'agent'),service.mutate(input,'agent')]);
 assert.equal(a.job.id,b.job.id);assert.equal((await service.detail(a.job.id)).events.length,1);
 await assert.rejects(service.mutate({...input,job:{company:'Different',role:'Engineer'}},'agent'),{status:409});
});
test('invalid mutations roll back and do not consume the retry ID',async()=>{
 const input=command('create',{job:{company:'Invalid fixture',role:'Engineer',url:'javascript:alert(1)'}});
 await assert.rejects(service.mutate(input,'agent'),{status:400});
 const fixed=await service.mutate({...input,job:{...input.job,url:'https://example.com/jobs/1'}},'agent');assert.equal(fixed.job.version,1);
 await assert.rejects(service.mutate(command('update',{id:fixed.job.id,version:1,patch:{nextActionDate:'2026-02-30'}}),'agent'),{status:400});
 assert.equal((await service.detail(fixed.job.id)).job.version,1);
});
test('validation rejects unknown fields, invalid statuses and missing actions',()=>{
 for(const patch of [{stage:'sent automatically'},{nextActionDate:'2026-10-22'},{unknown:'value'},{shortlisted:'true'},...['true','false',1,0,null,undefined,{},[]].map(starred=>({starred}))])assert.throws(()=>validatePatch(patch,{...blankJob(),company:'Test',role:'Engineer'}));
});
test('historical rows and CSVs default to unstarred; boolean snapshots round-trip',()=>{
 const historical={company:'Historical',role:'Engineer',stage:'Not applied',shortlisted:true,archived:false};
 assert.equal(blankJob().starred,false);
 assert.equal(viewJob({id:'old',data:historical,version:1}).starred,false);
 assert.equal(validatePatch({notes:'Edit'},historical).starred,false);
 const oldCsv='Record ID,Employer,Role,Queue\nold,Historical,Engineer,Priority actions\n';
 assert.equal(importCsv(oldCsv)[0].data.starred,false);
 assert.equal(importCsv(oldCsv)[0].data.shortlisted,true);
 const snapshots=[{id:'old',data:historical,source:{},version:1},...Array.from({length:8},(_,i)=>({id:`bool-${i}`,data:{...blankJob(),company:'Boolean fixture',role:'Engineer',shortlisted:!!(i&1),archived:!!(i&2),starred:!!(i&4)},version:1}))];
 const csv=exportCsv(snapshots), rows=parse(csv,{columns:true});
 assert.equal(rows[0].Starred,'false');
 for(const row of rows)for(const field of ['Shortlisted','Archived','Starred'])assert.ok(['true','false'].includes(row[field]));
 assert.deepEqual(importCsv(csv).map(row=>row.data),snapshots.map(row=>({...blankJob(),...row.data})));
 assert.throws(()=>importCsv('Record ID,Employer,Role,Starred\nbad,Test,Engineer,yes\n'),/Starred must be true or false/);
});
test('stars persist through shared updates, retries, conflicts, imports and unrelated form saves',async()=>{
 const {job}=await service.mutate(command('create',{job:{company:'Star fixture',role:'Engineer'}}),'agent');
 assert.equal(job.starred,false);
 const star=command('update',{id:job.id,version:1,patch:{starred:true}});
 const saved=await service.mutate(star,'agent');
 assert.deepEqual(await service.mutate(star,'agent'),JSON.parse(JSON.stringify(saved)));
 assert.equal(saved.job.starred,true);assert.equal(saved.job.version,2);
 assert.equal(saved.job.shortlisted,false);assert.equal(saved.job.stage,'Not applied');
 const raw=(await stored()).jobs.find(row=>row.id===job.id);
 assert.equal(raw.data.starred,true);
 const detail=await service.detail(job.id);
 assert.equal(detail.job.starred,true);assert.equal(detail.events.length,2);
 assert.deepEqual(detail.events[0].changes.fields,{starred:{before:false,after:true}});
 assert.equal((await service.list()).jobs.find(row=>row.id===job.id).starred,true);
 await assert.rejects(service.mutate(command('update',{id:job.id,version:1,patch:{starred:false}}),'browser'),{status:409});
 await assert.rejects(service.mutate(command('update',{id:job.id,version:2,patch:{starred:'false'}}),'agent'),{status:400});
 const edited=await service.mutate(command('update',{id:job.id,version:2,patch:{notes:'Form edit',shortlisted:true}}),'browser');
 assert.equal(edited.job.starred,true);assert.equal(edited.job.version,3);
 const exported=await service.csv();
 assert.equal(importCsv(exported).find(row=>row.id===job.id).data.starred,true);
 await service.mutate(command('import',{csv:exported}),'agent');
 assert.equal((await service.detail(job.id)).job.version,3);
 const unstarred=await service.mutate(command('update',{id:job.id,version:3,patch:{starred:false}}),'browser');
 assert.equal(unstarred.job.starred,false);assert.equal(unstarred.job.shortlisted,true);
 assert.equal(unstarred.job.stage,'Not applied');assert.equal(unstarred.job.version,4);
 // Exercise an actual stored row from before the field existed, without a migration.
 await store.transaction(state=>{delete state.jobs.find(row=>row.id===job.id).data.starred;});
 assert.equal((await service.detail(job.id)).job.starred,false);
 assert.equal((await service.list()).jobs.find(row=>row.id===job.id).starred,false);
 assert.equal(importCsv(await service.csv()).find(row=>row.id===job.id).data.starred,false);
 const legacy=await service.mutate(command('update',{id:job.id,version:4,patch:{starred:true}}),'agent');
 assert.equal(legacy.job.starred,true);assert.equal(legacy.job.version,5);
});
test('HTTP boundary only accepts same-origin loopback requests',()=>{
 const req={method:'POST',headers:{host:'localhost:4317',origin:'http://localhost:4317','x-tracker-client':'browser','sec-fetch-site':'same-origin'}};
 assert.doesNotThrow(()=>authorize(req));
 assert.doesNotThrow(()=>authorize({...req,headers:{...req.headers,host:'127.0.0.1:5000',origin:'http://127.0.0.1:5000'}},{localPort:5000}));
 assert.throws(()=>authorize({...req,headers:{...req.headers,host:'tracker.example.com',origin:'https://tracker.example.com'}}),{status:403});
 assert.throws(()=>authorize({...req,headers:{...req.headers,origin:'https://evil.example'}}),{status:403});
 assert.throws(()=>authorize({...req,headers:{...req.headers,'sec-fetch-site':'cross-site'}}),{status:403});
 assert.throws(()=>authorize({...req,headers:{host:req.headers.host}}),{status:403});
});
test('slim views split pipeline and research exactly as the browser views do, with research counts',async()=>{
 const {jobs:all}=await service.list();
 const pipelineView=await service.view('pipeline');
 const researchView=await service.view('research');
 assert.equal(pipelineView.jobs.length+researchView.jobs.length,all.length);
 const full=new Map(all.map(job=>[job.id,job]));
 for(const [rows,scope] of [[pipelineView.jobs,'pipeline'],[researchView.jobs,'research']])for(const row of rows){
  assert.equal(scopeOf(full.get(row.id)),scope,row.id);
  assert.equal(row.slim,true);
  for(const field of ['description','requirements','skills','notes','sourceNotes','sourceEvidence','timeline'])assert.equal(Object.hasOwn(row,field),false,field);
  assert.equal(row.experience, full.get(row.id).experience.slice(0, 80));
  for(const field of slimTextFields)assert.equal(row[field],full.get(row.id)[field]??'',`${row.id}: ${field}`);
  assert.equal(row.version,full.get(row.id).version);
 }
 assert.equal(pipelineView.research.total,researchView.jobs.length);
 const queues={};for(const job of researchView.jobs)queues[job.queue]=(queues[job.queue]??0)+1;
 assert.deepEqual(pipelineView.research.queues,queues);
 assert.equal(Object.hasOwn(researchView,'research'),false);
 const order=pipelineView.jobs.map(job=>Date.parse(job.updatedAt));
 assert.deepEqual(order,[...order].sort((a,b)=>b-a),'newest first');
 await assert.rejects(service.view('everything'),{status:400});
});
test('slim screening exposes bounded verdicts and only the discovery metadata Research needs',async()=>{
 const first=await service.mutate(command('create',{job:{company:'Fit fixture',role:'Backend Engineer',location:'Pune',experience:'0-100 years',queue:'Discovered',checkedAt:'2026-11-19',skills:'Go, Terraform',requirements:'Kafka',description:'x'.repeat(12000)+' Java Kotlin'}}),'agent');
 const second=await service.mutate(command('create',{job:{company:'Duplicate fixture',role:'Backend Engineer',queue:'Possible duplicate',sourceNotes:`Possible duplicate of ${first.job.id} (company 0.98, title 0.98). Review before applying.\nCaptured metadata.`}}),'agent');
 const {jobs}=await service.view('research');
 const row=jobs.find(job=>job.id===first.job.id);
 const duplicate=jobs.find(job=>job.id===second.job.id);
 assert.deepEqual(row.fit,{verdict:'strong',matched:3,total:3,firstFail:null});
 assert.equal(row.checkedAt,'2026-11-19');
 assert.equal(duplicate.duplicateOf,first.job.id);
 assert.equal(Object.hasOwn(duplicate,'sourceNotes'),false);
 assert.match((await service.detail(first.job.id)).job.description,/Java Kotlin$/);
});
test('slim Research exposes bounded imported exclusion reasons only for excluded records', async () => {
 const reason = 'Outside the target location. '.repeat(23);
 const csv = `Record ID,Employer,Role,Queue,Fit gaps / exclusion reason,collector exclusion reasons\nexcluded-reason,Reason fixture,Engineer,Excluded,${reason},Fallback\nexcluded-fallback,Fallback fixture,Engineer,Excluded,,Outside the target level\ninbox-source,Inbox fixture,Engineer,,Hidden source,\n`;
 await service.mutate(command('import', {csv}), 'agent');
 const {jobs} = await service.view('research');
 const rows = new Map(jobs.map(job => [job.id, job]));
 assert.equal(rows.get('excluded-reason').exclusionReason, reason.slice(0, 600));
 assert.equal(rows.get('excluded-fallback').exclusionReason, 'Outside the target level');
 assert.equal(Object.hasOwn(rows.get('inbox-source'), 'exclusionReason'), false);
 assert.equal((await service.detail('excluded-reason')).source['Fit gaps / exclusion reason'].trim(), reason.trim());
});
test('slim views summarise the timeline and cut long close reasons without changing them',async()=>{
 const created=await service.mutate(command('create',{job:{company:'Slim fixture',role:'Engineer',stage:'Rejected',closeReason:'x'.repeat(closeReasonLimit+5),timeline:[{date:'2026-11-02',kind:'rejected',title:'Rejection email'},{date:'2026-11-01',kind:'applied',title:'Applied'}]}}),'agent');
 const row=(await service.view('pipeline')).jobs.find(job=>job.id===created.job.id);
 assert.equal(row.closeReason.length,closeReasonLimit);assert.equal(row.closeReasonTruncated,true);
 assert.equal(row.timelineCount,2);
 assert.deepEqual(row.timelineLast,{date:'2026-11-02',kind:'rejected',title:'Rejection email'});
 assert.equal((await service.detail(created.job.id)).job.closeReason.length,closeReasonLimit+5);
 const plain=await service.mutate(command('create',{job:{company:'No timeline',role:'Engineer',shortlisted:true}}),'agent');
 const plainRow=(await service.view('pipeline')).jobs.find(job=>job.id===plain.job.id);
 assert.equal(plainRow.timelineCount,0);assert.equal(plainRow.timelineLast,null);assert.equal(plainRow.closeReasonTruncated,false);
});
test('timeline writes replace the array, need the current version and read back sorted in CSV',async()=>{
 const created=await service.mutate(command('create',{job:{company:'Timeline fixture',role:'Engineer'}}),'agent');
 const first={date:'2026-11-03',kind:'message-in',title:'Recruiter replied'};
 const saved=await service.mutate(command('update',{id:created.job.id,version:1,patch:{timeline:[first]}}),'agent');
 assert.deepEqual(saved.job.timeline,[first]);
 await assert.rejects(service.mutate(command('update',{id:created.job.id,version:1,patch:{timeline:[]}}),'agent'),{status:409});
 const earlier={date:'2026-11-01',kind:'applied',title:'Applied'};
 const both=await service.mutate(command('update',{id:created.job.id,version:2,patch:{timeline:[first,earlier]}}),'agent');
 assert.deepEqual(both.job.timeline,[earlier,first]);
 const events=(await service.detail(created.job.id)).events;
 assert.ok(events.some(event=>event.changes?.fields?.timeline));
 const exported=importCsv(await service.csv()).find(row=>row.id===created.job.id);
 assert.deepEqual(exported.data.timeline,[earlier,first]);
});
test('a browser stage move stores the application date and timeline in the same update', async () => {
 const {job} = await service.mutate(command('create', {job: {company: 'Stage move fixture', role: 'Engineer'}}), 'agent');
 const today = trackerToday();
 await service.mutate(command('update', {id: job.id, version: job.version, patch: {stage: 'Applied'}}), 'browser');
 const saved = await service.detail(job.id);
 const applied = {date: today, kind: 'applied', title: 'Applied', source: 'Stage moved in the tracker'};
 assert.equal(saved.job.appliedAt, today);
 assert.deepEqual(saved.job.timeline, [applied]);
 assert.equal(saved.events[0].changes.fields.appliedAt.after, today);
 assert.deepEqual(saved.events[0].changes.fields.timeline.after, [applied]);
});

test('agent row imports are validated, idempotent and store posting text only in job data', async () => {
 const row = {id: 'discovery-import-fixture', data: {company: 'Import fixture', role: 'Engineer', stage: 'Applied', description: 'Original full posting', requirements: 'Python'}};
 const input = command('import-rows', {rows: [row]});
 await assert.rejects(service.mutate(input, 'browser'), {status: 403});
 await assert.rejects(service.mutate({...input, rows: [row, {id: 'invalid-row', data: {...row.data, typo: ''}}]}, 'agent'), /Unknown field: typo/);
 await assert.rejects(service.detail(row.id), {status: 404});
 const result = {imported: 1, skipped: 0};
 assert.deepEqual(await service.mutate(input, 'agent'), result);
 assert.deepEqual(await service.mutate(input, 'agent'), result);
 await assert.rejects(service.mutate({...input, rows: [{...row, id: 'different'}]}, 'agent'), {status: 409});
 const detail = await service.detail(row.id);
 assert.equal(detail.job.description, row.data.description);
 assert.equal(detail.job.requirements, row.data.requirements);
 assert.equal(detail.job.appliedAt, '');
 assert.deepEqual(detail.job.timeline, []);
 assert.deepEqual(detail.source, {});
 assert.deepEqual(detail.events.map(({actor, changes}) => ({actor, changes})), [{actor: 'agent', changes: {action: 'import'}}]);
 await service.mutate(command('update', {id: row.id, version: 1, patch: {description: 'Existing edit'}}), 'browser');
 assert.deepEqual(await service.mutate(command('import-rows', {rows: [row]}), 'agent'), {imported: 0, skipped: 1});
 assert.equal((await service.detail(row.id)).job.description, 'Existing edit');
});

test('the HTTP endpoint rejects direct row imports before calling the service', async () => {
 const req = {method: 'POST', url: '/api/tracker', body: command('import-rows', {rows: []}), headers: {
  host: 'localhost:4317', origin: 'http://localhost:4317', 'x-tracker-client': 'browser', 'content-type': 'application/json'
 }};
 const res = {setHeader() {}, end(value) { this.value = JSON.parse(value); }};
 let called = false;
 await handle(req, res, {mutate() { called = true; }});
 assert.equal(res.statusCode, 403);
 assert.equal(called, false);
});

test('large discoveries import in UTF-8-sized chunks and report each independent outcome', async () => {
 const description = '🌱'.repeat(50000);
 const postings = Array.from({length: 32}, (_, i) => ({board: 'naukri', postingId: `fixture-${i}`,
  company: 'Discovery fixture', role: 'Cloud Engineer', location: 'India', url: '', queue: 'Discovered', description}));
 postings[16].url = 'invalid';
 const result = await intakeDiscoveries(store, {postings, boards: []}, {write: true});
 assert.deepEqual(result.chunks.map(({rows}) => rows), [14, 14, 4]);
 assert.equal(result.chunks[0].imported, 14);
 assert.match(result.chunks[1].error, /complete http or https job URL/);
 assert.equal(result.chunks[2].imported, 4);
 assert.equal(new Set(result.chunks.map(chunk => chunk.requestId)).size, 3);
 assert.ok(result.chunks.every(({bytes}) => bytes < 3000000));
 assert.deepEqual(result.summary, {imported: 18, skippedExisting: 0});
 assert.deepEqual((await service.detail('JS-naukri-fixture-0')).source, {});
 await assert.rejects(service.detail('JS-naukri-fixture-15'), {status: 404});
 postings[16].url = '';
 const retried = await intakeDiscoveries(store, {postings, boards: []}, {write: true});
 assert.deepEqual(retried.summary, {imported: 14, skippedExisting: 18});
 assert.equal((await service.detail('JS-naukri-fixture-16')).job.description, description);
});

test('discovery retries an uncertain commit with the same request ID', async () => {
 let commits = 0;
 // The first write lands on disk but the caller sees an error, as if the process lost the result.
 const interrupted = {...store, async transaction(fn) {
  const result = await store.transaction(fn);
  if (++commits === 1) throw new Error('Commit response lost');
  return result;
 }};
 const posting = {board: 'linkedin', postingId: 'li-uncertain', company: 'Commit fixture', role: 'UI Engineer', url: ''};
 const result = await intakeDiscoveries(interrupted, {postings: [posting], boards: []}, {write: true});
 assert.equal(commits, 2);
 assert.deepEqual(result.summary, {imported: 1, skippedExisting: 0});
 const {events} = await service.detail('JS-linkedin-li-uncertain');
 assert.equal(events.length, 1);
 const savedRequests = (await stored()).events.filter(event => event.job_id === 'JS-linkedin-li-uncertain').map(event => event.request_id);
 assert.deepEqual(savedRequests, [result.chunks[0].requestId]);
});

test('slim rows only carry fit inputs for Research, pre-application and Archive rows', async () => {
 const cases = [
  ['research', {stage: 'Not applied'}, true], ['saved', {stage: 'Not applied', shortlisted: true}, true],
  ['prep', {stage: 'Preparing'}, true], ['request', {stage: 'Referral requested'}, true],
  ['referral', {stage: 'Referred'}, true], ['applied', {stage: 'Applied'}, false],
  ['assessment', {stage: 'Assessment'}, false], ['rejected', {stage: 'Rejected'}, false],
  ['archive', {stage: 'Applied', archived: true}, true], ['withdrawn', {stage: 'Withdrawn'}, false]
 ];
 const ids = [];
 for (const [label, job] of cases) {
  const {job: created} = await service.mutate(command('create', {job: {company: 'Projection fixture', role: label, description: 'Python', ...job}}), 'agent');
  ids.push(created.id);
 }
 const rows = (await stored()).jobs.filter(row => ids.includes(row.id)).map(slimRow);
 const pipeline = await service.view('pipeline');
 const research = await service.view('research');
 const byId = new Map([...pipeline.jobs, ...research.jobs].map(job => [job.id, job]));
 for (const [index, [label, , expected]] of cases.entries()) {
  const id = ids[index];
  const raw = rows.find(row => row.id === id);
  assert.equal(raw.fit_inputs?.description ?? null, expected ? 'Python' : null, label);
  assert.equal(Object.hasOwn(byId.get(id), 'fit'), expected, label);
 }
});

test('watch intake inserts only new rows and exposes route metadata in Research without exposing source evidence', async () => {
 const evidence = (id, applyRoute) => JSON.stringify({board: 'hn', id, applyRoute, applyUrl: 'https://jobs.lever.co/fixture/42'});
 const original = {company: 'Watcher duplicate fixture', role: 'Backend Engineer', location: 'Bengaluru', archived: true};
 await service.mutate(command('create', {job: original}), 'agent');
 const base = {board: 'hn', role: 'Backend Engineer', location: 'Bengaluru', queue: 'Discovered'};
 const postings = [
  {...base, postingId: '8001', company: original.company, url: 'https://news.ycombinator.com/item?id=8001', sourceEvidence: evidence('8001', 'ats:lever')},
  {...base, postingId: '8002', company: 'Watcher new fixture', url: 'https://news.ycombinator.com/item?id=8002', sourceEvidence: evidence('8002', 'ats:lever')}
 ];
 const result = await intakeDiscoveries(store, {postings, boards: []}, {write: true, importPossibleDuplicates: false});
 assert.deepEqual(result.rows.map(row => row.status), ['possible duplicate', 'new']);
 assert.equal(result.summary.imported, 1);
 const job = (await service.view('research')).jobs.find(row => row.id === 'JS-hn-8002');
 assert.equal(job.applyRoute, 'ats:lever');
 assert.equal(job.queue, 'Discovered');
 assert.equal(Object.hasOwn(job, 'sourceEvidence'), false);
 const detail = await service.detail(job.id);
 assert.equal(JSON.parse(detail.job.sourceEvidence).applyUrl, 'https://jobs.lever.co/fixture/42');
 assert.equal(detail.job.stage, 'Not applied');
 assert.deepEqual(detail.job.timeline, []);
 const replay = await intakeDiscoveries(store, {postings, boards: []}, {write: true, importPossibleDuplicates: false});
 assert.deepEqual(replay.rows.map(row => row.status), ['possible duplicate', 'exact match']);
 assert.deepEqual(replay.summary, {imported: 0, skippedExisting: 1});
 await assert.rejects(service.detail('JS-hn-8001'), {status: 404});
});

test('a verified undo restores the timeline and server-stamped dates without adding legacy milestones', async () => {
 const id = 'undo-legacy';
 await service.mutate(command('import-rows', {rows:[{id, data:{company:'Undo fixture', role:'Engineer', stage:'Applied'}}]}), 'agent');
 const original = (await service.detail(id)).job;
 assert.deepEqual(original.timeline, []);
 const action = command('update', {id, version:original.version, patch:{
  stage:'Interviewing', lastContactAt:'2026-11-20', nextAction:'Attend panel', nextActionDate:'2026-11-30',
  timeline:[{date:'2026-11-20', kind:'interview', title:'Scheduled panel'}]
 }});
 const {job:advanced} = await service.mutate(action, 'browser');
 assert.ok(advanced.advancedAt);
 const inverse = command('update', {id, version:advanced.version, undoOf:action.requestId, patch:{
  stage:'Applied', advancedAt:'', lastContactAt:'', nextAction:'', nextActionDate:'', timeline:[]
 }});
 await assert.rejects(service.mutate({...inverse, patch:{...inverse.patch, company:'Other'}}, 'browser'), {status:409});
 const undone = await service.mutate(inverse, 'browser');
 assert.equal(undone.job.appliedAt, '');
 assert.equal(undone.job.advancedAt, '');
 assert.equal(undone.job.stage, 'Applied');
 assert.deepEqual(undone.job.timeline, []);
 assert.deepEqual(await service.mutate(inverse, 'browser'), JSON.parse(JSON.stringify(undone)));
 const {job:starred} = await service.mutate(command('update', {id, version:undone.job.version, patch:{starred:true}}), 'browser');
 assert.equal(+new Date(starred.updatedAt), +new Date(undone.job.updatedAt));
 await assert.rejects(service.mutate({...inverse, requestId:command('update').requestId}, 'browser'), {status:409});
});

test('the slim rejection keeps its closure kind after later timeline notes', async () => {
 const {job} = await service.mutate(command('create', {job:{company:'No reply fixture',role:'Engineer',stage:'Rejected',
  closedAt:'2026-11-19',closedFrom:'Applied',timeline:[
   {date:'2026-11-19',kind:'closed',title:'Closed after no response'},
   {date:'2026-11-20',kind:'note',title:'Rechecked the posting'}
  ]}}), 'browser');
 const row = (await service.view('pipeline')).jobs.find(item => item.id === job.id);
 assert.equal(row.timelineLast.kind,'note');
 assert.equal(row.closureKind,'closed');
});
