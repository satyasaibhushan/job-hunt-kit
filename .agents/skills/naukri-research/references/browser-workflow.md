# Observed Naukri browser workflow

Selectors observed on `https://www.naukri.com/mnjuser/recommendedjobs`. Reinspect the DOM when selectors or counts drift; these are observations, not a stable public API.

## Connect and read

Use the repo's `@playwright/test` Chromium CDP connection to the approved dedicated browser. Resolve the known target ID directly with a CDP session; verify its URL before evaluating. Disconnect when finished without closing the user's browser. Do not launch another browser/profile as a fallback without authorization.

Tab labels matched `^Profile \(\d+\)$`, `^Preferences \(\d+\)$`, and `^You might like \(\d+\)$`. The `Applies` and `Handpicked for you` labels likely follow the same pattern (`^Applies \(\d+\)$`, `^Handpicked for you \(\d+\)$`); confirm them against the DOM on the first run. Click the requested exact label, wait for active-tab state and cards to settle, then capture. All cards were present in the DOM in the observed runs, but verify this each time.

| Field | Observed selector |
| --- | --- |
| Card and identity | `article[data-job-id]`, `dataset.jobId` |
| Role and canonical URL | `a[data-tuple-title]`, text and resolved href |
| Company | `.companyWrapper .subTitle` |
| Location | `.location span` |
| Experience | `.experience span` |
| Pay | `.salary span` |
| Skills | `.tags li` |
| Logo URL | `.imgCont img`, src |
| Posting age | `.jobTupleFooter .type` |
| Saved state | `button[aria-pressed]` |

Company names are not always buttons; using `.companyWrapper button` missed recruiter names. Lazy logo placeholders are not verified company logos. Capture the whole card's innerText as evidence, excluding unrelated profile/page content.

## Save and hide

Resolve `article[data-job-id="ID"]`, require exactly one match, and compare title and URL with the manifest before each action.

- Save: require one `button[aria-pressed]`. If it is `true`, record already saved and do not click. Otherwise click once and wait for `aria-pressed="true"`, then checkpoint save verification time. Do not guess a historical savedAt for jobs already saved before capture.
- Hide: the observed accessible button name was `Hide job: ROLE`. Only act on an approved ID after confirming it is not saved or protected. Wait for the card to detach, up to 12 seconds; removal took about 5 to 7 seconds. No confirmation dialog was observed. Stop and inspect if one appears.
- A card can disappear before an innerText read completes. Check count/detachment rather than reading a removed element. Header counts may update only after reload.
- Retry by re-reading state, not by blindly clicking. Save is a toggle. A timeout is not proof that a write failed.

## Details

Navigate the same tab to the captured Naukri URL. Wait for the exact `Job description` marker. Read the relevant job body through `Report this job` where present; require the description marker before slicing. Verify employer/title/ID rather than treating a login page as a description. Keep raw source text and detail capture time. Return to the observed recommendations URL after the batch.

The source can contain conflicting experience numbers, inaccurate role categories, or an empty/generic JD. Preserve conflicting statements and explain uncertainty. Do not manufacture requirements from titles or overwrite source wording with screening conclusions.

## Completeness and verification

Maintain separate capture, decision and action fields. An original card's `saved` attribute becomes stale after actions; use freshly read state or explicit saveVerifiedAt. Deduplicate overlapping tabs by ID while retaining memberships. After reload, verify every intended saved ID and every hidden ID across the requested tabs. New recommendations may appear; report them separately instead of treating changed counts alone as failure or success.

## Pacing and 406

Naukri answered HTTP 406 to bursts of hide/apply actions. Keep 1.5 to 2 s between actions, wait for each card to detach before the next, and on a 406 stop, wait about a minute, reload and re-read state before continuing.
