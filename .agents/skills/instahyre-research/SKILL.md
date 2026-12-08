---
name: instahyre-research
description: Discover, screen, apply and log Instahyre roles (Recommended and Search tabs, native 1-click and sourced external ATS) into the local tracker.
---

# Instahyre research and application workflow

Use the repository's `AGENTS.md` tracker contract and the Keychain ATS vault (`scripts/ats-vault.mjs`). Read [job-board-shared/RULES.md](../job-board-shared/RULES.md) for the profile check, clean-tab rule, screening, grounding, dedup and proof gate shared by every board.

## Discovery surfaces (check both)

Cover **both** surfaces instead of only the recommended feed:

1. **Recommended / matching opportunities tab** (`matching=true` / Opportunities feed).
2. **Search tab**: one targeted search per title in `profile/profile.json` → `targets.titles`, across `targets.locations` (plus remote when allowed). Weight titles as the profile says (`targets.titles` order or a priority in `strategy.notes`); with no stated priority, cover each title to the same depth.

Deduplicate across both tabs by Instahyre job ID (`job-<id>`) and against the tracker with the targeted lookup. Put every captured ID in one file: `{"ids":["IH-<id>"],"urlContains":["job-<id>"]}`, then `node .agents/skills/job-board-shared/dedup-lookup.mjs FILE`. Imported rows may carry another ID prefix, which is why the URL fragment matters. Use `npm run tracker -- get <id>` only for the record you are about to update.

## Fences and screening

1. Act on the `holds` the dedup lookup reports before any application; held companies never enter apply waves.
2. Screen in two stages:
   - Stage 1: a hard gate over card metadata (title, location, experience, posted pay) against the profile targets.
   - Stage 2: read the full JD and score fit (`apply`, `keep`, `drop`) against `profile/evidence/claim-ledger.md`. The tracker's AI fit check can help when an AI provider is configured; it never replaces reading the JD.
3. Separate **native 1-click Instahyre roles** from **sourced external-ATS roles** (`is_sourced` / external redirect).

## Native 1-click application waves

- Shard native roles across parallel delegates, each with its own named Nook tab and `logins` set to `nook.spaces.apply`. Never sign out or visit logout URLs.
- Reload-verify the 1st, 10th and 20th submission in each shard to confirm `"Application sent!"` persists after reload.
- Close all Nook tabs when each shard finishes and sync verified submissions into the tracker with `appliedAt` and a matching `timeline` entry.

## Sourced external-ATS applications

Answer every form from `profile/application-profile.json` (names exactly as written there, voluntary demographics only as recorded there) and attach the default resume from `profile/resumes/`.

- **Workday (per-company tenant accounts):**
  - Generate or reuse a unique password per host with `node scripts/ats-vault.mjs ensure --host <host> --company <name>`. It is stored in the macOS Keychain and indexed without secrets in `profile/ats-accounts.json`.
  - Drive Workday in-process with `readAtsPassword` so passwords never touch chat, logs or MCP tool args. **Never call Nook `snapshot` while a password input is populated.**
  - Never touch the hidden honeypot field ("Enter website. This input is for robots only"). Use unpadded month digits (`8`, not `08`). Clean up resume-autofill artifacts (missing company/location/dates or stray headers) before Review.
  - Verify both `"Application Submitted"` and the Candidate Home status (`In Progress` / `We Are Reviewing Your Application`) before logging `Applied`.
- **Greenhouse:** attach the resume with Nook `uploadFile`; open React-Select comboboxes via their toggle button and select scoped `[role="option"]` items (`mousedown` + `click`). Hand off with Nook `handoff` if reCAPTCHA is present.
- **Lever:** attach the resume with Nook `uploadFile`, wait for `"Success!"`, then re-check Email and structured Location (Lever autofill can clear them; type the city and pick `#location-0`). Hand off if hCaptcha is present.
- **Cornerstone OnDemand (CSOD):** enter the legal name exactly as on the user's ID document on Step 1, numeric-only salary on Step 2, upload the resume with `uploadFile({ click: true })`, and set proficiency on every resume-parsed skill. Confirm `"You've successfully submitted your Application!"` and the Thank You page.
- **TurboHire:** a Google One Tap iframe may cover `"Sign in to apply"`; use `clickElement({ force: true })`. Read the email OTP from the Gmail tab, attach the resume via `uploadFile`, and confirm the `"Applied"` button state.
- **iCIMS:** forms live inside the same-origin `#icims_content_iframe` (where `uploadFile` cannot reach) and gate login and submit with hCaptcha. Hand the tab to the user to clear hCaptcha, prefill fields inside the iframe, copy the Keychain password with `ats-vault.mjs copy --host <host>`, let the user pick the PDF, paste and submit, clear the clipboard (`pbcopy < /dev/null`), and confirm `"Your application was submitted successfully."`.
- **Network note:** Greenhouse, Lever, iCIMS and TurboHire may TLS-reset on restrictive networks (`curl` exit 35); try another network before assuming those URLs are dead.

## Clean tab

After each wave, Recommended should hold only roles still worth the user's look. Mark every irrelevant, out-of-band, held-company or already-applied opportunity with Instahyre's `Not interested` control (re-read the card's job ID and title first; pace 1.5 to 2 s; stop on 406/429 or a challenge). Sourced external-ATS roles stay until applied or screened out. Report seen, applied, not interested, kept and blocked per surface.
