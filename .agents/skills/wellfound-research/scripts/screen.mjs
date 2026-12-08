import {jobId} from './wellfound.mjs';
import {companyFence,loadFences} from '../../job-board-shared/holds.mjs';
export const normalized = value => (value??'').toLowerCase().replace(/[^a-z0-9]/g,'');
export function inrMaximum(text){
  const salary=(text??'').split('•')[0];
  const values=[...salary.matchAll(/₹\s*([\d,.]+)\s*(L|Cr|k)?/g)].map(([,v,unit])=>Number(v.replaceAll(',',''))*({L:100000,Cr:1e7,k:1000}[unit]??1));
  return values.length?Math.max(...values):null;
}
// Held companies and active referral contacts come from the opt-in profile fences.
export function referralHold(company,fences=loadFences()){
  return companyFence(company,fences)?.company??null;
}
export function sameApplication(job,record){
  if(!record.appliedAt&&!['Applied','Recruiter screen','Assessment','Interviewing','Awaiting decision','Offer','Accepted','Rejected','Withdrawn'].includes(record.stage))return false;
  try{if(jobId(record.url)===job.id)return true;}catch{}
  if(record.channel==='Wellfound'&&record.requisition===job.id)return true;
  // Cross-source identity needs company, role, and full-description agreement, not title similarity.
  if(normalized(job.company)!==normalized(record.company)||normalized(job.role)!==normalized(record.role))return false;
  const a=normalized(job.description),b=normalized(record.description);
  return a.length>200&&b.length>200&&(a===b||a.includes(b)||b.includes(a));
}
