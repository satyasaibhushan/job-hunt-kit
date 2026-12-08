import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {jobId,save} from './wellfound.mjs';
import {trackerToday} from '../../../../server/tracker/model.mjs';
const exec=promisify(execFile);
export function applicationRecord(job,receipt){
  if(receipt.action!=='apply'||receipt.status!=='confirmed'||receipt.id!==job.id||!receipt.verifiedAt||!job.complete||!job.description)throw Error('Verified application and full JD required for tracker');
  const detail=job.detail;
  return {company:job.company,role:job.role,url:job.url,requisition:job.id,channel:'Wellfound',stage:'Applied',
    appliedAt:trackerToday(new Date(receipt.verifiedAt)),
    description:job.description,location:[...(detail.locationNames||[]),detail.remoteConfig?.kind||''].filter(Boolean).join(', '),
    companySummary:detail.startup?.highConcept||'',employmentType:detail.jobType||'',experience:detail.yearsExperienceMin==null?'':`${detail.yearsExperienceMin}+ years (source minimum)`,
    skills:(detail.skills||[]).map(s=>s.displayName).join(', '),pay:detail.compensation||'',checkedAt:job.detailCapturedAt.slice(0,10),
    postedAtText:job.cardText.match(/POSTED[^\n]*/)?.[0]||'',
    sourceNotes:receipt.confirmation?.method==='ashby' ? 'Application submitted on the employer’s Ashby form. Employer delivery has not been verified.' : receipt.confirmation?.heldApplication ? `Wellfound accepted the application and scheduled release at ${new Date(receipt.confirmation.heldApplication.releaseAt*1000).toISOString()}. Employer delivery has not been verified.` : 'Wellfound accepted the application. Employer delivery has not been verified.',
    sourceEvidence:JSON.stringify({source:'Wellfound',jobId:job.id,companyId:detail.startup.id,url:job.url,companyUrl:job.companyUrl,logoUrl:job.logoUrl,capturedAt:job.detailCapturedAt,appliedAt:receipt.verifiedAt,confirmation:receipt.confirmation})};
}
async function cli(...args){const {stdout}=await exec(process.execPath,['--env-file-if-exists=.env','scripts/tracker/cli.mjs',...args],{maxBuffer:50*1024*1024});return JSON.parse(stdout);}
export async function syncApplications(runDir,execute=false){
  const manifest=JSON.parse(await fs.readFile(path.join(runDir,'manifest.json')));
  const receipts=JSON.parse(await fs.readFile(path.join(runDir,'receipts.json')));
  const live=await cli('list');await save(path.join(runDir,'tracker-before-sync.json'),live);
  for(const receipt of receipts.filter(r=>r.action==='apply'&&r.status==='confirmed'&&!r.trackerVerifiedAt)){
    const job=manifest.jobs.find(j=>j.id===receipt.id);const data=applicationRecord(job,receipt);
    const existing=live.jobs.find(j=>{try{return jobId(j.url)===job.id}catch{return j.channel==='Wellfound'&&j.requisition===job.id}});
    if(!execute){console.log(JSON.stringify({id:job.id,trackerAction:existing?'update':'create',dryRun:true}));continue;}
    const commandPath=path.join(runDir,`tracker-command-${job.id}.json`);
    let command;
    try{command=JSON.parse(await fs.readFile(commandPath));}catch(error){
      if(error.code!=='ENOENT')throw error;
      receipt.trackerRequestId??=randomUUID();
      if(existing){const {job:current}=await cli('get',existing.id);command={action:'update',requestId:receipt.trackerRequestId,id:current.id,version:current.version,patch:{...data,sourceNotes:[current.sourceNotes,data.sourceNotes].filter(Boolean).join('\n'),sourceEvidence:JSON.stringify({prior:current.sourceEvidence,wellfound:JSON.parse(data.sourceEvidence)})}};}
      else command={action:'create',requestId:receipt.trackerRequestId,job:data};
      await save(commandPath,command);await save(path.join(runDir,'receipts.json'),receipts);
    }
    const result=await cli('command',commandPath);await save(path.join(runDir,`tracker-result-${job.id}.json`),result);
    const reread=await cli('get',result.job.id);await save(path.join(runDir,`tracker-verified-${job.id}.json`),reread);
    if(reread.job.stage!=='Applied'||reread.job.requisition!==job.id||reread.job.description!==job.description)throw Error(`Tracker reread mismatch ${job.id}`);
    receipt.trackerId=reread.job.id;receipt.trackerVerifiedAt=new Date().toISOString();await save(path.join(runDir,'receipts.json'),receipts);
    console.log(JSON.stringify({id:job.id,trackerVerified:true}));
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const [dir,flag]=process.argv.slice(2);if(!dir||flag&&!['--execute'].includes(flag))throw Error('Usage: sync.mjs RUN_DIR [--execute]');await syncApplications(dir,flag==='--execute');}
