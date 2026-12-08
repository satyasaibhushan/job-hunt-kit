import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {readProfileJson} from '../../../../server/profile.mjs';

export const identityText = value => value.trim().replace(/\s+/g, ' ');
export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function jobId(url) {
  const u = new URL(url, 'https://wellfound.com');
  if (u.origin !== 'https://wellfound.com') throw Error('Wrong job origin');
  const id = u.pathname.match(/^\/jobs\/(\d+)-/i)?.[1];
  if (!id) throw Error('Missing job ID');
  return id;
}
export function mergeCards(old, incoming) {
  const map = new Map(old.map(j => [j.id, j]));
  for (const j of incoming) {
    if (jobId(j.url) !== j.id || !j.role || !j.company) throw Error('Incomplete card identity');
    const prior = map.get(j.id);
    if (prior && (prior.company !== j.company || prior.role !== j.role)) throw Error(`Conflicting duplicate job ${j.id}: ${prior.company}/${prior.role} versus ${j.company}/${j.role}`);
    map.set(j.id, { ...j, ...prior });
  }
  return [...map.values()];
}
export function validateDecision(job, decision, receipts = []) {
  if (!job.description?.trim() || !job.detailCapturedAt || !job.complete) throw Error('Full JD required');
  if (jobId(job.url) !== job.id || decision.id !== job.id || decision.fingerprint !== hash(job)) throw Error('Manifest identity mismatch');
  if (!decision.reason?.trim() || !['apply','hide','hold','skip','aside'].includes(decision.action)) throw Error('Decision and reason required');
  if (receipts.some(r => r.id === job.id && ['confirmed','uncertain'].includes(r.status))) throw Error('Prior or uncertain write requires read-state reconciliation');
  if (decision.action === 'apply' && (!decision.referralReviewed || !decision.duplicateReviewed || decision.held || decision.alreadyApplied)) throw Error('Application guard failed');
  return true;
}
export async function save(file, value) {
  await fs.writeFile(file + '.tmp', JSON.stringify(value, null, 2), {mode:0o600});
  await fs.rename(file + '.tmp', file);
}
export async function connect(targetId, operations=['JobSearchResultsX','JobListingModalQuery'], endpoint=readProfileJson('profile.json').cdp?.wellfound ?? 'http://127.0.0.1:9222') {
  const base = new URL(endpoint);
  if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw Error('Use loopback HTTP CDP');
  if (!/^[A-F0-9]{32}$/.test(targetId)) throw Error('Explicit target ID required');
  // Attach only to the target created for this run. Never request the tab inventory.
  const socket = new WebSocket(`ws://${base.host}/devtools/page/${targetId}`);
  await new Promise((resolve,reject) => {socket.onopen=resolve;socket.onerror=reject;});
  let seq=0; const pending=new Map(), queries=new Map(), responses=[], headerNames=new Set(), publicHeaders={}, contracts=new Map();
  socket.onmessage = async e => {
    const data=JSON.parse(e.data);
    if(data.id){const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);data.error?p.reject(Error(data.error.message)):p.resolve(data.result);return;}
    if(data.method==='Network.requestWillBeSent'){
      const {request,requestId}=data.params;
      if(request.url==='https://wellfound.com/graphql' && request.postData){
        try {Object.keys(request.headers).forEach(name=>headerNames.add(name));for(const [name,value] of Object.entries(request.headers)){if(['x-requested-with','apollographql-client-name','x-apollo-operation-name'].includes(name.toLowerCase()))publicHeaders[name.toLowerCase()]=value;}const body=JSON.parse(request.postData);contracts.set(body.operationName,body);if(operations.includes('*')||operations.includes(body.operationName))queries.set(requestId,body);}catch{}
      }
    }
    if(data.method==='Network.loadingFinished' && queries.has(data.params.requestId)){
      const requestId=data.params.requestId, contract=queries.get(requestId); queries.delete(requestId);
      try{const r=await send('Network.getResponseBody',{requestId});responses.push({contract,data:JSON.parse(r.base64Encoded?Buffer.from(r.body,'base64').toString():r.body)});}catch{}
    }
  };
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error(`Timed out: ${method}`));},30000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);return r.result.value;};
  await send('Network.enable');
  const url=await evaluate('location.href');if(new URL(url).origin!=='https://wellfound.com')throw Error('Own tab left Wellfound');
  return {send,evaluate,responses,headerNames,publicHeaders,contracts,close:()=>socket.close()};
}
const cardsExpression = `(()=>[...document.querySelectorAll('a[href^="/jobs/"]')].filter(a=>a.pathname.split('/')[2]?.match(/^[0-9]+-/)).map(a=>{
  let group=a.parentElement;while(group&&!group.querySelector('a[href^="/company/"]'))group=group.parentElement;
  const companyLinks=group?[...group.querySelectorAll('a[href^="/company/"]')]:[];
  const names=companyLinks.map(x=>x.innerText.trim()).filter(Boolean).sort((a,b)=>a.length-b.length);
  return {id:a.pathname.split('/')[2].split('-')[0],url:a.href,role:a.innerText.split('\\n')[0],company:names[0]?.split('\\n')[0]||'',companyUrl:companyLinks[0]?.href||'',cardText:a.innerText,companyCardText:group?.innerText||'',logoUrl:group?.querySelector('img')?.src||'',capturedAt:new Date().toISOString()};
}))()`;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function captureList(client, runDir) {
  const file=path.join(runDir,'manifest.json');
  let manifest;try{manifest=JSON.parse(await fs.readFile(file));}catch{manifest={version:1,startedAt:new Date().toISOString(),jobs:[],pages:[],scope:{url:await client.evaluate('location.href'),text:await client.evaluate('document.body.innerText.slice(0,650)')}};}
  if(manifest.listComplete)return manifest;
  let unchanged=0;
  while(true){
    const body=await client.evaluate('document.body.innerText');
    if(/verify you are human|access denied|too many requests/i.test(body))throw Error('Site challenge or rate limit. Stop without retrying.');
    const before=manifest.jobs.length;
    manifest.jobs=mergeCards(manifest.jobs,await client.evaluate(cardsExpression));
    for(const response of client.responses.splice(0)){
      const result=response.data.data?.talent?.jobSearchResults;
      if(!result)continue;
      manifest.pages.push({page:response.contract.variables.filterConfigurationInput.page,hasNextPage:result.hasNextPage,capturedAt:new Date().toISOString()});
      manifest.searchContract=response.contract;
      for(const edge of result.startups.edges){const n=edge.node.promotedStartup??edge.node;if(!n.highlightedJobListings)continue;for(const card of n.highlightedJobListings){const j=manifest.jobs.find(j=>j.id===card.id);if(j){j.sourceCard=card;j.companyMetadata={id:n.startupId,name:n.name,slug:n.slug,companySize:n.companySize,highConcept:n.highConcept,locationTaggings:n.locationTaggings,logoUrl:n.logoUrl,badges:n.badges};}}}
      if(result.hasNextPage===false)manifest.listComplete=true;
    }
    await save(file,manifest);
    console.log(JSON.stringify({phase:'capture-list',jobs:manifest.jobs.length,pages:manifest.pages.length,complete:!!manifest.listComplete}));
    if(manifest.listComplete)break;
    unchanged=manifest.jobs.length===before?unchanged+1:0;
    if(unchanged>=5)throw Error('Search stopped growing without a confirmed final page; snapshot remains incomplete');
    await client.evaluate('window.scrollTo(0,document.documentElement.scrollHeight)');await pause(1600);
  }
  manifest.listCompletedAt=new Date().toISOString();await save(file,manifest);return manifest;
}
export function sanitizeDetail(detail) {
  const {recruitingContact,currentUserQualificationReport,startup,...publicDetail}=detail;
  const {currentFounderRoles,jobListingsConnection,...company}=startup;
  return {...publicDetail,startup:company};
}
export async function fetchDetail(client, contract, job) {
  if(contract.operationName!=='JobListingModalQuery'||jobId(job.url)!==job.id)throw Error('Invalid detail contract or identity');
  const slug=new URL(job.url).pathname.slice('/jobs/'.length+job.id.length+1);
  const body={...contract,variables:{...contract.variables,id:job.id,slug}};
  const response=await client.evaluate(`(async()=>{const r=await fetch('/graphql',{method:'POST',credentials:'include',headers:{'content-type':'application/json','x-requested-with':'XMLHttpRequest','apollographql-client-name':'talent-web','x-apollo-operation-name':'JobListingModalQuery'},body:${JSON.stringify(JSON.stringify(body))}});const text=await r.text();let data;try{data=JSON.parse(text)}catch{}return {status:r.status,data,challenge:/<title>[^<]*(?:challenge|just a moment)|verify you are human|too many requests/i.test(text)}})()`);
  if(response.status===429||response.challenge||[401,403].includes(response.status))throw Error(`Site access blocked (${response.status}); stop without retry`);
  if(response.status!==200||response.data?.errors?.length)throw Error(`Detail request failed (${response.status}): ${JSON.stringify(response.data?.errors?.map(e=>e.message))}`);
  const detail=response.data?.data?.jobListing;
  if(!detail) return null;
  if(String(detail.id)!==job.id||identityText(detail.title)!==identityText(job.role)||identityText(detail.startup.name)!==identityText(job.company))throw Error(`Detail identity mismatch: ${job.id}`);
  return sanitizeDetail(detail);
}
export async function captureDetails(client,runDir,manifest){
  const contract=JSON.parse(await fs.readFile(path.join(runDir,'detail-contract.json')));
  let captured=0,stopping=false;
  const stop=()=>{stopping=true;};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
  try {
    for(const job of manifest.jobs){
      if(stopping)throw Error('Capture interrupted; checkpoint saved');
      if(job.complete&&job.detail){job.detail=sanitizeDetail(job.detail);continue;}
      if(['Source returned no full description','Job no longer available'].includes(job.captureError))continue;
      const detail=await fetchDetail(client,contract,job);
      if(!detail){job.captureError='Job no longer available';job.attemptedAt=new Date().toISOString();continue;}
      job.detail=detail;
      job.description=detail.description?.trim()||await client.evaluate(`(()=>{const d=document.createElement('div');d.innerHTML=${JSON.stringify(detail.descriptionHtml||'')};return d.textContent})()`);
      if(!job.description){job.captureError='Source returned no full description';job.attemptedAt=new Date().toISOString();continue;}
      job.descriptionHtml=detail.descriptionHtml||'';job.detailCapturedAt=new Date().toISOString();job.complete=true;delete job.captureError;
      captured++;
      if(captured%10===0)await save(path.join(runDir,'manifest.json'),manifest);
      if(captured%50===0)console.log(JSON.stringify({phase:'capture-detail',done:manifest.jobs.filter(j=>j.complete).length,total:manifest.jobs.length}));
      await pause(180);
    }
  } finally {
    process.off('SIGINT',stop);process.off('SIGTERM',stop);
    manifest.detailsComplete=manifest.jobs.every(j=>j.complete);await save(path.join(runDir,'manifest.json'),manifest);
    console.log(JSON.stringify({phase:'capture-detail',done:manifest.jobs.filter(j=>j.complete).length,total:manifest.jobs.length,complete:manifest.detailsComplete}));
  }
}
async function main(){
  const [mode='capture',runDir]=process.argv.slice(2);
  if(!['capture','list','details','dry-run'].includes(mode)||!runDir)throw Error('Usage: wellfound.mjs capture|list|details|dry-run RUN_DIR');
  if(!path.isAbsolute(runDir)||path.resolve(runDir).startsWith(process.cwd()+path.sep))throw Error('Artifacts require an absolute directory outside the repository');
  await fs.mkdir(runDir,{recursive:true,mode:0o700});
  const {targetId}=JSON.parse(await fs.readFile(path.join(runDir,'target.json')));
  if(mode==='dry-run'){const m=JSON.parse(await fs.readFile(path.join(runDir,'manifest.json')));console.log(JSON.stringify({jobs:m.jobs.length,complete:m.detailsComplete??false,mutations:false}));return;}
  const client=await connect(targetId);
  try{const m=mode==='details'?JSON.parse(await fs.readFile(path.join(runDir,'manifest.json'))):await captureList(client,runDir);if(mode!=='list')await captureDetails(client,runDir,m);}finally{client.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});

export function validateManifest(manifest) {
  if(!manifest.listComplete||!Array.isArray(manifest.jobs)||!manifest.jobs.length)throw Error('Complete finite list snapshot required');
  const seen=new Set();
  for(const job of manifest.jobs){
    if(seen.has(job.id)||jobId(job.url)!==job.id||!job.company||!job.role)throw Error('Duplicate or incomplete manifest identity');
    seen.add(job.id);
  }
  return true;
}
export function validateCompanyHide(manifest, decisions, companyId) {
  validateManifest(manifest);
  if(!companyId)throw Error('Company ID required');
  const jobs=manifest.jobs.filter(j=>String(j.detail?.startup?.id??j.companyMetadata?.id)===String(companyId));
  if(!jobs.length)throw Error('Company absent from snapshot');
  for(const job of jobs){
    const decision=decisions.find(d=>d.id===job.id);
    if(!decision||decision.action!=='hide'||decision.held||decision.alreadyApplied)throw Error('Company has a preserved role');
    validateDecision(job,decision);
  }
  return jobs;
}
export function buildActionPlan(manifest,decisions,receipts=[]){
  validateManifest(manifest);
  if(decisions.length!==manifest.jobs.length||new Set(decisions.map(d=>d.id)).size!==decisions.length)throw Error('One decision per captured job required');
  const byId=new Map(decisions.map(d=>[d.id,d]));
  for(const job of manifest.jobs){
    const d=byId.get(job.id);
    if(!d||d.fingerprint!==hash(job)||!d.reason?.trim()||!['apply','hide','hold','skip','aside'].includes(d.action))throw Error('Missing, stale, or unfinished review');
    if(['apply','hide'].includes(d.action))validateDecision(job,d);
  }
  const applied=manifest.jobs.filter(j=>byId.get(j.id).action==='apply');
  const companies=new Set(manifest.jobs.filter(j=>byId.get(j.id).action==='hide').map(j=>String(j.detail?.startup?.id??j.companyMetadata?.id)));
  const hides=[];let preservedHideRoles=0;
  for(const id of companies){
    const roles=manifest.jobs.filter(j=>String(j.detail?.startup?.id??j.companyMetadata?.id)===id);
    if(roles.some(j=>byId.get(j.id).action!=='hide'||byId.get(j.id).held||byId.get(j.id).alreadyApplied)){preservedHideRoles+=roles.filter(j=>byId.get(j.id).action==='hide').length;continue;}
    validateCompanyHide(manifest,decisions,id);
    hides.push({companyId:id,company:roles[0].company,ids:roles.map(j=>j.id)});
  }
  return {apply:applied.filter(j=>!receipts.some(r=>r.id===j.id&&['confirmed','uncertain','blocked','existing'].includes(r.status))).map(j=>j.id),hides:hides.filter(h=>!receipts.some(r=>r.companyId===h.companyId&&r.action==='hide'&&['confirmed','uncertain','blocked'].includes(r.status))),preservedHideRoles};
}
