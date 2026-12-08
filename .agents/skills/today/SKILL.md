---
name: today
description: Build today's job-hunt to-do list from the local tracker (assessments due, parked manual applications, follow-ups due, stale records, housekeeping). Read-only; it writes to the tracker only after the user confirms each change.
---

# Today

Check that `profile/profile.json` exists (or the folder named by `PROFILE_DIR`). If not, stop and point to `/setup`.

## Read

1. Read `profile/profile.json` → `strategy.followUpDays` (default 7) and `strategy.staleDays` (default 21).
2. Write `node scripts/tracker/cli.mjs list` to a file in a temporary directory outside the repository and read it from there. Use today's date in the user's time zone (`application-profile.json` → `identity.timeZone`, else the machine's).
3. Ignore records that are `archived` or in a closing stage (`Rejected`, `Withdrawn`) unless a section below says otherwise.

## Sections

List each item as `company · role · stage · record ID` plus the one-line reason. Skip a section that has no items. Oldest or most overdue first.

1. **Assessments and interviews due.** Stage `Assessment`, `Interviewing` or `Recruiter screen` with `nextActionDate` today or earlier, or a latest timeline entry of kind `assessment` or `interview` without a later entry.
2. **Parked manual applications.** Stage `Preparing` or `Not applied` that are shortlisted or starred, or have a `nextAction` mentioning a manual apply, CAPTCHA, handoff or questionnaire. Include the source URL.
3. **Follow-ups due.** Records past `Applied` with `nextActionDate` today or earlier. Show the `nextAction` text as written.
4. **Missing next actions.** Applied or later records with no `nextAction` or no `nextActionDate`. Suggest a real dated action: `lastContactAt` (or `appliedAt`) plus `followUpDays`.
5. **Stale.** Applied or later records with no contact and no timeline entry for more than `staleDays`. Suggest one: a follow-up, or closing as no response, which the user decides.
6. **Housekeeping.** Records where the stage and the timeline disagree (Applied without an `applied` entry, Rejected without a `rejected` or `closed` entry), placeholder close reasons, or `nextAction` text like "await response". If holds are enabled, run `npm run --silent tracker -- export-holds` and flag held records with a pending application action.

End with counts per section and, if `strategy.weeklyApplicationGoal` is set, applications recorded this week (`appliedAt` since Monday) against the goal.

## Writes

Nothing is written by default. When the user picks items to act on, build each change as a tracker command under the contract in `AGENTS.md`: a fresh `requestId`, the current `version` from `npm run tracker -- get <id>`, and a timeline entry appended to the existing array when a date or stage changes. Show the exact patch, wait for confirmation, then run `npm run tracker -- command <file>` with the command file in a temporary directory outside the repository. On a 409, re-read and rebuild; never bump the version blindly. Never mark anything Applied without the proof the contract requires, and never send messages or applications from this skill.
