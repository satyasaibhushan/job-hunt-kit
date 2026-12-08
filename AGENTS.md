# Repository guidance

job-hunt-kit is a local job tracker plus agent skills for searching boards, applying and keeping a clean pipeline. Everything personal lives in the gitignored `profile/` folder (or `PROFILE_DIR`). The tracked `profile.example/` holds empty templates only.

- Before any skill runs, check that `profile/profile.json` exists (or the folder named by `PROFILE_DIR`). If it does not, stop and point to `/setup`.
- Never invent resume claims, job rows, application status, answers or missing file contents. Leave unknowns empty and ask.
- Never commit anything from `profile/`, `data/` or `.env`. The pre-commit hook runs `npm run leak-scan`; do not bypass it.
- Keep downloads, captures, command files and intermediate documents in a task-specific temporary directory outside the repository and outside Downloads. If a tool forces a download into Downloads, move only that task's file immediately.
- `npm ci`, then `npm test` for unit and skill tests. `npm run test:browser` builds the UI with the synthetic fixture profile and runs the browser tests.

## Profile files

| File | Holds |
| --- | --- |
| `profile.json` | targets (titles, seniority, pay floor, locations, remote), strategy (follow-up and stale days), Nook spaces, CDP ports |
| `application-profile.json` | confirmed form answers. `ask-every-time` means stop and ask before filling |
| `evidence/claim-ledger.md` | every claim an application may make, with its evidence |
| `resumes/` | the exact resume files to upload. Preserve bytes; never regenerate |
| `boards.json`, `watch.json`, `screening.json` | board searches, public watch sources, screening keywords |
| `holds.json`, `referrals.json` | opt-in company holds and referral fences. Ignored unless `enabled: true` |
| `browser-action-holds.json` | hosts where browser actions must stop for the owner |
| `ats-accounts.json` | non-secret ATS account index written by `scripts/ats-vault.mjs` |

Prefer the latest confirmed value in `application-profile.json` over anything inferred from a resume or an older answer.

## Tracker contract

The tracker is one JSON file (`data/jobs.json`, or `TRACKER_STORE`) shared by the UI (`npm start`, port 4317 or `TRACKER_PORT`) and the CLI. Both go through the same service, so writes are idempotent and versioned. The tracker records what happened; it never submits applications or sends messages.

- `npm run tracker -- list` reads jobs. `get <id>` reads one job with source evidence and recent activity. `command <JSON-file>` applies a create, update or import as actor `agent`. `export` writes CSV to stdout (run `node scripts/tracker/cli.mjs export` directly when redirecting, so npm log text stays out of the CSV). `import <CSV-file>` adds new rows and never overwrites live edits.
- Create: `{"action":"create","requestId":"<UUID>","job":{"company":"...","role":"..."}}`.
- Update: `{"action":"update","requestId":"<UUID>","id":"<record ID>","version":3,"patch":{"nextAction":"...","nextActionDate":"YYYY-MM-DD"}}`.
- Every command carries a stable `requestId`. After an uncertain response, retry the identical command with the same requestId. Updates need the current `version`; on a 409, re-read the job and rebuild the patch. Never blind-retry with a bumped version.
- Track actions only after they happen. Before marking a role Applied, require evidence tied to that exact posting: a submission receipt, an authenticated Applied state, a role-specific recruiter acknowledgement, or the owner's confirmation. Recommendations, match scores and a receipt for another posting at the same company are not proof. Without proof, keep the role out of the pipeline and create no follow-ups that imply an application.
- Record every application event as a `timeline` entry in the same update that changes the stage or a date (`appliedAt`, `lastContactAt`, `advancedAt`, `closedAt`), so the record and its history never disagree.
- A timeline entry is `{"date":"YYYY-MM-DD","kind":"...","title":"...","detail":"...","lesson":"...","source":"..."}`. `date`, `kind` and `title` are required. Kinds: `applied`, `message-in`, `message-out`, `follow-up`, `assessment`, `interview`, `offer`, `rejected`, `withdrawn`, `closed`, `note`. Titles are at most 140 characters; put the rest in `detail`.
- An update replaces the whole `timeline` array. Read the job, append the new entry to the current array and write it back with the current version. Never drop, reorder or rewrite earlier entries.
- `lesson` holds only observations backed by evidence (a reply, a rejection reason, a measured response time). Label a guess as a hypothesis. Leave it empty when nothing is learned yet.
- Human outcomes go in `timeline` and `notes`. Operational material (capture details, screening output, raw source text) goes in `sourceNotes` and `sourceEvidence`.
- `nextAction` is a real action with a date in `nextActionDate`, such as "Follow up with the recruiter by email". Never write "await response"; if nothing is due, date the point where a follow-up would be reasonable (`strategy.followUpDays`).
- Leave `closeReason` empty when the employer gave no reason. Never write placeholder text. Put where the outcome was observed in the timeline entry's `source`.
- Example: record a reply and the next step together: `{"action":"update","requestId":"<UUID>","id":"<record ID>","version":4,"patch":{"lastContactAt":"2026-11-08","nextAction":"Send availability for the screening call","nextActionDate":"2026-11-10","timeline":[<every existing entry>,{"date":"2026-11-08","kind":"message-in","title":"Recruiter asked for screening availability","source":"Email thread, 8 Nov"}]}}`.
- When capturing a job, keep the source description, requirements, skills, company metadata and source URL with a capture timestamp. Keep source notes separate from personal notes.

### Holds (opt-in)

Holds apply only when `profile/holds.json` or `profile/referrals.json` has `enabled: true`. Otherwise no company is fenced.

- `npm run --silent tracker -- export-holds` exports the hold manifest version and the exact Record IDs in the `Major company hold` queue. Updates that move a job into or out of that queue need `holdManifest: {"version":<n>,"jobIds":["<record ID>"]}` plus the current job version.
- Add companies to `holds.json` only with the owner's explicit approval, and bump its `version` when the scope changes. A matching employer name alone does not approve a posting.
- A referral fence means: do not apply or message through another channel while the named contact is the route. Any further rules come from `referrals.json` → `rules`; never send messages or referral requests on the owner's behalf without their approval.

## Discovery and AI assists

- `npm run discover` previews JobSpy captures; `--import` adds new Research records only when authorized. `npm run watch` checks the public sources enabled in `watch.json`.
- AI assists are suggestions only. The provider is detected in order `claude`, `codex`, `OPENAI_API_KEY`, then off; set `AI_PROVIDER` to force one. Save fit notes only when the owner chooses.

## Browser work with Nook

Board and ATS automation runs in [Nook](https://github.com/satyasaibhushan/Nook) through its MCP server.

- Pass the space names from `profile.json` `nook.spaces` as `logins` (`apply` for applications, `scout` for research). Never sign out, visit logout URLs or revoke sessions in a logins space.
- Pass a stable `workspace` name (the board or wave) on the first call, and the same name after a reconnect. Keep each workspace under 10 tabs, reuse one tab per job and close tabs once a submission is confirmed.
- When only the owner can continue (CAPTCHA, sign-in, OTP, a file pick inside an iframe), call `handoff` with the tab and a one-line reason and show the link it returns.
- Attach resumes with `uploadFile`, using the exact file from `profile/resumes/`. `uploadFile` does not reach into iframes or shadow DOM; fill fields inside a same-origin iframe or hand off.
- Respect `browser-action-holds.json`: stop on any listed host.
- LinkedIn and Wellfound capture scripts talk to a Chrome for Testing instance over CDP at `cdp.linkedin` and `cdp.wellfound` in `profile.json` (loopback only).

## ATS accounts

Workday and other per-company ATS tenants each need their own account.

- `node scripts/ats-vault.mjs ensure --host <host> --company <name>` creates or reuses a unique strong password in the macOS Keychain under `job-hunt-kit-ats:<host>`, with the email from `application-profile.json`. `list` shows the non-secret index; `copy --host <host>` puts the password on the clipboard.
- Never print, echo, commit or pass ATS passwords in chat, logs or MCP tool arguments. Read them in-process via `readAtsPassword` and `createNookClient` (needs `NOOK_MCP_TOKEN_FILE`). Never take a Nook `snapshot` while a password input is populated. Clear the clipboard (`pbcopy < /dev/null`) right after a manual paste.
- Workday quirks: never fill the hidden honeypot field ("Enter website. This input is for robots only"), use unpadded month numbers (`8`, not `08`), and check experience and education entries after resume autofill before Review.

## Gmail triage

Use a Gmail connector when one is authenticated, or Gmail web in a Nook tab with the `apply` logins space.

- LinkedIn emails with subjects starting `Your application to <Role> at <Company>` are usually rejections. Open each to confirm the outcome, then sync that exact posting as Rejected with a `rejected` timeline entry. Application receipts say `<name>, your application was sent to <Company>`.
- After every apply wave, sweep the Primary and Updates tabs. Archive pure receipts, job-alert digests, resume-viewed notices, consumed OTP and welcome emails, and rejections once recorded. Keep only emails that need the owner: recruiter replies, assessments, interview invites and blocked questionnaires. Sync any new rejections or replies to the tracker.
- Archive, never delete. Bulk archive in Gmail web can fail to persist, so archive single threads with real clicks and verify after a full reload.
- Fill emailed questionnaires only from the application profile and claim ledger. Leave the email in the inbox when it hits a CAPTCHA or asks something ungrounded.

## Profiles on job boards

- Inspect each site's current profile and its actual upload fields before editing. A resume upload is not a cover-letter upload. Re-read saved text and the uploaded file before marking a site updated.
- Before asking about years of experience, check the claim ledger and `skillExperienceYears`. Ask only when the evidence leaves a real gap.
