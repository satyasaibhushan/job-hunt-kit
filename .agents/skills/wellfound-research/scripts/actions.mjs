import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {connect,save,hash,fetchDetail,identityText,validateDecision,validateCompanyHide,buildActionPlan} from './wellfound.mjs';
import {syncApplications} from './sync.mjs';
import {readProfileJson} from '../../../../server/profile.mjs';

const requirementsReason='Role requirements do not match my experience or location';
// The salary reason quotes the user's own floor to Wellfound, so it is sent only when profile.json sets targets.payFloor.
export function hideReason(reasons,env=process.env){
  const floor=readProfileJson('profile.json',env).targets?.payFloor;
  if(floor===null||floor===undefined||String(floor).trim()==='')return requirementsReason;
  if(!reasons.length||!reasons.every(r=>/salary|posted max|pay maximum|pay below/i.test(r)))return requirementsReason;
  const {currency='',unit=''}=readProfileJson('application-profile.json',env).compensation??{};
  return `Posted salary below my ${[currency,String(floor).trim(),unit].filter(part=>String(part).trim()).join(' ')} fixed minimum`;
}

export async function request(client,contract){
  const result=await client.evaluate(`(async()=>{const r=await fetch('/graphql',{method:'POST',credentials:'include',headers:{'content-type':'application/json','x-requested-with':'XMLHttpRequest','apollographql-client-name':'talent-web','x-apollo-operation-name':${JSON.stringify(contract.operationName)}},body:${JSON.stringify(JSON.stringify(contract))}});const text=await r.text();let data;try{data=JSON.parse(text)}catch{}return {status:r.status,data,challenge:/verify you are human|too many requests|<title>[^<]*(?:challenge|just a moment)/i.test(text)}})()`);
  if(result.status!==200||result.challenge||result.data?.errors?.length)throw Error(`Request stopped: HTTP ${result.status}, ${result.challenge?'challenge':JSON.stringify(result.data?.errors?.map(e=>e.message)||[])}`);
  return result.data.data;
}
export function assertIdentity(detail,job){
  if(!detail||String(detail.id)!==job.id||identityText(detail.title)!==identityText(job.role)||identityText(detail.startup.name)!==identityText(job.company)||String(detail.startup.id)!==String(job.detail.startup.id))throw Error(`Live job identity mismatch: ${job.id}`);
}
export async function readApplication(client,contract,job){
  if(contract.operationName!=='JobApplicationModal')throw Error('Observed application query required');
  const data=await request(client,{...contract,variables:{...contract.variables,jobListingId:job.id}});
  assertIdentity(data.jobListing,job);
  const {recruitingContact,currentUserQualificationReport,...listing}=data.jobListing;
  // Retain qualification failures, not candidate/contact records.
  return {jobListing:listing,qualification:currentUserQualificationReport,capturedAt:new Date().toISOString()};
}
export async function inspectApplications(client,dir){
  const manifest=JSON.parse(await fs.readFile(path.join(dir,'manifest.json'))),decisions=JSON.parse(await fs.readFile(path.join(dir,'decisions-draft.json'))),contract=JSON.parse(await fs.readFile(path.join(dir,'application-query-contract.json')));
  let applications={};try{applications=JSON.parse(await fs.readFile(path.join(dir,'applications.json')))}catch(e){if(e.code!=='ENOENT')throw e;}
  try{for(const job of manifest.jobs.filter(j=>decisions.find(d=>d.id===j.id)?.action==='apply')){
    if(applications[job.id])continue;
    validateDecision(job,decisions.find(d=>d.id===job.id));
    applications[job.id]=await readApplication(client,contract,job);
    await save(path.join(dir,'applications.json'),applications);
    if(Object.keys(applications).length%10===0)console.log(JSON.stringify({phase:'application-read',done:Object.keys(applications).length}));
    await new Promise(r=>setTimeout(r,180));
  }}finally{await save(path.join(dir,'applications.json'),applications);}
  return applications;
}

export function validateAnswers(listing,prepared){
  if(prepared.applicationFingerprint!==hash(listing))throw Error('Application questions changed');
  if(listing.offsiteListingUrl||listing.aiAssessmentRequired)throw Error('External application or assessment requires separate review');
  const answers=prepared.customQuestionAnswers||[];
  if(new Set(answers.map(a=>a.jobListingQuestionId)).size!==answers.length)throw Error('Duplicate answer');
  for(const a of answers){
    const q=listing.questions.find(q=>q.id===a.jobListingQuestionId);
    if(!q||(!a.answer&&!a.jobListingQuestionOptionId))throw Error('Unknown or empty answer');
    if(a.jobListingQuestionOptionId&&!q.options.some(o=>o.id===a.jobListingQuestionOptionId))throw Error('Invalid answer option');
  }
  for(const q of listing.questions.filter(q=>q.required))if(!answers.some(a=>a.jobListingQuestionId===q.id))throw Error('Required answer absent');
  if(listing.candidateNoteRequired&&!prepared.userNote?.trim())throw Error('Required note absent');
  if(listing.applicationQuestionSets.length&&!prepared.questionResponseSets)throw Error('ATS question set requires observed response contract');
  if(prepared.questionResponseSets&&!prepared.questionSetsReviewed)throw Error('ATS answers require review');
}
// Application status and qualification can change without changing the form contract.
export function formFingerprint(listing){
  return hash({id:listing.id,title:listing.title,startup:listing.startup,questions:listing.questions,applicationQuestionSets:listing.applicationQuestionSets,candidateNoteRequired:listing.candidateNoteRequired,offsiteListingUrl:listing.offsiteListingUrl,aiAssessmentRequired:listing.aiAssessmentRequired});
}
export async function hiddenCompanies(client,contract){
  if(contract.operationName!=='HiddenStartups')throw Error('Observed hidden-company read required');
  const data=await request(client,contract);
  const edges=data.currentUser?.jobSearchEnvironment?.hiddenStartups?.edges;
  if(!Array.isArray(edges))throw Error('Missing hidden-company read state');
  return new Map(edges.map(e=>[String(e.node.id),e.node]));
}
export async function runActions(client,dir,{execute=false,kind='all'}={}){
  const read=async file=>JSON.parse(await fs.readFile(path.join(dir,file)));
  const manifest=await read('manifest.json'),decisions=await read('decisions.json'),prepared=await read('prepared-applications.json');
  let receipts;try{receipts=await read('receipts.json')}catch(e){if(e.code!=='ENOENT')throw e;receipts=[];}
  const plan=buildActionPlan(manifest,decisions,receipts);
  if(!execute)return {dryRun:true,apply:plan.apply.length,hideCompanies:plan.hides.length,preservedHideRoles:plan.preservedHideRoles};
  const detailContract=await read('detail-contract.json'),appContract=await read('application-query-contract.json'),applyContract=await read('CreateJobApplication.json'),qualificationContract=await read('UpdateCandidateQualification.json'),hideContract=await read('HideStartup.json'),hiddenContract=await read('HiddenStartups.json');
  if(applyContract.operationName!=='CreateJobApplication'||qualificationContract.operationName!=='UpdateCandidateQualification'||hideContract.operationName!=='HideStartup')throw Error('Observed mutation contracts required');
  const checkpoint=()=>save(path.join(dir,'receipts.json'),receipts);
  const verifyHides=async()=>{const hidden=await hiddenCompanies(client,hiddenContract);for(const r of receipts.filter(r=>r.action==='hide'&&['uncertain','confirmed'].includes(r.status))){const company=hidden.get(r.companyId);if(company&&identityText(company.name)===identityText(r.company)){r.status='confirmed';r.verifiedAt=new Date().toISOString();r.confirmation={hiddenCompanyId:company.id};}}await checkpoint();return hidden;};
  let stopping=false;const stop=()=>{stopping=true;};process.on('SIGINT',stop);process.on('SIGTERM',stop);
  try{
    if(kind!=='hide')for(const id of plan.apply){
      if(stopping)break;
      const job=manifest.jobs.find(j=>j.id===id),decision=decisions.find(d=>d.id===id),p=prepared[id];
      const receipt={id,companyId:String(job.detail.startup.id),company:job.company,role:job.role,url:job.url,action:'apply',fingerprint:decision.fingerprint,reason:decision.reason,preparedAt:new Date().toISOString(),status:'prepared'};
      if(!p||p.blocker){receipts.push({...receipt,status:'blocked',blocker:p?.blocker||'No reviewed application answers'});await checkpoint();continue;}
      validateDecision(job,decision,receipts);
      const liveDetail=await fetchDetail(client,detailContract,job);
      if(!liveDetail||liveDetail.description!==job.detail.description){receipts.push({...receipt,status:'blocked',blocker:'Full JD changed since review'});await checkpoint();continue;}
      let live=await readApplication(client,appContract,job);
      if(live.jobListing.currentUserApplied){receipts.push({...receipt,status:'existing',blocker:'Already applied on live site'});await checkpoint();continue;}
      if(formFingerprint(live.jobListing)!==p.formFingerprint){receipts.push({...receipt,status:'blocked',blocker:'Application form changed since review'});await checkpoint();continue;}
      validateAnswers(live.jobListing,{...p,applicationFingerprint:hash(live.jobListing)});
      receipts.push(receipt);await checkpoint();
      const errors=live.qualification?.errors||[];
      if(errors.length){
        if(!p.relocation||errors.some(e=>!['LOCATION_MISMATCH','NEEDS_TO_RELOCATE'].includes(e))){receipt.status='blocked';receipt.blocker='Unresolved qualification: '+errors.join(', ');await checkpoint();continue;}
        if(!live.jobListing.locationTags.some(t=>t.id===p.relocation.id&&t.displayName===p.relocation.name)||p.relocation.approvedByUser!==true)throw Error('Relocation identity guard failed');
        receipt.qualificationIntent=p.relocation;receipt.status='uncertain';await checkpoint();
        try{await request(client,{...qualificationContract,variables:{input:{jobListingId:id,location:{action:'relocate_to',locationId:p.relocation.id}}}});}catch(error){
          if(!error.message.includes('HTTP 200, [\"Validation failed\"]'))throw error;
          live=await readApplication(client,appContract,job);
          receipt.status='blocked';receipt.blocker='Relocation qualification rejected by Wellfound: '+(live.qualification?.errors||[]).join(', ');await checkpoint();continue;
        }
        live=await readApplication(client,appContract,job);
        if(live.qualification?.errors?.length){receipt.status='blocked';receipt.blocker='Qualification remains: '+live.qualification.errors.join(', ');await checkpoint();continue;}
      }
      receipt.status='uncertain';receipt.attemptedAt=new Date().toISOString();await checkpoint();
      const payload={...applyContract,variables:{input:{...applyContract.variables.input,jobListingId:id,startupId:receipt.companyId,customQuestionAnswers:p.customQuestionAnswers||[],questionResponseSets:p.questionResponseSets||null,userNote:p.userNote||''}}};
      const result=await request(client,payload);
      if(String(result.jobListing?.id)!==id)throw Error('Application mutation identity mismatch');
      live=await readApplication(client,appContract,job);
      if(!live.jobListing.currentUserApplied)throw Error('Submission not confirmed; do not retry blindly');
      receipt.status='confirmed';receipt.verifiedAt=new Date().toISOString();receipt.confirmation={currentUserApplied:true,heldApplication:live.jobListing.currentUserHeldApplication};await checkpoint();
      try{await syncApplications(dir,true);}finally{receipts=await read('receipts.json');}
      console.log(JSON.stringify({phase:'apply',id,company:job.company,status:receipt.status}));await new Promise(r=>setTimeout(r,300));
    }
    if(kind!=='apply'){
      const hidden=await verifyHides();let count=0;
      for(const company of plan.hides){
        if(stopping)break;
        const jobs=validateCompanyHide(manifest,decisions,company.companyId),job=jobs[0];
        if(hidden.has(company.companyId))continue;
        const live=await fetchDetail(client,detailContract,job);
        if(!live||String(live.startup.id)!==company.companyId||live.description!==job.detail.description){receipts.push({...company,action:'hide',status:'blocked',blocker:'Live source identity or JD changed'});await checkpoint();continue;}
        const reasons=jobs.map(j=>decisions.find(d=>d.id===j.id).reason);
        const receipt={...company,action:'hide',status:'uncertain',reasons,fingerprints:jobs.map(hash),attemptedAt:new Date().toISOString()};receipts.push(receipt);await checkpoint();
        const reason=hideReason(reasons);
        await request(client,{...hideContract,variables:{input:{...hideContract.variables.input,jobListingIds:[],startupId:company.companyId,hideReason:reason.toLowerCase()}}});
        count++;if(count%10===0){await verifyHides();if(receipts.some(r=>r.action==='hide'&&r.status==='uncertain'))throw Error('Hidden-company read did not confirm every attempted hide; stop and inspect pagination');console.log(JSON.stringify({phase:'hide',processed:count,confirmed:receipts.filter(r=>r.action==='hide'&&r.status==='confirmed').length}));}
        await new Promise(r=>setTimeout(r,250));
      }
      await verifyHides();
    }
  }finally{process.off('SIGINT',stop);process.off('SIGTERM',stop);await checkpoint();}
  return {confirmedApplications:receipts.filter(r=>r.action==='apply'&&r.status==='confirmed').length,confirmedHides:receipts.filter(r=>r.action==='hide'&&r.status==='confirmed').length};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode='dry-run',dir,flag]=process.argv.slice(2);
  if(!dir||!path.isAbsolute(dir)||path.resolve(dir).startsWith(process.cwd()+path.sep)||!['dry-run','inspect','apply','hide','all'].includes(mode)||flag&&!['--execute'].includes(flag))throw Error('Usage: actions.mjs dry-run|inspect|apply|hide|all ABSOLUTE_RUN_DIR [--execute]');
  const {targetId}=JSON.parse(await fs.readFile(path.join(dir,'target.json')));const client=await connect(targetId);
  try{console.log(JSON.stringify(mode==='inspect'?{read:Object.keys(await inspectApplications(client,dir)).length}:await runActions(client,dir,{execute:flag==='--execute',kind:mode})));}finally{client.close();}
}
