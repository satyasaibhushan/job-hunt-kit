export function postingListItems(text) {
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  const marker = /^(?:[-*•]|\d+[.)])\s+/;
  if (lines.length > 1 && lines.every(line => marker.test(line))) return lines.map(line => line.replace(marker, ''));
  const items = text.split(/\n|;|•|,(?![^(]*\))/).map(item => item.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean);
  return items.length > 1 && items.every(item => item.length <= 60) ? items : null;
}
