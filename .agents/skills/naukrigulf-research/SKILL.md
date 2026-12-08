---
name: naukrigulf-research
description: DRAFT, capture-only. Read Naukri Gulf (UAE, Saudi, Qatar, Bahrain, Oman, Kuwait) through the signed-in Nook session using the site's own search API, screen for the profile's targets, and dedup against the tracker. No applying.
---

# Naukri Gulf research (draft)

**Status: capture-only until `targets.locations` includes a Gulf location and the user confirms how `targets.payFloor` applies to Gulf roles (`strategy.notes` may set a separate Gulf floor).** Until then this skill only captures and reports. No applying, no tracker writes, no hiding.

Read [job-board-shared/RULES.md](../job-board-shared/RULES.md) for the profile check, tabs, grounding and dedup.

## Access

- Plain HTTP is blocked by bot protection: every URL returns the same JS shell or a reset stream. Do not add it to the watch list.
- Nook with `logins` set to `nook.spaces.apply`, one tab, signed in. Never sign out.
- Search API, called with same-origin `fetch` from any naukrigulf.com page in that tab:

```js
const u = new URL('https://www.naukrigulf.com/spapi/jobapi/search');
Object.entries({Keywords: '<a title from targets.titles>', Location: '<a Gulf location from targets.locations>', Limit: 30, Offset: 0, pageNo: 1, seo: 1, breadcrumb: 1, showBellyFilters: true, showSponsoredJobs: true}).forEach(([k, v]) => u.searchParams.set(k, v));
const r = await fetch(u, {credentials: 'include', headers: {appid: '205', systemid: '2323', 'client-type': 'desktop'}});
```

  Without `appid`/`systemid` the API returns 400. The response has `TotalJobsCount`, `NewJobCount`, `EasyApplyCount` and `Jobs[].Job` (`Designation`, `Company.Name`, `Location`, `Experience.Min/Max`, `JdURL`). Pace 1.5 s or more per call; long sweeps should run in the page and be read back in pieces (large results overflow a single tool response; use `evaluate` with `saveTo`, then move the file out of Downloads).
- JD pages are client-rendered: navigate the tab and read `document.body.innerText`. Fields: Posted on, Easy Apply, Experience, Job Location, Education, Nationality, Gender, Vacancy, Job Description, Desired Candidate Profile. Salary is usually absent.

## Identity

- Job URL ends `-jid-<12 digits>`. The ID is `DDMMYY` + sequence, so freshness can be computed from the ID.
- Proposed Record ID `NG-<12 digits>`, channel `Naukri Gulf`. Dedup with `urlContains: ["jid-<id>"]`.

## Screening extras for the Gulf

- Drop roles whose Nationality field excludes the user's citizenship (`application-profile.json` → `identity.citizenships`), or that require a language the user has not listed.
- Many "Full Stack" titles are React + C#/.NET + SQL Server; read the JD before counting them as fits.
- Postings usually state monthly pay in local currency. Convert to the currency and unit of the profile's floor before comparing; with no floor set, do not screen on pay. Undisclosed stays unknown.
