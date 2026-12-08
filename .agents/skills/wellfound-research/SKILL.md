---
name: wellfound-research
description: Capture the signed-in Wellfound jobs search over CDP, review one decision per job, apply through Wellfound's own GraphQL with receipt verification, hide irrelevant companies so the search ends clean, and sync verified applications into the local tracker.
---

# Wellfound research and applications

Read [job-board-shared/RULES.md](../job-board-shared/RULES.md) first (profile check, clean-tab rule, screening, grounding, dedup, proof gate). Scripts live in `scripts/`; run them from the repo root. This file documents how they fit together; it is not website content.

## Access

- The scripts attach over CDP to `<cdp.wellfound>/devtools/page/<targetId>`, where `cdp.wellfound` comes from `profile/profile.json` (default `http://127.0.0.1:9222`, loopback only): a signed-in Wellfound tab in a dedicated Chrome for Testing profile started with `--remote-debugging-port`. Put its 32-hex target ID in `RUN_DIR/target.json` as `{"targetId":"..."}`. The scripts never list tabs; they attach only to that target.
- `RUN_DIR` must be an absolute path outside the repository (for example `/tmp/wellfound-run-1`). Keep earlier run directories if you want to compare runs.
- Requests reuse the page's own GraphQL operations (captured contracts such as `detail-contract.json`, `application-query-contract.json`, `CreateJobApplication.json`, `HideStartup.json`, `HiddenStartups.json`). A challenge page, "too many requests" or any GraphQL error stops the run; do not retry around it.

## Pipeline

1. **Capture**: `node .agents/skills/wellfound-research/scripts/wellfound.mjs capture RUN_DIR` (or `list` then `details`). Writes `manifest.json` with every card plus the full JD, checkpointing every 10 details. `dry-run` prints counts without touching the page.
2. **Review**: write `decisions-draft.json`, one entry per captured job: `{id, fingerprint: hash(job), action: apply|hide|hold|skip|aside, reason, referralReviewed, duplicateReviewed}`. `screen.mjs` helps: `inrMaximum` (posted INR max), `referralHold` (the profile's company holds and referral contacts), `sameApplication` (already applied by URL, requisition, or company + role + full-JD agreement). Use `dedup-lookup.mjs` with `urlContains: ["/jobs/<id>-"]` and `ids: ["WF-<id>"]` for the tracker side.
3. **Inspect**: `node .../actions.mjs inspect RUN_DIR` reads each apply candidate's live application modal (qualification errors, custom questions) into `applications.json`. A role that needs relocation applies only when its entry carries `relocation: {id, name, approvedByUser: true}` for a Wellfound location the user approved in this session.
4. **Plan**: `node .../actions.mjs dry-run RUN_DIR` validates one fresh decision per job and prints the apply and hide plan. A stale fingerprint, missing reason or failed guard stops it.
5. **Execute**: `node .../actions.mjs apply|hide|all RUN_DIR --execute`. Without `--execute` nothing is written. Applies are confirmed by re-reading `currentUserApplied`; receipts go to `receipts.json` and verified ones sync immediately.
6. **Sync**: `sync.mjs RUN_DIR --execute` writes only applications with a confirmed receipt and a full JD: channel `Wellfound`, stage `Applied`, `appliedAt` as a date in the profile's `locale.timeZone` (the tracker's calendar), source evidence with the receipt. `coverage.mjs prepare|execute RUN_DIR` imports the reviewed non-applied jobs as research rows, preserving protected fields (notes, contact, resume version, shortlisted, starred, archived). `reconcile-holds.mjs RUN_DIR` rechecks held applications.

## Clean tab

- Wellfound has no per-job "not interested" in this flow; the negative control is **hide company** (`HideStartup`). Every `hide` decision hides that startup, so use it only when every one of the company's captured roles is a mismatch. The hide reason sent is the salary reason only when `targets.payFloor` is set and all reasons are pay-based; otherwise it is the requirements/location reason.
- Before each hide, the live JD and startup ID are re-read; a changed JD blocks that hide. Hidden companies are re-read every 10 hides and at the end; an unconfirmed hide stops the run.
- `hold` and `aside` leave the company visible for the user. Never hide a referral-contact or held company; hold it.
- Pacing is built in (about 250 to 300 ms between GraphQL calls). If Wellfound starts challenging, stop and lengthen the pause rather than retrying.

## Tracker reads

`sync.mjs` and `coverage.mjs` read one full `npm run tracker -- list` snapshot per run (needed for protected-field comparison). Run them once per batch, never in a loop, and use `dedup-lookup.mjs` for any ad hoc check.

## Tests

```sh
node --test .agents/skills/wellfound-research/scripts/wellfound.test.mjs .agents/skills/wellfound-research/scripts/coverage.test.mjs
```
