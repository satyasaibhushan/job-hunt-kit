# job-hunt-kit

A local job tracker plus agent skills for running a job search from Claude Code or Codex CLI. The tracker is a small web UI and CLI over one JSON file on your machine. The skills search job boards, screen roles against your own targets, help fill applications from answers you confirmed, and keep the pipeline honest: nothing is marked Applied without proof.

## Requirements

- macOS (the ATS password vault uses the Keychain)
- Node 22 or newer
- Claude Code or Codex CLI for the skills
- Optional: [Nook](https://github.com/satyasaibhushan/Nook) with its MCP server connected, for board and ATS automation; Chrome for Testing with remote debugging for the LinkedIn and Wellfound capture scripts

## Start

```sh
git clone <this repo> job-hunt-kit
cd job-hunt-kit
npm ci
npm run hooks   # pre-commit hook: blocks profile/ and data/, runs the leak scan
```

Then open the folder in your agent and run `/setup`. It interviews you one section at a time (resume and evidence ledger, targets, strategy, job boards, referrals and holds, application answers, tools) and writes your private `profile/` folder only after you confirm a recap. `/setup targets` reruns one section.

```sh
npm start       # builds the UI and serves the tracker on http://127.0.0.1:4317
```

## Daily loop

1. `/today`: assessments and interviews due, parked manual applications, follow-ups due, stale records and housekeeping. Read-only until you confirm a change.
2. Run a board skill, for example `/linkedin-research` or `/naukri-research`. Each one screens against your profile, checks the tracker for duplicates and fences, and records applications only with proof.
3. After an apply wave, triage Gmail: sync rejections and replies to the tracker, archive receipts. The rules are in `AGENTS.md`.
4. Review the pipeline in the UI and keep every open record's next action dated.

The tracker CLI does the same as the UI: `npm run tracker -- list | get <id> | command <file> | export | import <csv> | export-holds`. Every write carries a `requestId` and the record's current `version`. `npm run discover` and `npm run watch` preview new roles from JobSpy and public sources.

## Privacy model

- Everything personal lives in `profile/` (resumes, answers, targets, holds) and `data/` (the tracker store). Both are gitignored, and the pre-commit hook refuses them.
- `profile.example/` holds empty templates. Skills read `profile/`, or the folder named by `PROFILE_DIR`.
- `npm run leak-scan` checks tracked files for emails, phone numbers, home paths, keys and anything in your own denylist (`LEAK_DENYLIST`, one term per line, kept outside the repo). Add `-- --history` to scan every commit.
- ATS passwords are generated per host and stored only in the macOS Keychain. The index in `profile/ats-accounts.json` holds hosts and account names, never passwords.
- Nothing here sends messages or submits applications on its own. Skills stop for you on CAPTCHAs, sign-ins and anything not grounded in your profile.

## Configuration

Put these in a gitignored `.env` file as needed; all are optional.

| Name | Purpose |
| --- | --- |
| `AI_PROVIDER`, `AI_MODEL` | Force the AI assist provider (`claude`, `codex`, `openai`, `off`) and model. Detected in that order by default |
| `OPENAI_API_KEY` | Used only when the provider is `openai` |
| `PROFILE_DIR` | Profile folder (default `profile/`) |
| `TRACKER_STORE`, `TRACKER_PORT` | Tracker JSON file (default `data/jobs.json`) and port (default 4317) |
| `DIST_DIR` | Build output folder (default `dist/`) |
| `LEAK_DENYLIST` | Path to your private leak-scan denylist |
| `NOOK_MCP_TOKEN_FILE`, `NOOK_MCP_URL` | Nook MCP token file and endpoint, used by `scripts/ats-vault.mjs` |

## Tests

`npm test` runs the unit and skill tests. `npm run test:browser` builds the UI against a synthetic profile and runs the browser tests (needs `npx playwright install chromium` once).

## License

MIT
