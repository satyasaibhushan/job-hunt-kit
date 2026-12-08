import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {connect,save} from './wellfound.mjs';
import {readApplication} from './actions.mjs';
const exec=promisify(execFile), dir=process.argv[2];
if(!dir)throw Error('run directory required');
const read=async f=>JSON.parse(await fs.readFile(path.join(dir,f)));
const cli=async(...args)=>JSON.parse((await exec(process.execPath,['--env-file-if-exists=.env','scripts/tracker/cli.mjs',...args],{maxBuffer:50*1024*1024})).stdout);
const receipts=await read('receipts.json'),manifest=await read('manifest.json'),contract=await read('application-query-contract.json'),target=await read('target.json'),client=await connect(target.targetId);
try{for(const receipt of receipts.filter(r=>r.action==='apply'&&r.status==='confirmed'&&r.trackerVerifiedAt&&!r.holdTrackerVerifiedAt&&r.confirmation?.method!=='ashby')){
 const job=manifest.jobs.find(j=>j.id===receipt.id),live=await readApplication(client,contract,job);
 if(!live.jobListing.currentUserApplied)throw Error(`Applied state missing for ${job.id}`);
 const observedAt=new Date().toISOString(),held=live.jobListing.currentUserHeldApplication;
 receipt.holdObservation={observedAt,heldApplication:held};await save(path.join(dir,'receipts.json'),receipts);
 const current=(await cli('get',receipt.trackerId)).job;
 const scheduled=receipt.confirmation?.heldApplication?.releaseAt;
 const note=held?`Wellfound accepted the application. Platform release is pending${scheduled?' until '+new Date(scheduled*1000).toISOString():''}. Employer delivery has not been verified.`:'Wellfound accepted the application and its platform hold cleared. Employer delivery has not been verified.';
 const commandPath=path.join(dir,`tracker-hold-command-${job.id}.json`);let command;
 try{command=JSON.parse(await fs.readFile(commandPath));}catch(e){if(e.code!=='ENOENT')throw e;command={action:'update',requestId:randomUUID(),id:current.id,version:current.version,patch:{sourceNotes:note,sourceEvidence:JSON.stringify({prior:current.sourceEvidence,wellfoundHold:{submittedAt:receipt.verifiedAt,scheduledReleaseAt:scheduled?new Date(scheduled*1000).toISOString():null,observedAt,heldApplication:held}})}};await save(commandPath,command);}
 const result=await cli('command',commandPath),verified=(await cli('get',result.job.id)).job;
 if(verified.sourceNotes!==command.patch.sourceNotes||verified.sourceEvidence!==command.patch.sourceEvidence)throw Error(`Tracker hold reread mismatch ${job.id}`);
 receipt.holdTrackerVerifiedAt=new Date().toISOString();await save(path.join(dir,'receipts.json'),receipts);
 console.log(JSON.stringify({id:job.id,holdCleared:!held,trackerVerified:true}));
}}finally{client.close();}
