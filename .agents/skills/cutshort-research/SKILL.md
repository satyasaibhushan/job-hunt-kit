---
name: cutshort-research
description: Capture, screen, apply and clean the signed-in Cutshort feed and searches in one Nook tab, finish the post-apply questionnaire emails, and sync proof-backed applications into the local tracker.
---

# Cutshort research and applications

Read [job-board-shared/RULES.md](../job-board-shared/RULES.md) first: profile check, tabs, clean-tab rule, screening, grounding, dedup and proof-gated sync apply here unchanged. This file covers only what is specific to Cutshort.

## Access

- Nook with `logins` set to `nook.spaces.apply` from `profile/profile.json`, one named tab (for example `cutshort`), reused for the feed, searches, JDs and conversations. A second tab only for Gmail questionnaires.
- Never sign out. Stop on CAPTCHA or a sign-in wall and report it.

## Surfaces, in order

1. **Signed-in feed** (`cutshort.io/jobs`, the recommended list). Scroll to the end; count unique job IDs against the visible total before claiming coverage.
2. **Searches**, one per target title in `profile/profile.json` → `targets.titles`, each across `targets.locations` (plus remote when `targets.remote` allows it). Weight titles as the profile says (`targets.titles` order or a priority in `strategy.notes`); with no stated priority, cover each title to the same depth.
3. **Conversations** at `cutshort.io/profile/candidate-conversations`: recruiter messages, application state and pending questionnaires. Read every unread thread; recruiter replies go to the user, never auto-answered.

## Identity and dedup

- Canonical URL: `https://cutshort.io/job/<Title-Company-slug>-<8-char ID>`. The 8-character suffix is the job ID.
- New Record IDs use `CS-<8-char ID>`, channel `Cutshort`. Look up by `urlContains: ["<8-char ID>"]` as well as `ids: ["CS-<ID>"]` with `dedup-lookup.mjs`, since imported rows may carry another ID prefix.

## Apply

1. Screen with the shared rules and the full JD. Check the fences in the dedup lookup before every apply.
2. Apply on Cutshort only for relevant, grounded roles. If the apply form asks a question with no grounded answer, stop that role and log it for the user.
3. Proof: the job page shows the applied state after a reload, or the role appears in conversations/applications. Then write `Applied` with an `applied` timeline entry whose `source` names Cutshort and the evidence.
4. An external "apply on company site" link is not a Cutshort application. Log it as a research row with the redirect URL.

## Questionnaire emails (post-apply)

Cutshort sends a custom questionnaire email per application to the address in `application-profile.json` → `contact.email`.

- Open it in the Gmail tab (Nook Gmail web, or a read-only Gmail connector for finding it), follow the questionnaire link, fill grounded answers from `profile/application-profile.json`, the claim ledger and the resume, submit, then archive the email.
- Leave the email in the inbox when it hits a CAPTCHA or asks an ungrounded question; list it in the hand-back.
- Notice and availability come from the application profile's `employment` section.

## Clean tab

After each surface, every card still showing should be worth the user's look. Use Cutshort's own negative control on irrelevant, out-of-band, held or already-applied cards. The label has varied (`Not interested`, `Hide`, `Not relevant`); inspect the DOM the first run and confirm the card leaves the list. Pace 1.5 to 2 s between clicks.

## Hand-back

Counts per surface (seen, applied, kept, hidden, blocked), every questionnaire completed or left for the user, tracker IDs written, and the Gmail sweep result.
