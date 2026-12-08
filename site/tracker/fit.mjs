export const fitTextLimits = {skills: 3000, requirements: 6000, description: 12000};

// Recognise common requests absent from the profile so they count towards the denominator.
const otherSkills = [
  {name: 'AWS', aliases: ['Amazon Web Services']}, {name: 'AWS Lambda', aliases: ['Amazon Lambda']},
  {name: 'AWS EC2', aliases: ['Amazon EC2', 'EC2']}, {name: 'AWS SQS', aliases: ['Amazon SQS', 'SQS']},
  {name: 'Azure'}, {name: 'GCP', aliases: ['Google Cloud Platform']},
  {name: 'Kubernetes', aliases: ['K8s']}, {name: 'Terraform'}, {name: 'Jenkins'},
  {name: 'Java'}, {name: 'Spring Boot'}, {name: 'C++'}, {name: 'C#'}, {name: '.NET', aliases: ['ASP.NET', 'dotnet']},
  {name: 'Ruby'}, {name: 'Ruby on Rails'}, {name: 'Rust'}, {name: 'Scala'}, {name: 'Kotlin'}, {name: 'Swift'},
  {name: 'Angular', aliases: ['AngularJS']}, {name: 'Vue', aliases: ['Vue.js', 'VueJS']},
  {name: 'React Native'}, {name: 'HTML', aliases: ['HTML5']}, {name: 'CSS', aliases: ['CSS3']},
  {name: 'Tailwind CSS', aliases: ['Tailwind']}, {name: 'Django'}, {name: 'Flask'},
  {name: 'MySQL'}, {name: 'SQL Server', aliases: ['MSSQL']}, {name: 'MongoDB'}, {name: 'DynamoDB', aliases: ['AWS DynamoDB', 'Amazon DynamoDB']},
  {name: 'Kafka', aliases: ['Apache Kafka']}, {name: 'RabbitMQ'}, {name: 'GraphQL'},
  {name: 'Jest'}, {name: 'Selenium'}, {name: 'PyTorch'}, {name: 'TensorFlow'}, {name: 'LangChain'}
];

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const uniqueNames = entries => entries.flatMap(({name, aliases = []}) => [name, ...aliases]);
const tokens = (aliases, flags) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${[...aliases].sort((a, b) => b.length - a.length).map(escapeRegex).join('|')})(?![\\p{L}\\p{N}_])`, flags);
const nameMatchers = new WeakMap();
function matchName(entry, text) {
  if (!nameMatchers.has(entry)) nameMatchers.set(entry, tokens(uniqueNames([entry]), 'iu'));
  return nameMatchers.get(entry).test(text);
}
const gate = (name, status, reason) => ({name, status, reason});
const clean = value => typeof value === 'string' ? value.trim() : '';

// Place names per country. profile.locale.country picks the home entry; every other entry reads as abroad.
// A country missing from this table still works: its own name is then its only home place.
const countries = [
  {name: 'India', places: ['india', 'delhi', 'ncr', 'gurugram', 'gurgaon', 'noida', 'ghaziabad', 'faridabad', 'mumbai', 'bombay', 'navi mumbai', 'thane', 'pune', 'chennai', 'madras', 'kolkata', 'calcutta', 'bengaluru', 'bangalore', 'ahmedabad', 'gandhinagar', 'vadodara', 'surat', 'jaipur', 'chandigarh', 'mohali', 'lucknow', 'kanpur', 'indore', 'bhopal', 'nagpur', 'kochi', 'cochin', 'ernakulam', 'trivandrum', 'thiruvananthapuram', 'coimbatore', 'mysore', 'mysuru', 'mangalore', 'mangaluru', 'madurai', 'vijayawada', 'visakhapatnam', 'vizag', 'bhubaneswar', 'patna', 'ranchi', 'guwahati', 'goa', 'karnataka', 'telangana', 'andhra pradesh', 'tamil nadu', 'kerala', 'maharashtra', 'gujarat', 'rajasthan', 'punjab', 'haryana', 'uttar pradesh', 'madhya pradesh', 'odisha', 'west bengal', 'bihar', 'jharkhand', 'assam']},
  {name: 'United States', places: ['united states', 'united states of america', 'usa', 'seattle', 'san francisco', 'san jose', 'new york', 'austin', 'boston', 'chicago', 'los angeles', 'california', 'massachusetts', 'texas'], codes: ['US', 'U.S.']},
  {name: 'United Kingdom', places: ['united kingdom', 'england', 'london'], codes: ['UK', 'U.K.']},
  {name: 'Canada', places: ['canada', 'toronto', 'vancouver']},
  {name: 'Australia', places: ['australia', 'sydney', 'melbourne']},
  {name: 'New Zealand', places: ['new zealand']},
  {name: 'Germany', places: ['germany', 'berlin', 'munich']},
  {name: 'Netherlands', places: ['netherlands', 'amsterdam']},
  {name: 'Ireland', places: ['ireland', 'dublin']},
  {name: 'France', places: ['france', 'paris']},
  {name: 'Spain', places: ['spain']},
  {name: 'Switzerland', places: ['switzerland']},
  {name: 'Poland', places: ['poland']},
  {name: 'Singapore', places: ['singapore']},
  {name: 'Japan', places: ['japan', 'tokyo']},
  {name: 'China', places: ['china']},
  {name: 'Hong Kong', places: ['hong kong']},
  {name: 'Taiwan', places: ['taiwan']},
  {name: 'Pakistan', places: ['pakistan']},
  {name: 'Bangladesh', places: ['bangladesh']},
  {name: 'Sri Lanka', places: ['sri lanka']},
  {name: 'Nepal', places: ['nepal']},
  {name: 'United Arab Emirates', places: ['united arab emirates', 'uae', 'dubai', 'abu dhabi']},
  {name: 'Qatar', places: ['qatar']},
  {name: 'Saudi Arabia', places: ['saudi arabia', 'riyadh']},
  {name: 'Israel', places: ['israel']},
  {name: 'South Africa', places: ['south africa']},
  {name: 'Brazil', places: ['brazil']},
  {name: 'Mexico', places: ['mexico']}
];
const remote = /\b(?:remote|work from home|wfh)\b/i;
const worldwide = /\b(?:worldwide|everywhere|anywhere in the world)\b/i;
const never = {test: () => false};
const wordPattern = words => words.length ? new RegExp(`\\b(?:${words.map(escapeRegex).join('|')})\\b`, 'i') : never;
const codePattern = codes => codes.length ? new RegExp(`(?:^|[, (•-])(?:${codes.map(escapeRegex).join('|')})(?=$|[ ,)])`) : never;
function placeMatcher(entries) {
  const words = wordPattern(entries.flatMap(entry => entry.places));
  const codes = codePattern(entries.flatMap(entry => entry.codes ?? []));
  return text => words.test(text) || codes.test(text);
}
const localeCache = new Map();
// Resolves the profile country to its home matcher, the abroad matcher and the "except <country>" guard.
export function homeCountry(country) {
  const key = clean(country).toLowerCase();
  if (!key) return null;
  if (localeCache.has(key)) return localeCache.get(key);
  const known = countries.find(entry => entry.name.toLowerCase() === key || entry.places.includes(key) || (entry.codes ?? []).some(code => code.toLowerCase() === key));
  const home = known ?? {name: clean(country), places: [key]};
  const homeNames = [home.name.toLowerCase(), ...(home.codes ?? [])];
  const resolved = {
    name: home.name,
    home: placeMatcher([home]),
    abroad: placeMatcher(countries.filter(entry => entry !== home)),
    excludesHome: new RegExp(`\\b(?:except|excluding|outside|not available in)\\s+(?:${homeNames.map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`, 'iu'),
    remoteEntry: name => [`${home.name} remote`, `${clean(country)} remote`].some(label => label.toLowerCase() === clean(name).toLowerCase())
  };
  localeCache.set(key, resolved);
  return resolved;
}

function locationGate(value, profile) {
  const place = clean(value);
  const result = (status, reason) => gate('location', status, reason);
  if (!place) return result('unknown', 'No location stated.');
  const home = homeCountry(profile.locale?.country);
  const preferredPlaces = profile.locations.preferred.filter(entry => !home?.remoteEntry(entry.name));
  if (!home) {
    const preferred = place.split(/[;|/\n]|\s+or\s+/i).map(option => preferredPlaces.find(entry => matchName(entry, option))).find(Boolean);
    return preferred ? result('pass', `${preferred.name} is a preferred location.`)
      : result('unknown', 'Not a preferred location. Set locale.country in profile.json to screen other places.');
  }
  const remoteListed = profile.locations.preferred.some(entry => home.remoteEntry(entry.name));
  let domestic = false;
  let foreign = false;
  for (const option of place.split(/[;|/\n]|\s+or\s+/i)) {
    // Any named place abroad, or an explicit exclusion of the home country, rules the option out.
    if (home.excludesHome.test(option) || home.abroad(option)) { foreign = true; continue; }
    const inHome = home.home(option);
    const preferred = preferredPlaces.find(entry => matchName(entry, option));
    if (preferred) return result('pass', `${preferred.name} is a preferred location.`);
    if (remoteListed && remote.test(option) && (inHome || worldwide.test(option))) {
      return result('pass', `Remote work is listed for ${home.name}.`);
    }
    domestic ||= inHome;
  }
  if (domestic) return result('ok', `A ${home.name} location is listed.`);
  if (foreign) return result('fail', `The stated location is outside ${home.name}.`);
  return result('unknown', `The posting does not establish a ${home.name} location.`);
}

const amount = '(\\d+(?:\\.\\d+)?)';
const yearUnit = 'y(?:ears?|rs?)';
const experiencePattern = new RegExp(`^\\s*(?:(reviewed minimum|minimum(?: of)?|min\\.?|at least|up to|maximum(?: of)?|max\\.?)\\s*)?${amount}\\s*(?:(?:[-–—−]|\\bto\\b)\\s*${amount}|(\\+))?\\s*(${yearUnit}\\b)?`, 'i');
const additionalYears = new RegExp(`\\b${amount}\\s*\\+?\\s*${yearUnit}\\b`, 'i');
function experienceRange(text) {
  const match = experiencePattern.exec(text);
  if (!match) return null;
  const [wording, qualifier = '', first, last, plus, unit] = match;
  const tail = text.slice(wording.length).trim();
  if (!unit && (tail || (!last && !plus))) return null;
  if (!qualifier && additionalYears.test(tail)) return null;
  const min = Number(first), max = last === undefined ? null : Number(last);
  if (max !== null && max < min) return null;
  return /^(?:up to|max)/i.test(qualifier) ? {min: 0, max: min} : {min, max};
}

function experienceGate(value, start, today) {
  const result = (status, reason) => gate('experience', status, reason);
  const range = experienceRange(clean(value));
  if (!range) return result('unknown', 'No clear experience range stated.');
  if (!/^\d{4}-\d{2}/.test(start ?? '')) return result('unknown', 'Add your career start month to the screening profile.');
  const years = Math.max(0, Number(today.slice(0, 4)) - Number(start.slice(0, 4)) - Number(today.slice(5) < start.slice(5)));
  const {min, max} = range;
  if (years < min) return result(min - years <= 1 ? 'stretch' : 'fail', `Needs ${min}+ years. You have ${years} completed.`);
  if (max !== null && years > max) return result('pass', `You have ${years} completed years, above the stated range.`);
  return result('pass', `You meet the stated experience with ${years} completed years.`);
}

function titleGate(value, profile) {
  const target = profile.targetTitles.find(entry => matchName(entry, clean(value)));
  return target
    ? gate('title', 'pass', `Matches your ${target.name.toLowerCase()} target.`)
    : gate('title', 'unknown', 'No target title family matched.');
}

const skillMatchers = new WeakMap();
function skillsIn(text, profile) {
  if (!skillMatchers.has(profile)) {
    const evidence = new Map(profile.skills.map(skill => [skill.name, skill]));
    const awsClaims = [...new Set(profile.skills.filter(skill => skill.name.startsWith('AWS ')).flatMap(skill => skill.claims ?? []))];
    if (awsClaims.length && !evidence.has('AWS')) evidence.set('AWS', {name: 'AWS', claims: awsClaims});
    const vocabulary = new Map(otherSkills.map(skill => [skill.name, skill]));
    for (const [name, skill] of evidence) {
      vocabulary.set(name, {...skill, aliases: [...(vocabulary.get(name)?.aliases ?? []), ...(skill.aliases ?? [])]});
    }
    const names = new Map([...vocabulary.values()].flatMap(skill => uniqueNames([skill]).map(alias => [alias.toLowerCase(), skill])));
    skillMatchers.set(profile, {names, pattern: tokens(names.keys(), 'giu')});
  }
  const {names, pattern} = skillMatchers.get(profile);
  const requested = new Set();
  for (const match of text.matchAll(pattern)) {
    const skill = names.get(match[0].toLowerCase());
    // Lowercase "go" and ordinary uses of Node and Express are common in prose.
    if (skill.name === 'Go' && match[0].toLowerCase() === 'go' && match[0] !== 'Go') continue;
    if (skill.name === 'Node' && /^node[- ](?:pool|group|cluster|count|selector)\b/i.test(text.slice(match.index))) continue;
    if (skill.name === 'Express' && /^express\s+(?:your|an|the|interest|ideas|opinions)\b/i.test(text.slice(match.index))) continue;
    requested.add(skill);
  }
  const matched = [], missing = [];
  for (const skill of requested) {
    if (skill.claims) matched.push({name: skill.name, claims: skill.claims});
    else missing.push(skill.name);
  }
  return {matched, missing, total: requested.size};
}

export function assessFit(job, profile, today) {
  const excerpts = Object.entries(fitTextLimits).map(([field, limit]) => {
    const value = typeof job[field] === 'string' ? job[field] : '';
    // Count characters the same way as PostgreSQL left(), including supplementary Unicode characters.
    return (value.length <= limit ? value : [...value.slice(0, limit * 2)].slice(0, limit).join('')).trim();
  });
  const text = [...excerpts, clean(job.role)].filter(Boolean).join('\n');
  const skills = skillsIn(text, profile);
  const {matched, total} = skills;
  const ratio = total ? matched.length / total : 0;
  const strongSkills = matched.length >= 3 && ratio >= .6;
  const skillGate = total
    ? gate('skills', strongSkills ? 'pass' : 'stretch', `${matched.length} of ${total} recognised skills appear in your evidence.`)
    : gate('skills', 'unknown', 'No skills in the screening vocabulary were found.');
  const gates = [locationGate(job.location, profile), experienceGate(job.experience, profile.experienceStart, today), titleGate(job.role, profile), skillGate];
  const firstFail = gates.find(item => item.status === 'fail')?.reason ?? null;
  const [location, experience, title] = gates;
  let verdict = 'weak';
  if (firstFail) verdict = 'no';
  else if (!total) verdict = ['pass', 'ok'].includes(location.status) && experience.status === 'pass' && title.status === 'pass' ? 'fair' : 'unknown';
  else if (strongSkills && location.status === 'pass' && experience.status === 'pass') verdict = 'strong';
  else if (ratio >= .35) verdict = 'fair';
  return {verdict, gates, skills, firstFail};
}

export function fitSummary({verdict, skills, firstFail}) {
  return {verdict, matched: skills.matched.length, total: skills.total, firstFail};
}

const fitLabels = {strong: 'Strong', fair: 'Fair', weak: 'Weak', no: 'No', unknown: 'Not screened'};
export function fitLabel(fit) {
  return fit.total === 0 ? 'No skills listed' : fitLabels[fit.verdict];
}
