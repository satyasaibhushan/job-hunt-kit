---
name: mygreenhouse-research
description: Search MyGreenhouse (my.greenhouse.io) across every Greenhouse employer with the profile's location filters and a 2-month backfill or daily-new window, dedup against the tracker and the profile fences, hide irrelevant cards, and apply only with proof.
---

# MyGreenhouse research

Read [job-board-shared/RULES.md](../job-board-shared/RULES.md) first. This file covers what is specific to MyGreenhouse.

## Why this exists

The watch page (`profile/watch.json`) polls a fixed list of Greenhouse boards. MyGreenhouse searches jobs across all Greenhouse employers, so it finds companies the watch list never sees. Treat watched boards as already covered and focus on the rest.

## Access

Nook with `logins` set to `nook.spaces.apply`, one tab (for example `mygreenhouse`) on `https://my.greenhouse.io`. Never sign out. If the session is signed out, stop and ask; do not create an account or use another sign-in method.

## Search

- Queries: one per title in `profile/profile.json` → `targets.titles`. Weight titles as the profile says (`targets.titles` order or a priority in `strategy.notes`); with no stated priority, cover each title to the same depth.
- Location filters: `targets.locations`, plus Remote when `targets.remote` allows it. Keep a Remote result only when the JD allows the user's country.
- Freshness:
  - **Backfill** (first run, or after a long gap): posted within the last 2 months.
  - **Daily**: posted in the last 24 to 48 hours.
  Record which window the run used in the hand-back.

## Identity and dedup

- The canonical posting is the employer board URL (`job-boards.greenhouse.io/<slug>/jobs/<id>` or `boards.greenhouse.io/<slug>/jobs/<id>`); the numeric ID is the requisition. Store that URL, not the MyGreenhouse wrapper.
- Look up `urlContains: ["/jobs/<id>"]` and `requisitions: ["<id>"]` with `dedup-lookup.mjs`. An exact match means skip, not re-import.
- New rows: `create` command (Record ID `JB-<uuid>`), channel `Greenhouse`, queue `Requirements review`, stage `Not applied`.

## Fences

Act on the `holds` the dedup lookup reports before anything else. Held companies and active referral contacts never get a direct application; record them only through the hold manifest flow in `AGENTS.md`, or leave them for the user.

## Apply

- Greenhouse forms: attach the default resume with Nook `uploadFile`; open React-Select comboboxes via the toggle button and pick scoped `[role="option"]` items. Answers from `profile/application-profile.json`; voluntary demographics only as recorded there.
- reCAPTCHA: hand the tab to the user with Nook `handoff` and stop.
- Proof: the Greenhouse confirmation page for that job, or the role-specific receipt email. Then `Applied` plus the `applied` timeline entry with `source` naming Greenhouse and the evidence.
- Restrictive networks may TLS-reset Greenhouse; try another network rather than retrying blindly.

## Clean tab

Hide or dismiss irrelevant, out-of-band, location-ineligible, held and already-applied results with MyGreenhouse's own control where it offers one, so saved searches and recommendations stay useful. If no control exists, skip and record the reason. Pace 1.5 to 2 s.

## Hand-back

Window used, counts (seen, already tracked, new research rows, applied, hidden, blocked), new companies worth adding to `profile/watch.json` (for the user to approve), tracker IDs written.
