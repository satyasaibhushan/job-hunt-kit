const atsHosts = {
  greenhouse: ['greenhouse.io'], lever: ['lever.co'], ashby: ['ashbyhq.com'],
  smartrecruiters: ['smartrecruiters.com'], workday: ['myworkdayjobs.com', 'workdayjobs.com', 'myworkdaysite.com']
};
const boardHosts = {
  yc: ['workatastartup.com'], goodfit: ['jobs.goodfit.so'], indeed: ['indeed.com', 'indeed.co.in'],
  naukri: ['naukri.com'], linkedin: ['linkedin.com'], instahyre: ['instahyre.com'], cutshort: ['cutshort.io'],
  hirist: ['hirist.com', 'hirist.tech'], wellfound: ['wellfound.com', 'angel.co']
};

function hostOn(host, domains) {
  return domains.some(domain => host === domain || host.endsWith(`.${domain}`));
}

export function detectApplyRoute(value) {
  const applyUrl = typeof value === 'string' ? value.trim() : '';
  const unknown = {applyRoute: 'unknown', applyUrl: ''};
  if (applyUrl.length > 4000 || /[\u0000-\u0020\u007f]/.test(applyUrl)) return unknown;
  const result = applyRoute => ({applyRoute, applyUrl});
  let url;
  try { url = new URL(applyUrl); } catch { return unknown; }
  if (url.protocol === 'mailto:' && /^[^@\s]+@[^@\s]+$/.test(url.pathname)) return result('email');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return unknown;
  for (const [ats, domains] of Object.entries(atsHosts)) {
    if (hostOn(url.hostname, domains)) return result(`ats:${ats}`);
  }
  // Greenhouse can be embedded on the employer's own domain.
  if (/^\d+$/.test(url.searchParams.get('gh_jid') ?? '')) return result('ats:greenhouse');
  for (const [board, domains] of Object.entries(boardHosts)) {
    if (hostOn(url.hostname, domains)) return result(`board-login:${board}`);
  }
  return result('unknown');
}
