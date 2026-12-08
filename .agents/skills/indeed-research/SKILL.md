---
name: indeed-research
description: Browser-only Indeed capture in one Nook tab for the profile's target titles and locations, with daily or 60-day freshness, Not-interested cleaning, CAPTCHA stop, dedup and proof-gated sync.
---

# Indeed research

Read [job-board-shared/RULES.md](../job-board-shared/RULES.md) first. This file covers what is specific to Indeed.

## Access

- Browser only. Plain HTTP to Indeed returns 403 "Security Check"; never script it or retry with curl.
- Nook with `logins` set to `nook.spaces.apply`, one tab (for example `indeed`). Never sign out.
- Stop at the first CAPTCHA, bot challenge or "verify you are human" page. Record it and hand back; do not solve, refresh-loop or switch access paths.
- Pace navigation and clicks 2 s or more apart. Indeed escalates to challenges quickly.

## Searches

`https://<country>.indeed.com/jobs?q=<query>&l=<location>&fromage=<days>` (for example `in.indeed.com` for India).

- Queries: one per title in `profile/profile.json` → `targets.titles`.
- Locations: each of `targets.locations`, plus `Remote` when `targets.remote` allows it.
- Freshness: `fromage=1` for daily runs, `fromage=60` for backfill. Note the value in the hand-back.

## Identity and dedup

- The job key is the `jk` parameter (`viewjob?jk=<16 hex>`). Canonical URL `https://<country>.indeed.com/viewjob?jk=<jk>`.
- Many Indeed cards repost a company ATS job. Before creating a row, open the JD; if it links to the employer's ATS, look that URL up too and prefer it as the record URL.
- Look up `urlContains: ["jk=<jk>"]` plus the ATS URL and the company name with `dedup-lookup.mjs`. A company-only hit is a possible duplicate, so compare role and JD.
- New rows: `create` command, channel `Indeed`, queue `Requirements review`, stage `Not applied`, JD and capture provenance in `sourceEvidence`.

## Apply

- Indeed "Easily apply" forms use the Indeed profile; check the attached resume is the approved default resume before the first submit, and answer screening questions only from `profile/application-profile.json`.
- "Apply on company site" goes to the employer ATS; follow the board skill for that ATS (for example Greenhouse rules in `mygreenhouse-research`).
- Proof: Indeed's "Application submitted" state that persists in My jobs > Applied, or the role-specific receipt email. Then `Applied` plus the `applied` timeline entry.

## Clean tab

Use Indeed's `Not interested` on irrelevant, out-of-band, held or already-applied cards so future results improve. Re-read the card's `jk` and title before each click.

## Hand-back

Freshness window, counts per query and location (seen, tracked, new, applied, not interested, blocked), any challenge hit with time and URL, tracker IDs written.
