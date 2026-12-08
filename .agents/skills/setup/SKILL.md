---
name: setup
description: Interview the user one section at a time to create or update their private profile/ folder (resume and evidence ledger, targets, strategy, job boards, referrals and holds, application answers, tools). Use on first run, when another skill reports a missing profile, or as /setup <section> to redo one section.
---

# Setup

This skill builds the gitignored `profile/` folder (or the folder named by `PROFILE_DIR`) that every other skill reads. It is an interview, not a form fill.

## Rules

- One section at a time. Ask, wait, then move on. Never batch every question into one message.
- Never pre-fill. Do not guess values from the machine, git config, Gmail, the browser or earlier conversations. Start each field empty; offer the template's default only where one exists (`followUpDays`, `staleDays`, CDP ports) and say it is a default.
- A field the user is unsure about stays empty, or `ask-every-time` where the template uses it. Skipping is always fine.
- Write nothing until the recap is confirmed. Then copy missing templates from `profile.example/` into `profile/` and write only the files the user confirmed.
- Never commit `profile/`. Never print secrets or passwords. Never send messages, apply or change accounts during setup.
- Set `confirmedOn` (today, `YYYY-MM-DD`) in `profile.json` and `application-profile.json` when those files are written.

## Arguments

- `/setup` runs every section in order. If `profile/` already exists, show which files exist and ask whether to update section by section or start over. Starting over never deletes; it renames the old folder to `profile.bak-<date>/` after confirmation.
- `/setup <section>` runs one section, then its recap and confirmation. Sections: `resume`, `targets`, `strategy`, `boards`, `referrals`, `application`, `tools`.

## Sections

### 1. resume: resume and evidence ledger

- Ask for the path of each resume file to use for applications. Copy them into `profile/resumes/` with their bytes unchanged; never regenerate or edit a resume. Ask which one is the default and store its file name in `application-profile.json` → `applicationPolicy.resumes.default`.
- Build `profile/evidence/claim-ledger.md` from the template with the user. Read the resume, propose one row per claim (role, project, metric, skill) and ask the user to confirm the evidence for each. Drop claims the user cannot back. A claim stays out of applications until it is in the ledger.
- Fill `screening.json` from the confirmed resume: `experienceStart` (month the user's professional experience began), `skills`, `targetTitles`. Set `date` to today and `generatedFrom` to the resume file names.

### 2. targets

Ask for `profile.json` → `targets`: titles, seniority, locations, remote preference (`remote`, `hybrid`, `onsite` or `ask-every-time`), industries, companies or kinds of work to avoid, `payFloor` (a number in the currency and unit set in the application section, or empty for no pay screening) and `maxRequiredYears` (skip roles asking for more experience than this; empty to skip). Mirror the preferred locations into `screening.json` → `locations.preferred`.

Ask for `profile.json` → `locale` in the same pass:

- `country`: the home country for location screening (for example `India` or `United States`). Places in it read as home, named places elsewhere read as abroad, and job boards that need a country site (JobSpy's Indeed and LinkedIn) use it. Empty means only the preferred locations pass and every other place is unknown.
- `timeZone`: an IANA zone such as `Asia/Kolkata` or `America/New_York`. It sets the tracker's calendar day for applied and next-action dates. Empty uses the system zone.
- If the user takes remote roles in their country, add a preferred entry named `<country> remote` (for example `India remote`) to `screening.json` → `locations.preferred`, and to `watch.json` → `locations` with the remote labels that count as aliases (the country name, `anywhere`, `worldwide`).

### 3. strategy

Ask for `profile.json` → `strategy`: weekly application goal, preferred channels (direct ATS, boards, referrals, recruiters), `followUpDays` (default 7), `staleDays` (default 21), `applyMode` and free-form notes. `applyMode` is `recommend-only` (the default: board skills screen and list recommendations, and every application or hide waits for the user's approval) or `auto-apply` (board skills that support it may apply to grounded roles and hide mismatches without asking first). Explain both and record the user's choice; never default to `auto-apply`.

### 4. boards

- Show the boards in `boards.json` and ask which to enable. For each enabled board, ask for its saved searches as plain keywords plus location, and store them under `searches`.
- Show the public sources in `watch.json` and ask which to enable, with the titles and locations to watch.
- Mention that each board has a skill under `.agents/skills/<board>-research/` and that sign-in happens in Nook (tools section).

### 5. referrals: referrals and company holds (opt-in)

- Explain both fences first. A company hold keeps chosen employers in research only, never applied to, until the user lifts it. A referral fence blocks other channels at a company while a named contact is the route; the user sets which contacts count and any outreach rules.
- Ask whether to turn on either. If not, leave `holds.json` and `referrals.json` with `enabled: false` and move on.
- If holds are on: ask for the rule in one sentence and each company (name plus aliases). Set `enabled: true`, `version: 1`.
- If referrals are on: ask for each contact's company and the contact's name or label as the user wants it stored. Ask for the user's own rules (for example which contacts count as a route, and whether skills may send messages or referral requests) and store them in `rules` as the user states them; the template's `rules` is empty and has no default. Never contact anyone during setup.
- Ask for any hosts where browser actions must stop (`browser-action-holds.json` → `hosts`).

### 6. application: reusable application answers

Walk `application-profile.json` group by group: identity, contact, education, employment, compensation, preferences, then `applicationMessage` and `applicationPolicy`. For each group, list its fields, then ask. Keep `ask-every-time` for anything the user wants asked per application (demographics, date of birth, compensation figures are good candidates). Fill `skillExperienceYears` only with years the ledger supports. Leave `technicalAnswers` and `employerSpecificAnswers` empty; they grow as applications ask questions.

### 7. tools

Check each tool, report what is present, and ask before storing anything.

- Nook: check whether its MCP tools are available in this session. If not, point to installing [Nook](https://github.com/satyasaibhushan/Nook) and connecting its MCP server, then ask the user for the names of the two spaces to use: `apply` (signed in to the boards and Gmail) and `scout` (research). Store them in `profile.json` → `nook.spaces`. For the ATS vault, ask where Nook keeps its MCP token file and suggest setting `NOOK_MCP_TOKEN_FILE` in `.env`.
- Chrome for Testing over CDP (LinkedIn and Wellfound capture scripts): confirm or change `cdp.linkedin` (default `http://127.0.0.1:9223`) and `cdp.wellfound` (default `http://127.0.0.1:9222`). Loopback only.
- Gmail: check whether a Gmail connector is authenticated in this session. If not, note that triage can run in Gmail web through the Nook `apply` space.
- Keychain vault: on macOS, confirm `/usr/bin/security` exists and that `contact.email` is set (the vault uses it as the account). Run `node scripts/ats-vault.mjs list` to show the empty index.
- AI assists: report which provider would be picked, in order `claude` CLI, `codex` CLI, `OPENAI_API_KEY`, then off. Offer `AI_PROVIDER` in `.env` to force one. Never ask for or print an API key in chat; tell the user to put it in `.env` themselves.

## Recap and write

After the last section in this run, show a recap grouped by file: each field set, each field left empty or `ask-every-time`, and the files that will be created. Mask contact details and compensation in the recap (show only that they are set). Ask for confirmation. On yes, write the files, run `npm run --silent tracker -- list > /dev/null` to check the tracker opens, and tell the user the next steps: `npm start` for the tracker UI and `/today` for the daily list.
