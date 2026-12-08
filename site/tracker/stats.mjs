import { flowRows, furthestStage, hasHeardBack, pipeline } from './board.mjs';

const interviewStages = ['Interviewing', ...flowRows.slice(2).flatMap(row => row.stages)];
const reachedInterview = job => interviewStages.includes(furthestStage(job));

export function funnelStats(applications) {
  const summary = pipeline(applications);
  return {
    ...summary,
    interviews: applications.filter(reachedInterview).length,
    contactedAtApplied: applications.filter(job => job.stage === 'Applied' && job.lastContactAt).length
  };
}

export function sourceYield(applications) {
  const groups = new Map();
  for (const job of applications) {
    const channel = job.channel?.trim() ?? '';
    const key = channel.toLowerCase();
    if (!groups.has(key)) groups.set(key, {channel: channel || 'Not recorded', sent: 0, heardBack: 0, interviews: 0});
    const group = groups.get(key);
    group.sent++;
    if (hasHeardBack(job)) group.heardBack++;
    if (reachedInterview(job)) group.interviews++;
  }
  return [...groups.values()]
    .sort((a, b) => b.sent - a.sent || a.channel.localeCompare(b.channel))
    .map(group => ({...group, replyRate: group.sent >= 5 ? group.heardBack / group.sent : null}));
}
