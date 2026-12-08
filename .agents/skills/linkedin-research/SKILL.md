---
name: linkedin-research
description: Capture LinkedIn job cards in an approved browser, deduplicate research batches, test public job URLs with curl, and prepare imports into the tracker's Research queue.
---

# LinkedIn research

Use this repository's tracker guidance in `AGENTS.md` and [job-board-shared/RULES.md](../job-board-shared/RULES.md) (profile check, clean-tab rule, screening, grounding, dedup, proof gate). This skill and its scripts are operational inputs, not website content. Do not add them to the site catalog or build output.

## Boundaries

- Capture cards by default. Open individual descriptions only when requested. A title match is not a verified fit.
- Browse only approved sites and pages. No saving, applying, messaging, following, or changing account settings without explicit approval. Search filters and pagination are read-only navigation.
- Use scripts and the dedicated browser the user approved. Leave the user's everyday browser alone. Never activate or open many tabs to find a target. Reuse the known tab; do not open a tab per job.
- Browser login is performed by the user. Never export cookies or credentials. Public curl checks must use no authenticated session.
- Collection is not authorization to import. Only import when the user asks to add records to the tracker. Existing statuses, shortlist flags, stars and notes must survive.
- Keep captures, manifests and command files outside the repo, with private file permissions. Never commit browser profiles, cookies, `.env`, or raw personal captures.

## Profile-driven sweep

Build one boolean search per cluster of `profile/profile.json` → `targets.titles` (for example `("Backend Engineer" OR "Platform Engineer")`), set the location to each of `targets.locations`, and leave Easy Apply unselected unless the user asks for it, so external application postings are included. The URL must omit `f_AL=true` in that case.

Run each search with Past 24h or Past Week on each sweep. On a first run, also do a one-time backfill for the past two months. Use the two-month date window (`f_TPR=r5184000`), verify the dates shown on the cards, and deduplicate by LinkedIn job ID against prior captures. If LinkedIn resets the window, clear the date filter, sort by most recent and stop at the two-month cutoff.

## Browser setup and capture

Use a separate Chrome for Testing process with a persistent profile outside the repo and loopback CDP, for example `--remote-debugging-port=9223 --user-data-dir=$HOME/.job-hunt-kit/chrome-linkedin`. The endpoint lives in `profile/profile.json` → `cdp.linkedin` (default `http://127.0.0.1:9223`). Sign in to LinkedIn in that window yourself. Check that the process still exists; do not assume a saved PID or tab ID is current. Use a known tab ID from the setup/current session. If the approved access path fails, report it before substituting another system or authentication method.

From the repo root:

```sh
node .agents/skills/linkedin-research/scripts/capture.mjs --cdp CDP_LINKEDIN --tab-id KNOWN_ID --from 1 --to 10 --filter month --out /tmp/linkedin-run.json
```

`--filter month` checks that Past month is active; `any` checks Date posted is unfiltered. The script starts on the already open `--from` page and never changes the filter or opens a tab. Arguments are examples, not permission to open a different account or site.

To change a date filter, inspect the current DOM first. In the observed interface, `getByRole('button', {name: /Date posted/})`, `getByText('Past month', {exact:true})`, then `getByText('Show results', {exact:true})` worked. Show results was not a button role. Verify the resulting Past month label before capturing.

The script checkpoints each completed page, deduplicates responsive copies by job ID, and stops at the requested page or an explicit empty result. It does not open details. If interrupted, keep the checkpoint and start a new output file from the actual current page; merge both runs later.

Observed pitfalls:

- A card appeared twice in the DOM. Count unique IDs, not elements.
- Directly reopening a pagination URL sometimes returned no results while Next navigation worked. Prefer Next within the active search.
- During navigation, the URL and DOM can briefly disagree. Wait for the expected offset and changed cards together before labeling a page.
- Next may briefly appear before an empty result settles. Record the empty result and stop; do not claim unvisited pages were collected.
- Result counts and ordering can change between runs. Preserve filter/page/time provenance and deduplicate by ID. Do not assume fixed page caps or that a filtered search is a subset of an earlier capture.

## Merge and prepare Research imports

Read the current tracker through its existing CLI, not a parallel database writer:

```sh
npm run --silent tracker -- list > /tmp/tracker-before.json
node .agents/skills/linkedin-research/scripts/prepare.mjs --out /tmp/linkedin-import-run --live /tmp/tracker-before.json /tmp/linkedin-run.json
```

`prepare.mjs --live` needs a full snapshot, so take one `list` per import batch at most and reuse the file; never call `list` per job or per page. For ad hoc checks (is this job tracked, was it applied) use the targeted lookup instead: `{"ids":["LI-<job ID>"],"urlContains":["/jobs/view/<job ID>"]}` with `node .agents/skills/job-board-shared/dedup-lookup.mjs FILE`.

Multiple capture files or a previously generated `master.json` can follow the options. Output directory must not exist. The helper produces a merged master, CSV, a manifest and validated import command files. Without `--live`, it only compiles the master.

Read the manifest before writing. It matches existing exact LinkedIn IDs from URLs and numeric requisitions, and skips existing `LI-<job ID>` records. Company/title similarity alone is not identity; different IDs may still represent similar openings. Skipped records are not enriched or overwritten automatically.

New records use channel `LinkedIn`, queue `Requirements review`, stage `Not applied`, and `shortlisted=false`. They belong to Research, not Saved. Fetch times are UTC ISO timestamps; posting age remains source wording. Preserve source card text, search URLs, job IDs, filters and logo URLs in source evidence. A logo URL is not a downloaded or permanently cached logo. Full descriptions stay empty until separately captured.

When the user has authorized importing this batch, apply each manifest command through:

```sh
npm run tracker -- command /tmp/linkedin-import-run/import-1.json
```

Use the same file/requestId for an identical retry after an uncertain response. Do not regenerate commands to retry. Read conflicts and errors before proceeding. Import skips existing Record IDs; it does not overwrite live edits.

After importing, re-read `list` and representative `get <ID>` results. Check every intended new ID, Research flags, channel, provenance, import events and unchanged preexisting records. Report concurrent changes separately rather than claiming they were caused by the import.

## Optional public details check

For a requested job, use its canonical LinkedIn URL, without browser cookies:

```sh
curl -q --proto '=https' --proto-redir '=https' --max-time 30 --silent --show-error --output /tmp/linkedin-public-job.html --write-out '%{http_code}\n' https://www.linkedin.com/jobs/view/JOB_ID/
```

Do not follow redirects to unapproved sites. Inspect HTTP status and content: HTTP 200 can still be a login/challenge page. Confirm employer/title and a populated description. Public HTML observed in this workflow contained `show-more-less-html__markup`, `description__job-criteria-list`, `topcard__org-name-link`, and `posted-time-ago__text`; JSON-LD was absent. Parse observed HTML rather than assuming a schema. Do not treat sign-in prompts as job text.

One unauthenticated curl request returned the full public description and requirements, but this is not a guarantee for every job or future access. Unknown salary stays empty. If curl fails, do not silently use account cookies or another site. Capture cards first and enrich shortlisted jobs later unless the user requests otherwise.

## Validation

For application work, `scripts/overnight-browser.mjs` reads `profile/browser-action-holds.json` (falling back to the empty template) before every form action: `{"version":1,"hosts":[{"hostname":"example.com","reason":"..."}]}`. A malformed policy stops actions. Pause a host there while its saved attachment cannot be used, and verify the saved attachment before removing the hold. A button labeled `Next` can finalize an application; its label is not proof that another review step follows. Use the canonical helper so a private copy cannot miss a newly added guard.

Persist complete DOM-extracted descriptions directly to private files before printing review excerpts. Tool output can be truncated. Reject truncation markers before a tracker write and compare the saved description on readback.

```sh
node --test .agents/skills/linkedin-research/scripts/research.test.mjs
node --test .agents/skills/linkedin-research/scripts/overnight-browser.test.mjs
npm test
npm run build
```

Test helpers with local fixtures; never write to the user's tracker to test this skill. Confirm `.agents/skills/` is absent from `dist/`.

## Spaces: scout vs apply

- **Scouting** (search, capture, card reads, public-detail checks) runs in Nook with `logins` set to `nook.spaces.scout` from `profile/profile.json`.
- **Applying, saving, dismissing and anything tied to the user's own profile** runs with `logins` set to `nook.spaces.apply`. Never apply from the scout space; never sign out of either. If both names are the same, there is one space and this split does not apply.
- `logins` can change only while the connection has no tabs, so close the scout tab before opening the apply tab.

## Clean tab

In the apply space, after an apply wave on a search or the Recommended / "Jobs for you" lists, click `Dismiss` (the X on the card, or "Not interested") for every irrelevant, out-of-band, held-company or already-applied card so recommendations improve. Re-read the card's job ID and title before each click, pace 1.5 to 2 s, and stop on a challenge or rate-limit banner. Dismissing is a LinkedIn action only; it never archives tracker rows.

## Email subjects

- `Your application to <role> at <company>` is a **rejection**: record `stage: Rejected`, `closedAt`, and a `rejected` timeline entry in the same update, then archive the email.
- `<Name>, your application was sent to <company>` is a **receipt**: it is proof of submission for that exact role, so record `Applied` with an `applied` timeline entry if not already recorded, then archive.
- Read the email body to confirm the role before writing; a company match alone is not identity.
