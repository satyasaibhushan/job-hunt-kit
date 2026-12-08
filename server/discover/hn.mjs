import { detectApplyRoute } from './apply-route.mjs';
import { mapJobSpyRow } from './jobspy.mjs';
import { homeCountry } from '../../site/tracker/fit.mjs';

const entities = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
function decode(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code) => {
    if (code[0] !== '#') return entities[code.toLowerCase()];
    const point = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
  });
}

function commentText(html) {
  return decode(html.replace(/<a\b[^>]*\bhref="([^"]+)"[^>]*>(.*?)<\/a>/gis, (_, href, label) => {
    const shown = label.replace(/<[^>]*>/g, '');
    if (!/^(?:https?:\/\/|mailto:)/i.test(href)) return shown;
    return shown === href || /^https?:\/\//i.test(shown) ? href : `${shown} (${href})`;
  }).replace(/<p\b[^>]*>|<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).trim();
}

const normalize = value => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const matches = (value, names) => names.some(name => ` ${normalize(value)} `.includes(` ${normalize(name)} `));
const names = ({name, aliases}) => [name, ...aliases];
const urls = /(?:https?:\/\/|mailto:)[^\s<>"]+/gi;
const email = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;
const remote = /\b(?:remote|wfh|work from home)\b/i;
const vague = /\balmost anywhere\b/i;
const candidate = /\b(?:i(?:'m| am) (?:a |an )?(?:experienced |full.stack |backend |software )*(?:engineer|developer)|seeking (?:a |new )?(?:job|opportunities)|open to (?:work|opportunities))\b/i;
const employer = /\b(?:(?:we(?:'re| are)|i(?:'m| am)) (?:currently )?(?:looking to hire|hiring)|to apply|apply (?:at|here|via))\b/i;

// The watch locations name cities plus an optional "<country> remote" entry (profile.json locale.country) whose
// aliases list the remote labels that count, such as the country name itself or "worldwide".
function locationFrom(parts, locations, country) {
  const home = homeCountry(country);
  const remoteEntry = home ? locations.find(entry => home.remoteEntry(entry.name)) : undefined;
  const cities = locations.filter(entry => entry !== remoteEntry).flatMap(names);
  const remotePlaces = remoteEntry?.aliases ?? [];
  const countryListed = Boolean(home) && remotePlaces.some(place => normalize(place) === normalize(home.name));
  for (const part of parts) {
    if (!part || vague.test(part) || home?.excludesHome.test(part)) continue;
    if (matches(part, cities) || (countryListed && matches(part, [home.name]))) return part;
    if (remote.test(part) && matches(part, remotePlaces)) {
      // A global label followed by an explicit region list may exclude the home country.
      if (/\b(?:worldwide|globally|anywhere)\s*:/i.test(part)) continue;
      return part;
    }
  }
  return '';
}

function applicationLink(description) {
  const links = [...description.matchAll(urls)].map(match => {
    const value = match[0].replace(/[),.;]+$/, '');
    const context = description.slice(Math.max(0, match.index - 90), match.index).split('\n').at(-1);
    return {route: detectApplyRoute(value), explicit: /\b(?:apply|applications)\b[^.!?]*$/i.test(context)};
  }).filter(({route}) => route.applyUrl);
  const address = description.split('\n').find(line => /\b(?:apply|e-?mail|send|contact|reach out)\b/i.test(line) && email.test(line))?.match(email)?.[0];
  return links.find(({explicit}) => explicit)?.route
    ?? links.find(({route}) => route.applyRoute.startsWith('ats:'))?.route
    ?? links.find(({route}) => route.applyRoute === 'email')?.route
    ?? detectApplyRoute(address ? `mailto:${address}` : links.find(({route}) => /\/careers(?:[/?#]|$)|\/jobs\//i.test(route.applyUrl))?.route.applyUrl);
}

export function mapHnComment(comment, {capturedAt, titles, locations, country = ''}) {
  if (!Number.isSafeInteger(comment?.id) || typeof comment.text !== 'string') return null;
  const description = commentText(comment.text);
  const [header, ...body] = description.split('\n');
  const bodyText = body.join('\n');
  if (candidate.test(bodyText) && !employer.test(bodyText)) return null;
  const [company, ...parts] = header.split('|').map(part => part.trim());
  const targetNames = titles.flatMap(names);
  const role = parts.filter(part => matches(part.replace(urls, ''), targetNames)).join(' | ');
  if (!company || !role) return null;
  const placeParts = parts.filter(part => !matches(part, targetNames)).map(part => part.replace(urls, '').trim());
  const location = locationFrom(placeParts, locations, country)
    || locationFrom(body.map(part => part.replace(urls, '').trim())
      .filter(part => /^(?:location\b|remote\b|based in\b)|\b(?:hiring|based|remote|located)\s+(?:in|across|from)\b/i.test(part)), locations, country);
  if (!location) return null;
  const apply = applicationLink(description);
  return mapJobSpyRow({
    id: String(comment.id), site: 'hn', company, title: role, location, description,
    date_posted: typeof comment.created_at === 'string' ? comment.created_at.slice(0, 10) : '',
    job_url: `https://news.ycombinator.com/item?id=${comment.id}`
  }, {board: 'hn', channel: 'HN Who is Hiring', capturedAt, apply});
}

export async function captureHn(readJson, config, capturedAt) {
  const api = 'https://hn.algolia.com/api/v1';
  const query = new URLSearchParams({query: 'Who is hiring', tags: 'story,author_whoishiring'});
  const stories = await readJson(`${api}/search_by_date?${query}`);
  const story = stories?.hits?.find?.(hit => /^Ask HN: Who is hiring\?/i.test(hit.title));
  if (!/^\d+$/.test(story?.objectID ?? '')) throw new Error('Algolia did not return the latest Who is Hiring story.');
  const thread = await readJson(`${api}/items/${story.objectID}`);
  if (!Array.isArray(thread?.children)) throw new Error('Algolia did not return the story comments.');
  const postings = thread.children.map(comment => mapHnComment(comment, {...config, capturedAt})).filter(Boolean);
  return {postings, scanned: thread.children.length};
}
