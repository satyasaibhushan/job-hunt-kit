const atsNames = {
  greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby',
  smartrecruiters: 'SmartRecruiters', workday: 'Workday'
};
const boardNames = {
  yc: 'YC Startup Jobs', goodfit: 'Goodfit', indeed: 'Indeed', naukri: 'Naukri', linkedin: 'LinkedIn',
  instahyre: 'Instahyre', cutshort: 'Cutshort', hirist: 'Hirist', wellfound: 'Wellfound'
};

export function applyRouteLabel(route) {
  if (route === 'email') return 'Email';
  if (route === 'unknown') return 'Apply route unknown';
  if (typeof route !== 'string') return '';
  const [kind, name, extra] = route.split(':');
  if (extra !== undefined) return '';
  if (kind === 'ats' && Object.hasOwn(atsNames, name)) return atsNames[name];
  if (kind === 'board-login' && Object.hasOwn(boardNames, name)) return `Needs login: ${boardNames[name]}`;
  return '';
}

export function evidenceApplyRoute(evidence) {
  if (!evidence) return '';
  try {
    const route = JSON.parse(evidence)?.applyRoute;
    if (applyRouteLabel(route)) return route;
  } catch { /* Older evidence can be free text. */ }
  return '';
}
