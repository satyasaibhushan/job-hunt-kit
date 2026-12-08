---
name: naukri-research
description: Work all five Naukri Recommended tabs every run in one approved browser tab, screen every card, and (when profile strategy.applyMode is auto-apply) apply to relevant grounded roles and hide every irrelevant, out-of-band or already-applied card so the tabs end clean, and sync proof-backed records into the local tracker with targeted lookups.
---

# Naukri research

Use the repository's `AGENTS.md` tracker contract. Keep this skill out of the site catalog and build output. Read [browser-workflow.md](references/browser-workflow.md) for observed selectors and write verification, and [job-board-shared/RULES.md](../job-board-shared/RULES.md) for the profile check, clean-tab rule, screening, grounding, dedup and proof gate shared by every board.

## Scope and access

- Use the approved browser: Nook with `logins` set to `nook.spaces.apply` from `profile/profile.json` and one named tab (for example `naukri`), or the Chrome for Testing CDP profile with a known tab ID. Never sign out.
- Use scripts with the approved dedicated browser and known tab ID. Leave the user's everyday browser alone. Reuse one tab for recommendations and details; never open one tab per job or enumerate unrelated tabs.
- A dedicated Chrome for Testing profile with loopback CDP works well; its endpoint is `profile.json` → `cdp.linkedin` (default `http://127.0.0.1:9223`), shared with the LinkedIn skill. Verify the approved endpoint and exact tab still exist. Login belongs to the user; never export cookies. If access fails, ask before substituting another access or authentication method.
- What the clean-tab run may do without asking is set by `profile/profile.json` → `strategy.applyMode` (chosen in `/setup`): `auto-apply` allows the apply and hide steps below; `recommend-only` (the default, and what an empty or missing value means) allows reading and screening only. Messaging recruiters, profile edits, saving resumes and anything outside that run always need explicit authorization. Approval to save jobs does not authorize applications.
- Keep raw captures, browser profiles and command files outside the repo with private permissions. Never log credentials. Browse only approved domains; do not follow external employer application links without authorization.

## Capture and screen

1. Every run processes all five Recommended tabs, in order: `Applies`, `Handpicked for you`, `Profile`, `Preferences`, `You might like`. Read each tab's current count and capture it. Counts change; user-provided counts are not a completeness check.
2. Deduplicate by exact Naukri job ID, preserving all tab memberships, canonical URL, capturedAt UTC, company, role, experience, location, pay, skills, posting-age wording, card text and logo URL. Missing data stays empty. A source logo URL is not a locally cached/displayed logo.
3. Check captured unique IDs against each tab's settled count. If they differ, investigate pagination/lazy loading before claiming full coverage. Preserve a checkpoint rather than quietly truncating.
4. Capture cards only when requested. For eligibility screening, read descriptions as needed on the same tab and record detailCapturedAt separately. Preserve card wording and full source description; they can disagree.
5. Give every unique job a decision and reason. Screening all recommendations means assessing all records, not silently selecting a top 20. Use current resume and user constraints. Titles, categories and experience labels are not reliable substitutes for the JD.
6. Distinguish clear mismatch from stretch or uncertain fit. Expected pay is not a hard minimum unless the user says so. Modest experience gaps and undisclosed compensation need caveats, not automatic rejection. Experience with a language or tool that the claim ledger does not support must not be invented.
7. If the user explicitly says to retain all remaining Preferences jobs, protect those IDs from hiding across every tab, even when they are stretches. Store the qualification caveat rather than declaring them verified fits.

## Clean-tab run

Read `strategy.applyMode` first. With `auto-apply`, apply to relevant grounded roles and hide the rest, so all five tabs end with only roles still worth the user's look. With `recommend-only`, take no action on Naukri: report each card's intended outcome from the list below (apply, log redirect, hide, keep) and wait for the user to approve the batch, which authorizes only that batch.

1. **Relevant and grounded** (passes the shared screening, full JD read, fences clear, every screening question answerable from `profile/application-profile.json`): apply on Naukri. Proof is the card/JD showing `Applied` after a reload; then write `Applied` with the `applied` timeline entry.
2. **External redirect** ("Apply on company site"): do not apply from this skill. Log a research row (or update the existing one) with the redirect URL in `sourceEvidence` and channel `Naukri -> Company careers site`, then hide the card once the row is written.
3. **Irrelevant, out-of-band, below floor, held company, or already applied** (check `dedup-lookup.mjs` for prior applications): click **Hide** (`Hide job: ROLE`). Never hide a saved card or a protected Preferences ID.
4. **Uncertain** (stretch, ungrounded question): keep the card, list it for the user.

Pace every click 1.5 to 2 s apart. Naukri returns HTTP 406 when actions come too fast or when a chatbot free-text answer exceeds its per-question character cap (often 100 characters in the chatbot `respond` `constraints` field; the UI accepts longer text and then `saveApply` bounces 406 without naming the field). Keep chatbot free-text answers under the returned `constraints` limit (default <= 95 chars when unknown). On a 406 or an error toast, inspect the chatbot `respond` constraints or wait about a minute, reload, re-read card state, and continue from the checkpoint. A hidden card takes 5 to 7 s to detach; wait for detachment before the next click.

After all five tabs, reload each and confirm the remaining cards are only kept or uncertain ones. Report per tab: seen, applied, redirected, hidden, kept, blocked.

## Authorized website actions

Use a decision manifest keyed by job ID and canonical URL, with reasons and all tab memberships. Before each mutation, re-read the unique card and verify its ID, URL and title. Save sequentially; skip already-saved cards because clicking again unsaves them. Hide only authorized mismatches, never protected Preferences IDs or saved cards.

Checkpoint each confirmed action and timestamp. After an uncertain response, inspect current state before retrying. After completion, reload and revisit requested tabs: verify intended saves remain saved, hidden IDs are absent, and retained IDs remain present. Report unique totals separately from per-tab totals because tabs overlap. Never describe a save as an application.

## Sync into the tracker

Use the existing shared CLI for writes, not a new SQL writer. For reads, do not dump the whole tracker with `list` per job. Use the targeted lookup, then `get` for the one record you are about to write:

```sh
echo '{"ids":["NK-JOB_ID"],"urlContains":["JOB_ID"]}' > /tmp/naukri-run/lookup.json
node .agents/skills/job-board-shared/dedup-lookup.mjs /tmp/naukri-run/lookup.json
npm run tracker -- get NK-JOB_ID
```

Batch every captured job ID into one lookup file per tab rather than one call per job.

- Match exact source ID and URL before creating anything. New IDs use `NK-<Naukri job ID>`. Similar company/title is only a potential cross-source match, not proof of the same requisition.
- New research records: channel `Naukri`, queue `Requirements review`, stage `Not applied`, shortlisted false. When the user asks to put website-saved jobs on the board, use shortlisted true. Preserve existing stages, stars, notes, contacts and dates during enrichment.
- Keep full description in `description`; preserve available experience, skills, pay, location and posting wording. `Not disclosed` pay is unknown, not zero. Separate source notes from personal notes.
- Store capture timestamps, all recommendation-tab memberships, canonical URL, job ID, source text, logo URL, screening reason/caveats and confirmed website save time (`naukriSavedAt`) in `sourceEvidence`. Merge with existing evidence instead of replacing it. `checkedAt` alone cannot express every capture/action timestamp.
- Use `server/tracker/model.mjs` field mapping and validation. Import CSV adds new Record IDs only. Use current-version update commands for existing records. Never hand-edit `data/jobs.json` for a research import.
- Create stable requestId command files outside the repo. Execute with `npm run tracker -- command /tmp/COMMAND.json`. After an uncertain response reuse the identical command/requestId. On conflict, re-read and reconcile; never blindly raise the version.
- Website hiding does not implicitly authorize deleting or archiving existing tracker records. Preserve them unless the user requests that change.

Re-read all intended IDs after writes with the targeted lookup, not `list`. Verify selected flags, source, descriptions and provenance, check for duplicates, and compare preexisting personal fields and unrelated records against the before snapshot. If the batch is already present, verify rather than duplicate it. Test helper changes with local fixtures, never the user's tracker file.
