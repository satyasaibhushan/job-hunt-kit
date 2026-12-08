---
name: hirist-research
description: Work Hirist's Recommended and Search tabs track by track in one Nook tab, 1-click apply with grounded screening answers after the saved-resume gate, clean irrelevant cards, and sync proof-backed results into the local tracker.
---

# Hirist research and applications

Read [job-board-shared/RULES.md](../job-board-shared/RULES.md) first. This file covers what is specific to Hirist.

## Resume gate (blocks applying)

Hirist 1-click apply sends whatever resume is saved on the Hirist profile. Before the first apply wave in a session:

1. Download the saved resume from the Hirist profile into a temp dir outside Downloads and the repo, and compare its `sha256` with the file named in `application-profile.json` → `applicationPolicy.resumes.default`.
2. Match: apply may proceed. Mismatch or no download: stay capture-only and ask the user. Never replace the saved resume without the user's decision. File size alone is a correlation, not identity.

Capture, screening, dedup and cleaning may run while the gate is closed.

## Access

Nook with `logins` set to `nook.spaces.apply`, one tab (for example `hirist`). Never sign out. Stop on CAPTCHA or a sign-in wall.

## Surfaces and tracks

1. **Recommended** tab: read to the end, unique job IDs against the shown count.
2. **Search** tab, one track per title or skill cluster from `profile/profile.json` → `targets.titles`, across `targets.locations`. Weight titles as the profile says (`targets.titles` order or a priority in `strategy.notes`); with no stated priority, cover each title to the same depth. Set the experience filter around the user's seniority.

## Identity and dedup

- Canonical URL `https://www.hirist.tech/j/<slug>-<numeric ID>`. New Record IDs `HI-<numeric ID>`, channel `Hirist`.
- Look up `ids: ["HI-<ID>"]` plus `urlContains: ["-<ID>"]`, since imported rows may carry another prefix.

## Apply (only after the resume gate passes)

1. Full JD read, fences checked, shared screening applied.
2. 1-click apply. Screening prompts (notice, current and expected pay, years per skill, location) come only from `profile/application-profile.json` and the claim ledger. An ungrounded prompt stops that role.
3. Proof: the card or JD shows `Applied` after reload, or the role is listed under applied jobs. Then write `Applied` plus the `applied` timeline entry.
4. Recruiter chats or "recruiter viewed" notices are not application proof.

## Clean tab

Mark irrelevant, out-of-band, held or already-applied roles with Hirist's `Not interested` (or hide) control so Recommended ends clean. Re-read the card before each click, pace 1.5 to 2 s, stop on 406/429.

## Hand-back

Gate status, counts per track (seen, applied, kept, hidden, blocked), tracker IDs written, Gmail sweep result.
