import { readFile, writeFile, mkdir, rm, copyFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { screeningProfile } from '../server/profile.mjs';
import { icon } from '../site/tracker/ui.js';

const root = fileURLToPath(new URL('../', import.meta.url));
// DIST_DIR lets parallel builds and test runs use separate outputs.
const output = path.resolve(root, process.env.DIST_DIR ?? 'dist');
const read = name => readFile(path.join(root, name), 'utf8');
const escape = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function trackerBar() {
  return `<header class="tracker-bar">
  <a class="tracker-brand" href="#/today">Job Hunt Kit</a>
  <nav aria-label="Tracker">${['Today', 'Board', 'Research'].map((label, index) => {
    const view = label.toLowerCase();
    return `<a id="nav-${view}" data-tracker-view="${view}" href="#/${view}" title="${label} (${index + 1})">${label} <span id="count-${view}"></span></a>`;
  }).join('')}</nav>
  <div class="bar-actions">
    <button id="find-job" class="secondary" type="button" title="Find (/ or Ctrl+K)" aria-label="Find" aria-haspopup="dialog">${icon('search')} <span>Find</span> <kbd>/</kbd></button>
    <button id="add-job" class="primary" type="button" title="Add job (N)" aria-haspopup="dialog" disabled>${icon('plus')} Add job</button>
    <details id="more-menu" class="popover">
      <summary class="quiet" aria-label="More actions" title="More actions">${icon('more')}</summary>
      <div class="popover-panel">
        <button id="refresh" class="quiet" type="button">Refresh</button>
        <button id="export" class="quiet" type="button" disabled>Export CSV</button>
        <label>Theme<select id="tracker-theme"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
      </div>
    </details>
  </div>
</header>`;
}

const trackerSheets = ['components', 'screens'];
function shell(title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escape(title)} · Job Hunt Kit</title><link rel="stylesheet" href="/style.css">${trackerSheets.map(name => `<link rel="stylesheet" href="/tracker/css/${name}.css">`).join('')}
<script>try{const theme=localStorage.getItem('workspace.theme');if(theme)document.documentElement.dataset.theme=theme}catch{}</script>
<script type="importmap">{"imports":{"/tracker/board.mjs":"/tracker/board.js"}}</script></head>
<body class="tracker-page"><a class="skip" href="#main">Skip to content</a>
${trackerBar()}
<main id="main" class="workspace-panel" tabindex="-1">${body}</main>
<script type="module" src="/tracker/app.js"></script></body></html>`;
}

await rm(output, {recursive:true, force:true});
await mkdir(output, {recursive:true});
const page = shell('Job tracker', await read('site/tracker/page.html'));
await writeFile(path.join(output, 'tracker.html'), page);
await writeFile(path.join(output, 'index.html'), page);
// The page fragment is embedded by shell(); the rest of the tracker is served as modules and assets.
const trackerSource = path.join(root, 'site/tracker');
await cp(trackerSource, path.join(output, 'tracker'), {recursive: true, filter: file => file !== path.join(trackerSource, 'page.html')});
// The local static server serves JavaScript MIME for .js. Keep the source module path too.
await copyFile(path.join(trackerSource, 'board.mjs'), path.join(output, 'tracker/board.js'));
// The browser fit checks read the screening profile; it comes from profile/ (or the example) at build time.
await writeFile(path.join(output, 'tracker/screening-profile.json'), JSON.stringify(screeningProfile(), null, 2) + '\n');
await cp(path.join(root, 'site/fonts'), path.join(output, 'fonts'), {recursive: true});
await copyFile(path.join(root, 'site/style.css'), path.join(output, 'style.css'));
await writeFile(path.join(output, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
console.log(`Built the job tracker into ${path.relative(root, output) || '.'}.`);
