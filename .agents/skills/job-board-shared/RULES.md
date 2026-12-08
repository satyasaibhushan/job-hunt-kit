# Shared job-board rules

Every board skill in `.agents/skills/*-research/` follows these rules. The repository's `AGENTS.md` tracker contract still governs; this file collects the parts every board repeats.

Before anything else, check that `profile/profile.json` exists (or the folder named by `PROFILE_DIR`). If it does not, stop and point the user to `/setup`.

## Browser and tabs

- Nook MCP with `logins` set to the space named in `profile/profile.json` → `nook.spaces.apply` (or the board's documented approved browser). One named tab per delegate, reused for list and detail pages; max 2 tabs when Gmail is also open. Cap concurrent browser delegates at 4 to 5.
- Never sign out, visit logout URLs or revoke sessions: Nook copies the user's real cookies.
- Never call Nook `snapshot` while a password field is populated.
- Stop on CAPTCHA, bot-protection interstitials, "verify you are human", HTTP 403/406/429 bursts, or an unexpected sign-in wall. Record the blocker, use Nook `handoff` if the user must clear it, and do not route around it with another access method.
- Close the delegate's tabs (`closeTabs`) when the run ends.

## Clean-tab rule

Feeds should end each run containing only roles still worth a look. For every card in a processed feed or tab:

1. **Relevant and grounded:** apply (when `profile.json` → `strategy.applyMode` is `auto-apply` or the user approved this batch) or keep for review.
2. **Irrelevant, out of band, below the pay floor, wrong stack, wrong location, held company, or already applied:** use the board's own negative control (`Hide`, `Not interested`, `Dismiss`, `Hide company`), whichever the board names.
3. **External redirect** (company ATS): log it as a research row with the redirect URL; do not hide it until it is applied or screened out.

Rules for negative controls:

- Re-read the exact card (ID, title, company) before each click. Never hide a saved card or a role the user asked to keep.
- Pace clicks 1.5 to 2 seconds apart. On HTTP 406/429 or a rate-limit banner, stop the batch, wait, and re-read state; do not retry blindly.
- A hide is a board action, not a tracker change. Never archive or delete tracker records because a card was hidden.
- Report counts: seen, applied, kept, hidden, skipped (with reason), blocked.

## Screening

The user's own criteria live in the profile. Read them at the start of each run; never assume defaults.

- Targets: `profile/profile.json` → `targets` (titles, seniority, locations, remote, industries, avoid, `payFloor`, `maxRequiredYears`).
- Fit signals: `profile/screening.json` (experience start, preferred locations, skills). The tracker's fit column uses the same file.
- Pay: `payFloor` applies to a posted maximum, in the currency and unit of `application-profile.json` → `compensation`. `Not disclosed` is unknown, not low. An empty floor means do not screen on pay.
- Experience: drop roles whose mandatory minimum exceeds `maxRequiredYears` when it is set.
- Fences: run every company through the dedup lookup below. It reports company holds (`profile/holds.json`) and active referral contacts (`profile/referrals.json`), each only when that file has `"enabled": true`. Keep held companies in research through the hold manifest flow in `AGENTS.md`; never apply to them.
- Read the full JD before applying. Titles and categories lie.

## Grounding and no fabrication

- Answers come from `profile/application-profile.json`, `profile/evidence/claim-ledger.md` and the resume named in `applicationPolicy.resumes.default` (a file under `profile/resumes/`). Never invent years in a technology, a degree, a certification, a visa or a salary figure.
- Use the legal and preferred names exactly as the application profile spells them. Notice and availability come from its `employment` section.
- When `applicationPolicy.resumes.exactBytesOnly` is true, upload that exact file. Verify a board's saved resume before using it.
- An ungrounded custom question (portfolio links not on file, a specific number with no evidence, a legal attestation) stops that application. Log it for the user instead of guessing.

## Dedup lookup

Do not dump the whole tracker per batch. Use the targeted helper:

```sh
node .agents/skills/job-board-shared/dedup-lookup.mjs /tmp/RUN/lookup.json
```

`lookup.json` keys (all optional): `ids` (exact Record IDs), `urls` (exact canonical URLs), `requisitions`, `urlContains` (board job IDs or slugs, matched as URL substrings), `companies` (exact, case-insensitive). It prints `{matches, holds}`: slim tracker rows plus fences (`company-hold`, `referral`, `held-record`) from the profile. **Never apply to any company or record listed in `holds`.**

- Exact ID/URL/requisition matches are identity. A company match only flags a possible cross-source duplicate; compare role and JD before treating it as the same posting.
- Rows can come from several channels for the same board, so always include the board's job ID in `urlContains`, not only the Record ID.
- Use `npm run tracker -- get <id>` for a single full record (timeline, version) right before writing it.

## Proof-gated sync

- Mark `Applied` only with evidence tied to that exact posting: an on-site Applied state that survives reload, a role-specific receipt email, or the user's confirmation. A click, a toast, a match score or a "similar jobs" email is not proof.
- Each stage or date change writes a `timeline` entry in the same update (`kind: "applied"`, short title, `source` naming the board and evidence). Read the current record, append to the full existing timeline, write with the current `version`.
- Command files live outside the repo with a stable UUID `requestId`. Retry an uncertain response with the identical file. On 409, re-read and reconcile; never bump the version blindly.
- New research rows: queue `Requirements review`, stage `Not applied`, shortlisted false, full JD in `description`, capture provenance in `sourceEvidence`, source notes in `sourceNotes`. `Not disclosed` pay stays empty.
- Re-read every written ID afterwards (slim lookup or `get`) and confirm stage, timeline and provenance.

## Gmail after a wave

Follow the `AGENTS.md` post-wave Gmail cleanup: sweep Primary and Updates, archive receipts, alerts and consumed OTPs once recorded, never delete. LinkedIn subjects: `Your application to ...` is a rejection; `your application was sent to ...` is a receipt.
