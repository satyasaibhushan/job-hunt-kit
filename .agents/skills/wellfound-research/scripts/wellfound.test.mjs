import test from 'node:test';
import assert from 'node:assert/strict';
import {jobId,mergeCards,hash,validateDecision} from './wellfound.mjs';
const job={id:'123',url:'https://wellfound.com/jobs/123-backend',company:'Example',role:'Backend',description:'Full job description with requirements.',detailCapturedAt:'2026-11-06T00:00:00Z',complete:true};
const decision=()=>({id:job.id,fingerprint:hash(job),action:'apply',reason:'Supported backend work; pay overlaps floor.',referralReviewed:true,duplicateReviewed:true});
test('job IDs require the real origin and numeric path',()=>{assert.equal(jobId(job.url),'123');assert.throws(()=>jobId('https://other.example/jobs/123-backend'));assert.throws(()=>jobId('https://wellfound.com/jobs'));});
test('repeated promoted jobs collapse, conflicting identities stop the run',()=>{assert.equal(mergeCards([job],[job,job]).length,1);assert.throws(()=>mergeCards([job],[{...job,company:'Different'}]));});
test('full JD, captured evidence, reason and matching fingerprint are mandatory',()=>{assert.equal(validateDecision(job,decision()),true);for(const patch of [{description:''},{complete:false},{detailCapturedAt:''},{id:'321'},{role:'Changed'}])assert.throws(()=>validateDecision({...job,...patch},decision()));assert.throws(()=>validateDecision(job,{...decision(),reason:''}));assert.throws(()=>validateDecision(job,{...decision(),id:'321'}));});
test('referral holds and already-applied checks cannot be bypassed by a decision',()=>{for(const patch of [{referralReviewed:false},{duplicateReviewed:false},{held:true},{alreadyApplied:true}])assert.throws(()=>validateDecision(job,{...decision(),...patch}));});
test('confirmed and uncertain receipts block repeat writes',()=>{for(const status of ['confirmed','uncertain'])assert.throws(()=>validateDecision(job,decision(),[{id:job.id,status}]));assert.equal(validateDecision(job,decision(),[{id:'456',status:'confirmed'}]),true);});
import {inrMaximum,sameApplication,referralHold} from './screen.mjs';
test('salary parsing excludes equity, preserves unknown pay, and reads lakh and crore units',()=>{assert.equal(inrMaximum('₹12L – ₹18L • 0.5% – 1%'),1800000);assert.equal(inrMaximum('₹80L – ₹1.5Cr'),15000000);assert.equal(inrMaximum('$40k – $60k'),null);assert.equal(inrMaximum(''),null);});
test('same title alone does not establish an existing application',()=>{const r={...job,stage:'Applied',url:'https://example.org/role',description:''};assert.equal(sameApplication(job,r),false);assert.equal(sameApplication(job,{...r,url:job.url}),true);assert.equal(sameApplication(job,{...r,stage:'Not applied',url:job.url}),false);});
test('network holds are specific and do not match company-name substrings',()=>{const f={holds:{enabled:true,companies:[{name:'Globex',aliases:['Globex Corporation']}]},referrals:[{company:'Example'}]};assert.equal(referralHold('Example',f),'Example');assert.equal(referralHold('Globex Corporation',f),'Globex');assert.equal(referralHold('Globexian',f),null);assert.equal(referralHold('New Startup',f),null);});
import {validateManifest,validateCompanyHide,sanitizeDetail,identityText} from './wellfound.mjs';
test('list exhaustion and distinct IDs are required before actions',()=>{
  assert.throws(()=>validateManifest({jobs:[job]}));
  assert.throws(()=>validateManifest({listComplete:true,jobs:[job,job]}));
  assert.equal(validateManifest({listComplete:true,jobs:[job]}),true);
});
test('a company-wide hide cannot remove held, uncertain, or incompletely captured roles',()=>{
  const j={...job,companyMetadata:{id:'7'}};
  const other={...j,id:'124',url:'https://wellfound.com/jobs/124-other'};
  const m={listComplete:true,jobs:[j,other]};
  const d=m.jobs.map(j=>({id:j.id,fingerprint:hash(j),action:'hide',reason:'Pay below fixed floor'}));
  assert.equal(validateCompanyHide(m,d,'7').length,2);
  for(const action of ['hold','aside','apply','skip'])assert.throws(()=>validateCompanyHide(m,[d[0],{...d[1],action}],'7'));
  assert.throws(()=>validateCompanyHide(m,[d[0]],'7'));
  assert.throws(()=>validateCompanyHide({...m,jobs:[j,{...other,complete:false}]},d,'7'));
});
test('recruiter personal fields are removed while company and full JD remain',()=>{
  const d=sanitizeDetail({id:'123',description:'Full JD',recruitingContact:{name:'Private'},currentUserQualificationReport:{},startup:{id:'7',name:'Example',currentFounderRoles:[],jobListingsConnection:{}}});
  assert.deepEqual(d,{id:'123',description:'Full JD',startup:{id:'7',name:'Example'}});
  assert.equal(identityText('Senior  Backend\nEngineer'), 'Senior Backend Engineer');
});
import {applicationRecord} from './sync.mjs';
test('tracker records require a confirmed application, never a hide or uncertain attempt',()=>{
  const j={...job,detail:{startup:{id:'7'},skills:[]},cardText:''};
  const r={id:job.id,action:'apply',status:'confirmed',verifiedAt:'2026-11-06T00:00:00Z',confirmation:'Fresh currentUserApplied read'};
  assert.equal(applicationRecord(j,r).stage,'Applied');
  for(const patch of [{action:'hide'},{status:'uncertain'},{id:'456'},{verifiedAt:''}])assert.throws(()=>applicationRecord(j,{...r,...patch}));
});
import {fetchDetail} from './wellfound.mjs';
test('detail response identity and transport errors fail before any mutation',async()=>{
  const contract={operationName:'JobListingModalQuery',variables:{id:'123',slug:'backend'},extensions:{operationId:'observed'}};
  const detail={id:'123',title:'Backend',startup:{id:'7',name:'Example'},description:'Full JD'};
  const client=response=>({evaluate:async()=>response});
  assert.equal((await fetchDetail(client({status:200,data:{data:{jobListing:detail}}}),contract,job)).id,'123');
  for(const patch of [{id:'456'},{title:'Other role'},{startup:{name:'Different employer'}}])await assert.rejects(fetchDetail(client({status:200,data:{data:{jobListing:{...detail,...patch}}}}),contract,job));
  for(const response of [{status:429},{status:403},{status:200,challenge:true},{status:200,data:{errors:[{message:'Failure'}]}},{status:404}])await assert.rejects(fetchDetail(client(response),contract,job));
});
import {buildActionPlan} from './wellfound.mjs';
test('the whole snapshot must be reviewed, and partial company rejections never hide it',()=>{
  const j={...job,companyMetadata:{id:'7'}};
  const k={...j,id:'124',url:'https://wellfound.com/jobs/124-other'};
  const manifest={listComplete:true,jobs:[j,k]};
  const d=[{id:j.id,fingerprint:hash(j),action:'hide',reason:'Below floor'},{id:k.id,fingerprint:hash(k),action:'aside',reason:'Unresolved requirement'}];
  assert.throws(()=>buildActionPlan(manifest,[d[0]]));
  assert.throws(()=>buildActionPlan(manifest,[d[0],d[0]]));
  assert.throws(()=>buildActionPlan(manifest,[d[0],{...d[1],action:'review'}]));
  assert.deepEqual(buildActionPlan(manifest,d),{apply:[],hides:[],preservedHideRoles:1});
});
import {validateAnswers,formFingerprint,assertIdentity,request,hiddenCompanies} from './actions.mjs';
const listing={id:'123',title:'Backend',startup:{id:'7',name:'Example'},questions:[{id:'q1',kind:'SINGLE',required:true,options:[{id:'yes',option:'Yes'}]}],applicationQuestionSets:[],candidateNoteRequired:true,offsiteListingUrl:null,aiAssessmentRequired:false};
const answers=()=>({applicationFingerprint:hash(listing),customQuestionAnswers:[{jobListingQuestionId:'q1',answer:'',jobListingQuestionOptionId:'yes'}],userNote:'Reviewed note'});
test('missing required answers, unknown choices and changed questions stop submission',()=>{
  assert.doesNotThrow(()=>validateAnswers(listing,answers()));
  for(const patch of [{applicationFingerprint:'stale'},{customQuestionAnswers:[]},{customQuestionAnswers:[{jobListingQuestionId:'q1',jobListingQuestionOptionId:'invented'}]},{customQuestionAnswers:[...answers().customQuestionAnswers,...answers().customQuestionAnswers]},{userNote:''}])assert.throws(()=>validateAnswers(listing,{...answers(),...patch}));
  const external={...listing,offsiteListingUrl:'https://example.org/apply'};assert.throws(()=>validateAnswers(external,{...answers(),applicationFingerprint:hash(external)}));
});
test('form fingerprints ignore applied state but detect changed screening questions',()=>{
  assert.equal(formFingerprint(listing),formFingerprint({...listing,currentUserApplied:true}));
  assert.notEqual(formFingerprint(listing),formFingerprint({...listing,questions:[]}));
  assert.notEqual(formFingerprint(listing),formFingerprint({...listing,startup:{id:'8',name:'Example'}}));
});
test('fresh application identity includes company ID, title and job ID',()=>{
  const j={...job,detail:{startup:{id:'7'}}};assert.doesNotThrow(()=>assertIdentity(listing,j));
  for(const patch of [{id:'124'},{title:'Other'},{startup:{id:'8',name:'Example'}}])assert.throws(()=>assertIdentity({...listing,...patch},j));
});
test('rate limits and challenges stop after one request without rotation or retries',async()=>{
  for(const result of [{status:429},{status:403},{status:200,challenge:true},{status:200,data:{errors:[{message:'Validation failed'}]}}]){
    let calls=0;await assert.rejects(request({evaluate:async()=>{calls++;return result;}},{operationName:'ObservedQuery'}));assert.equal(calls,1);
  }
});
test('hide verification requires the authoritative hidden-company list',async()=>{
  const client={evaluate:async()=>({status:200,data:{data:{currentUser:{jobSearchEnvironment:{hiddenStartups:{edges:[{node:{id:'7',name:'Example'}}]}}}}}})};
  assert.equal((await hiddenCompanies(client,{operationName:'HiddenStartups'})).get('7').name,'Example');
  await assert.rejects(hiddenCompanies(client,{operationName:'HideStartup'}));
  await assert.rejects(hiddenCompanies({evaluate:async()=>({status:200,data:{data:{skipStartup:null}}})},{operationName:'HiddenStartups'}));
});

import {hideReason} from './actions.mjs';
import fsSync from 'node:fs';
import os from 'node:os';
import pathMod from 'node:path';
test('hide reason quotes the pay floor only when the profile sets one and every reason is pay-based',()=>{
  const dir=fsSync.mkdtempSync(pathMod.join(os.tmpdir(),'wellfound-floor-'));
  const write=(floor)=>{fsSync.writeFileSync(pathMod.join(dir,'profile.json'),JSON.stringify({targets:{payFloor:floor}}));fsSync.writeFileSync(pathMod.join(dir,'application-profile.json'),JSON.stringify({compensation:{currency:'USD',unit:'k/year'}}));};
  const env={PROFILE_DIR:dir};
  try{
    write(null);
    assert.equal(hideReason(['Posted salary maximum is below the floor'],env),'Role requirements do not match my experience or location');
    write(150);
    assert.equal(hideReason(['Posted salary maximum is below the floor'],env),'Posted salary below my USD 150 k/year fixed minimum');
    assert.equal(hideReason(['Posted salary maximum is below the floor','Needs 10+ years'],env),'Role requirements do not match my experience or location');
    assert.equal(hideReason([],env),'Role requirements do not match my experience or location');
  }finally{fsSync.rmSync(dir,{recursive:true,force:true});}
});
