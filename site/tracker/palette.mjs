// Match a contiguous phrase first, then allow skipped letters for abbreviations.
export function score(text, query) {
  const value = text.toLowerCase();
  const term = query.trim().toLowerCase();
  if (!term) return 0;
  if (value.startsWith(term)) return 4;
  if (value.split(/[^\p{L}\p{N}]+/u).some(word => word.startsWith(term))) return 3;
  if (value.includes(term)) return 2;
  let offset = 0;
  for (const letter of term) {
    const index = value.indexOf(letter, offset);
    if (index < 0) return 0;
    offset = index + letter.length;
  }
  return 1;
}

export function rankRoles(jobs, query) {
  return jobs.map(job => ({job, rank: Math.max(score(job.company, query), score(job.role, query),
    score(job.company + ' ' + job.role, query))}))
    .filter(item => item.rank > 0)
    .sort((a, b) => b.rank - a.rank || Number(!!b.job.starred) - Number(!!a.job.starred) || (b.job.updatedAt ?? '').localeCompare(a.job.updatedAt ?? ''))
    .slice(0, 20).map(item => item.job);
}
