import { byUpdated, daysBetween, isActionable, isClosed, staleHint, viewOf } from './board.mjs';

const progression = ['Not applied', 'Preparing', 'Referral requested', 'Referred', 'Applied',
  'Recruiter screen', 'Assessment', 'Interviewing', 'Awaiting decision', 'Offer', 'Accepted'];

export function shiftDay(day, days) {
  return new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);
}

export function todayGroups(jobs, today) {
  const open = jobs.filter(job => viewOf(job) === 'board' && !isClosed(job));
  const dated = open.filter(job => job.nextActionDate && isActionable(job.nextAction))
    .sort((a, b) => a.nextActionDate.localeCompare(b.nextActionDate) ||
      progression.indexOf(b.stage) - progression.indexOf(a.stage) || byUpdated(a, b));
  const through = shiftDay(today, 7);
  return {
    overdue: dated.filter(job => job.nextActionDate < today),
    today: dated.filter(job => job.nextActionDate === today),
    quiet: open.filter(job => staleHint(job, today))
      .map(job => ({job, days: daysBetween(job.appliedAt, today)}))
      .sort((a, b) => b.days - a.days || byUpdated(a.job, b.job)),
    upcoming: dated.filter(job => job.nextActionDate > today && job.nextActionDate <= through)
  };
}
