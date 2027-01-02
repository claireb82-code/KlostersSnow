# Backlog

Future enhancements for the Klosters dashboard, with rough size estimates. Estimates are working days for one person (or one Claude session plus review), made on 11 Dec 2026 from the code of that day; updated 16 and 18 Dec 2026 for what has been done since. They are rough, and the size of S/M/L/XL is a guide to how much is unknown, not a promise.

Sizes: **S** = under 1 day, **M** = 1 to 3 days, **L** = 3 to 7 days, **XL** = more than a week or a lot of unknowns.

Rules that still apply to everything here (see `CLAUDE.md`): public data sources only, no source that needs a login, sources shown side by side with no single master, and ask before deploying, adding env vars, adding domains or anything public. A change reaches `main` only through a pull request whose tests pass (the `Protect main` ruleset, on since 21 Dec 2026), and a merge to `main` deploys to production.

## Summary

| # | Item | Size | Depends on | Status |
|---|------|------|------------|--------|
| 1 | Logins for visitors | L (about 4 to 8 days) | decisions below | not started |
| 2 | Personal "When to ride" preferences | M (browser plus settings link), or L with logins | 1 only for automatic sync | **built and live 16 Dec** (five settings, saved in the browser, shareable link); accounts not planned |
| 3a | Feels-like temperature | S to M (about 1 to 2 days) | none | **done 11 Dec** (see below) |
| 3b | Log layers of clothing | — | — | **dropped 21 Dec** (the owner decided this dashboard is not the place for it) |
| 4 | Review the accuracy scale and rank forecasts | M for the analysis, then weeks of waiting for data | none | not started |
| 5 | Running costs and housekeeping | S each | none | open (see the end); next: link both projects to the Redis database through Vercel's Storage page (the owner, about 10 minutes) |
| 6 | Lift status and webcams on the dashboard | S for links, M to embed | none | links panel live since 18 Dec (step 2); lift numbers for Madrisa and Parsenn built 21 Dec (step 4); next: check when their page switches to the next day; webcams stay links; two SisMap lift map links added 20 Dec |
| 7 | Tidy the dashboard | S each | none | accuracy folded away, small fixes and "say things once" done 18 Dec; nothing open |
| 8 | Easier to maintain (refactor) | S to M each step | none | all five steps live since 19 Dec; so is the linter (#12) |
| 9 | Better combined rating (weights, wind) | S to test, S to M to change | about 30 scored days | first test 22 Dec; **run again around 10 Jan 2027**, then the owner decides |
| 10 | Wall display (reTerminal E1002 e-paper) | S | the device | two designs with weather symbols, built 2 Jan 2027 (`/wall_a.html`, `/wall_b.html`); next: the owner checks it in Seeed's preview and on the panel (does it wait for JavaScript, do the colours look right, does it update by itself); if not, draw it on the server. Left out: lifts, avalanche bulletin, a second page for the device's buttons, a link from the dashboard |

Suggested order (3a and 2 are done, 3b dropped): **4 (set-up), then 1**. Reasons are under each item.

Back-testing, see `suggestions.md`: on 18 Dec it was decided to keep every forecast from every refresh, hourly (built and live), and to move back-testing into a second app in this repo that reads those snapshots and shares the dashboard's code (built in `backtest/`; Vercel project `klosters-backtest` created 18 Dec). Its Redis variables are set and it shows data. Checked 22 Dec: it counts the snapshots, and all 66 forecasts compared (issued 19 to 21 Dec, 1 and 3 days ahead) are the same in both apps; what still differs comes from the forecasts issued on 18 Dec. Next: check the first 3-day-ahead score from a later forecast (22 Dec, scored on 23 Dec), then the owner decides on removing accuracy from the dashboard. How the comparison went (on 18 Dec the ride ratings matched, but both were still scoring the same old rows; the first real comparison, on 20 Dec, showed that the new app dropped Met.no's 1-day-ahead ride rating, fixed the same day; forecasts issued on 18 Dec will always differ a little, because the snapshots only began at 12:05 that day, after the dashboard had logged its forecasts), then remove accuracy from the dashboard (when the owner says so). Also open: a permanent copy of the backups, as the GitHub artifacts are deleted after 90 days (`suggestions.md`, section 3). More days ahead and more data change item 4.

Back-testing at the five ski areas, see `Backtesting_Plan.md`. Stage 1 part A (collecting forecasts for eight sites, Holfuy and SLF readings) and part B (backup, missed snow checks, storage estimate) are built and live since 18 Dec; the backup was run and checked the same day. Checked 22 Dec: all 13 forecast parts were saved every day from 18 to 21 Dec, and all 120 Holfuy readings on 19 and on 20 Dec (the back-fill of the past finished on 19 Dec with no missing days; no past data from Holfuy). The Google project, private bucket, access for the workflow and budget alert for the permanent copies and the Holfuy backup were set up on 18 Dec. The final `backtest/public/rebuilt.json` is written and the files are in the private bucket (SLF's station files stopped on 14 Dec; fetch them again only if SLF resumes). Stage 2 (score and show) is **live since 19 Dec**: the daily run works (checked 22 Dec: scored up to 20 Dec). The first named winners need 20 shared days, so around 9 Jan 2027. Then stage 3 (correct each model's usual error).

## 1. Logins for visitors

**Goal:** people can sign in. Signed-out visitors see the dashboard exactly as it is now.

**Where it stands:** there is no user concept today. `index.html` is one static page (its script is modules in `public/app/`) and the only storage is the Upstash Redis free plan (256 MB, 500K commands a month), which holds the forecast and accuracy files as two string keys and the forecast snapshots as one hash per day (`lib/store.mjs`). Redis could hold per-user records too, but the free plan is small and every user action would be a command against that monthly limit.

**Work involved**
- Pick a sign-in method (see questions) and add the API routes for sign-in, session and sign-out.
- Add a real database for user records (a Vercel Marketplace store such as Postgres or Redis), with a small data layer.
- Env vars, secrets and probably an email service or an OAuth app. The project rules say to ask before adding env vars.
- Sign-in and sign-out UI in the page, plus a safe fallback so the public page never depends on being signed in.
- Privacy: an account stores personal data (at least an email). That needs a short privacy note, a way to delete an account and a decision on where data is held.
- Tests for session handling, and a check that signed-out pages stay cacheable (`/api/data` is cached at the CDN for 5 minutes, the accuracy part for 1 hour, so personal data must never go through it).

**Size: L (4 to 8 days).** The code is not hard, the decisions are. Most of the risk is in accounts and personal data, not in the forecast code.

**Open questions for you**
- Who is it for: friends and family, or anyone? That decides how much sign-up protection, privacy text and support it needs.
- Sign-in method: email magic link (needs an email sender), Google sign-in (no passwords to store), or a managed service. I'd lean towards Google plus magic link through a managed provider, because it avoids storing passwords.
- `CLAUDE.md` and `package.json` currently say "No logins". That line is about the public data sources, but it also reads as a promise for the site. It would need to be reworded if you go ahead.

## 2. Personal "When to ride" preferences

**Goal:** a person can set what a good day means for them. Everyone who does not (the signed-out page, and the accuracy log) keeps using your settings.

**Where it stands:** the ride score is calculated on the server by `rate()` in `lib/ride.mjs` with fixed numbers (snow points, sun weighting, wind penalties, the 80% bluebird rule, the 65 cloud cap). Each day's raw inputs are already sent to the page (`ride.in`: fresh, older, during, sun, hi, wind, gust), so the page could re-rate a day itself.

**Work involved**
- Turn the fixed numbers in `rate()` into a settings object with your values as the default.
- Serve `rate()` to the browser as a shared module so the page can score each source again with someone's own settings.
- A settings panel with the five settings above (two buttons each, Cold as one; nothing pressed is the site's view).
- Keep the accuracy log, the combined rating shown to signed-out visitors and the saved history on your defaults, and test that they cannot be changed from a settings page.
- Save the settings per account (needs 1).

**Size: M (2 to 3 days) without accounts, L with them.**

**Progress (16 Dec 2026): built and live** (commits 118e105 and 300b66f). The scoring maths is shared with the browser (`public/ride-core.mjs`); `rate(inputs, settings)` takes the five agreed settings and the Standard settings give exactly the old score (proved on more than 50,000 combinations against a frozen copy of the old formula, and the agreed options are locked in by tests); the page has a "Your idea of a good day" panel that re-scores every day in the browser, saves the choice in that browser and shares it as a link (`?prefs=powder:love,wind:hate`). The accuracy log and the morning/afternoon comparison stay on the standard view. Checked on the live site and on a phone-size screen (no sideways scrolling; touch targets raised to 44 px afterwards).

**Possible next steps, none asked for yet:** show why a day scored differently under someone's settings (a "what changed" line in the tooltip); automatic sync across devices (options C and D below); morning/afternoon scores under settings (the parts would need their inputs saved by the refresh).

### The settings (agreed 17 Dec 2026)

Five settings, each shown as two buttons (Cold as a single "Feel the cold" button). Nothing pressed is the site's own view (called `standard` in the code, never shown to visitors as a word), so anyone who changes nothing sees exactly what the site shows now. Pressing a button selects it, pressing the other swaps, pressing a pressed one clears it, and "Clear my choices" clears all five. The values below were tried on five real days in a scratch copy of the score; the Standard row reproduced today's scores exactly.

| Setting | Choice | What it does to the score |
|---|---|---|
| **Powder** | Love it | Snow points ×1.5 (today: +2 per cm of the last 24 h up to 15 cm, +1 per cm the day before up to 10 cm) |
| | Don't care | Snow adds nothing |
| **Sunshine** | Love it | Sun effect and the "sun after snow" bonus ×1.6, and the grey-day limit tightens from 65 to 55 |
| | Doesn't impact my day | Sun adds nothing, and there is no grey-day limit |
| **Wind** | Hate it | Wind and gusts count 25% higher |
| | Don't care | Wind and gusts count one third lower. The windy-day and storm limits stay, because lifts still close |
| **Cold** | Feel the cold | New penalty: −1.5 points per degree below −12 °C feels-like (uses the feels-like temperature added on 11 Dec) |
| | Add more layers | No cold penalty, as today |
| **Snow falling** | Love it | Light snow +10 (today +6), heavy snow costs half as much |
| | Prefer dry | No bonus for light snow, heavy snow costs 1.5× as much |

Decisions so far:
- Two buttons per setting with nothing pressed as the default, not three choices with a "Standard" option (the word was disliked). Cold is one button because "Add more layers" scores exactly like the site's view (the code still accepts `cold:layers` in old links).
- The grey-day limit belongs to **Sunshine**, not Powder (a grey day is a sun matter).
- "Hate it" for Powder was dropped.
- "Don't care" for Powder means snow adds nothing, so snowy days then score below dry ones. The alternative, "treat snow like no snow", was raised and not chosen. Not settled: ask again when building.
- The mild-weather penalty (−2 per °C above 3 °C) and the 80% bluebird threshold stay fixed for everyone.

Example effects (the site's view scores 69 / 65 / 65 / 8 / 28 on five days: A powder with 62% sun and gusts, B deep powder fully cloudy, C dry bluebird, D windy grey mountain day, E snowing on you under cloud): Wind "Hate it" gives 56 / 65 / 61 / 0 / 14 and "Don't care" 82 / 65 / 65 / 35 / 44. Sunshine "Doesn't impact" gives 64 / 96 / 50 / 23 / 44, because the cloudy deep-powder day is no longer held down. Wind is the biggest lever and settings combine, so check a few real days when it is built.

### Keeping settings across devices (no login)

Without some way to recognise a person, a phone cannot know what was set on a laptop. Options, simplest first:
- **A. Saved in the browser** (localStorage): per device, nothing stored by us.
- **B. Settings in a link** ("copy my settings link"): the settings are encoded in the address. Open the link once on another device and it saves them there. No server, no privacy question, and it doubles as a way to share a "my kind of day" link. The limit: a later change on one device does not reach the other until a new link is opened.
- **C. A private link kept on the server** (a random code, settings stored in Redis): works like an account without a login. Anyone with the link can change the settings, a lost link means lost settings, and it adds stored data and commands against the Upstash free plan.
- **D. Real accounts** (item 1).

Plan: build **A and B together**, then choose between C and D if people ask for automatic sync.

**Suggestion:** first build it with settings saved in the visitor's own browser plus a "copy my settings link" (A and B above, no login needed). That gives most of the value for about half of the work, and the saved settings can move to accounts once 1 exists.

**Risks:** the page and `lib/ride.mjs` must score the same way, so there should be one shared module with a test, not two copies. Both are in place: `public/ride-core.mjs` for the score, and since 19 Dec `public/combine-core.mjs` for the combination of the forecasts, with a test that its mapping agrees with the server's.

## 3. Feels-like temperature (and layers of clothing, dropped)

### 3a. Feels-like temperature (S to M, about 1 to 2 days): DONE on 11 Dec 2026

**What was built:** the standard wind chill (`lib/feels.mjs`) from each source's own hourly temperature and wind over 08:00 to 16:00, as the average and the coldest hour. It is on the Today card, in the day tooltip ("High -9 °C (feels -12)") and in the day table ("Feels like, avg / coldest"). It is "standing in the wind" and is not part of the ride score. What follows is the original plan, kept for the open ideas at its end.

**Goal:** show what the riding hours will feel like, not only the air temperature.

**Where it stands:** the fetchers keep temperature, wind and gusts per hour, so wind chill can be worked out from those two without new data. Humidity is not kept.

**Work involved**
- Work out a wind-chill style feels-like value for each source over 08:00 to 16:00, using the same riding-hours window as the ride score.
- Decide the formula and caveat it: the usual wind-chill formula is only valid below about 10 °C with wind over about 5 km/h. Wind speed is the 10 m forecast wind, not the wind you feel on a moving lift or a descent. Sun on skin makes a real difference and wind chill ignores it.
- Show it next to the temperature and add to the tests.
- **Still open, if wanted:** a "while descending" estimate that adds speed to the wind, a feels-like chart by source, and a sun correction.

**Size: S to M.** It is a display feature on data already collected. The size depends mostly on how much care you want over the formula.

### 3b. Log layers of clothing: DROPPED on 21 Dec 2026

The idea was that people record how many layers they wore and how it felt, so the dashboard could suggest what to wear (it needed logins, item 1). The owner decided on 21 Dec 2026 that this dashboard is not the place for it, so it will not be built.

## 4. Review the accuracy scale and rank the forecasts

See also `suggestions.md`: every forecast is now kept (all days ahead, hourly), which gives this work more days ahead and more data to rank on.

**Goal:** define which forecast is more accurate, and why.

**Where it stands:** `lib/accuracy.mjs` already scores each source against MeteoSwiss station measurements (temperature, rain, snow, sun, wind and the ride rating, with a miss in points and whether the good, mixed or poor verdict matched). There is a one-off Open-Meteo history back-fill, but it only covers ECMWF IFS and DWD ICON and it is deliberately kept out of the live scoreboard. MeteoSwiss and Met.no cannot be rebuilt, so their record only starts when logging started (first week of December).

**Work involved**
- Decide what "more accurate" means: which variables matter most for riding (sun and snow probably more than temperature), whether to rank on the ride rating or on the raw weather, and how to treat the days ahead (1 day against 3 days).
- Review the scale: how a point is defined, the verdict bands (good, mixed, poor) and whether the station used (Weissfluhjoch or Davos) is a fair test for a Klosters forecast. There is no station in Klosters.
- Add a minimum number of days before any ranking is shown, and show how confident it is.
- Show the result on the page without making any one source the master.

**Size: M (2 to 3 days) for the analysis and the new scale.** After that, the answer depends on time, not work. With about two weeks of live data for three of the four forecasts, any ranking now would be noise. A fair ranking needs several weeks, and ideally a whole season with a mix of weather.

**Open question for you:** the 8 Dec rule says each forecast has one vote and "no single source is master". Showing an accuracy ranking fits that rule. Weighting the combined rating by accuracy would change it, so that would need your explicit decision.

## 5. Running costs and housekeeping

Small things that came out of the Blob suspension and the move to Redis (12 to 16 Dec 2026). None is urgent.
- **Link both projects to the Redis database through Vercel's Storage page** (checked 27 Dec 2026, owner's action, about 10 minutes, then a small docs change). Both projects reach Redis through `KV_REST_API_URL` and `KV_REST_API_TOKEN` copied in by hand on 12 Dec (production only), not through the Upstash integration, so the Storage page does not list them as using the database: a renewed token, or removing the database because it looks unused, would break both sites without warning. The database is very likely the account's one free Upstash database, which other projects share (one quota of 500K commands a month, no backups on the free plan; this repo's own backups cover only its keys). Steps, in order:
  1. **Check it is the same database first.** Compare the `KV_REST_API_URL` shown for the Upstash store in Vercel's Storage page with the one in each project's Environment Variables (the address is not secret). If they differ, stop: linking would point the sites at an empty database, and the next refresh would start a fresh accuracy log away from the saved snapshots.
  2. In `klosters-dashboard`, Settings, Environment Variables: delete `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Keep `BACKUP_TOKEN`.
  3. The same in `klosters-backtest`.
  4. Storage, the Upstash store, Connect Project: `klosters-dashboard`, Production, **no prefix** (the code reads exactly `KV_REST_API_URL` and `KV_REST_API_TOKEN`). Then the same for `klosters-backtest`. The three extra variables it adds (`KV_URL`, `REDIS_URL`, `KV_REST_API_READ_ONLY_TOKEN`) are unused and harmless.
  5. Redeploy both projects (a deployment keeps the variables it was built with, so the live sites work until this step).
  6. Check: both sites load, the dashboard still shows today's data and the accuracy check (not an empty history), and the next 4-hourly refresh succeeds. Then update README, CLAUDE.md and this item.
  If anything goes wrong: Deployments, the previous deployment, Instant Rollback (it still has the old variables built in).
- **Functions and database are on different continents** (checked 27 Dec 2026): both projects run in Frankfurt (`fra1`), the Upstash database in Virginia (`iad1`), so each Redis command is a round trip of about 0.1 s. The page hardly notices (cached); the back-testing jobs send hundreds of commands one after the other, which adds seconds per run. A database's main region cannot be changed after it is created, and read regions are a paid feature, so leave it unless a job starts running out of time; then send commands in parallel or through Upstash's pipeline endpoint (S).
- **Own web address:** done 1 Jan 2027. `klosters.themathers.ch` serves the dashboard (verified, HTTPS working); the `vercel.app` address stays, and the workflows keep using it. The back-testing page links to the new one.
- **Watch the Upstash free plan** for the first weeks: 500K commands a month, 256 MB, 10 GB bandwidth. The forecast snapshots add about 60 MB a year, and the daily backup downloads all of them (about 160 KB a day of snapshots, so tens of MB a day after a year): when that grows, back up only the newest days and keep the older ones somewhere permanent. At current traffic it should be far below all three. The worst case is the bandwidth: the accuracy log is about 0.7 MB and grows, and every cache miss reads it whole. If it gets close, store a smaller precomputed copy for the page (S to M).
- **Late refreshes: check that Vercel Schedules works.** GitHub's scheduled workflows are unreliable (the refresh poke started only 18 times from 9 to 18 Dec, about 2 a day instead of 12, and the daily backup ran hours late). On 18 Dec the daily Vercel cron was replaced by a Vercel Schedule every 4 hours (`vercel.json`). It is in beta: after the deploy, check with `vercel schedules list` and the data's `generated_at` that it runs six times a day, and that each run saves a snapshot (`latest.json`, `snapshot`). If Hobby refuses it, put the old `crons` entry back. Once it has proven reliable, the GitHub poke (`refresh.yml`) can go (S).
- **Make the test check required for `main`**: done 21 Dec 2026 (ruleset `Protect main`: the `test` check must pass, no deletion, no force push, nobody may bypass).
- **The stored accuracy log keeps growing** (about 5.6 MB a year, read and written at every refresh, so about 2 GB of Redis traffic a month after a year). What is sent to the page and the backup is limited since 19 Dec; the growth itself ends when the dashboard's accuracy part is retired (`suggestions.md`, section 2).
- **Back up the back-testing app's own data:** built 18 Dec (the `backtest` job in `backup.yml`, see README, Backup); `BACKUP_TOKEN` was replaced and set on both Vercel projects and GitHub the same day. Holfuy readings go only to the private Google bucket.
- **Check the first scheduled backups** appear daily in the Actions tab: checked 21 Dec, the daily backup succeeded on 19, 20 and 21 Dec, but GitHub starts it hours late (09:26, 09:34 and 10:54 UTC instead of 03:25). Keep an eye on the 60-day pause that GitHub applies to scheduled workflows in a repo with no activity.
- **Vercel Hobby keeps runtime logs for only 1 hour**, so past errors are hard to look at. The Upstash console and the data's `generated_at` are the best signs of health.
- **Moving off Vercel** was costed on 13 Dec and is not needed now that the storage is off Blob. If it ever is: GitHub Actions plus GitHub Pages (free for this public repo, data kept in git, but no refresh on demand and unreliable timing) was the favourite; Cloudflare, Netlify or a small server (about $4 to 7 a month) the alternatives. Storage options weighed for Redis: Upstash (chosen), Neon, Prisma Postgres, Supabase (pauses after a week idle), Turso; Redis Cloud's free plan has no persistence and Vercel Global Config is too small.

## 6. Lift status and webcams on the dashboard

Added 18 Dec 2026 at the owner's request: show which lifts are open and what the mountain looks like right now, next to the forecast, on the main dashboard (not the back-testing app). Planned the same day; the links are live since 18 Dec, and the lift numbers since 21 Dec.

### Decided (18 Dec)

- **Cams:** Madrisa, Gotschna, Parsenn and Klosters village, in that order.
- **Data source: davos.ch at first, replaced by Davos Klosters Mountains the same day** (see the owner's decision under "Terms checked"). davos.ch (the tourist board's site, public, no login): Its livecams page (`https://www.davos.ch/en/information/news/livecams`, "Mountains" and "Klosters" tabs) lists every cam with a name, a direct still-image address, a time, and temperature and wind; its lift and piste reports (`.../winter-sports-report/lifts-and-piste-report` and `...-klosters`) list every lift with open/closed, operating hours and an "x of y open" count. Both come as data in the page (Nuxt payload), so no screen scraping of the layout is needed.
- **Official link: Davos Klosters Mountains** (the lift company, `https://www.davosklostersmountains.ch/en/mountains/winter/live-info/webcams` and `.../current-operating-infos`). Its webcam page has only one Feratel player per mountain and refuses to be shown in a frame (`X-Frame-Options: SAMEORIGIN`), so it is a link, not a source.
- Both sites take the mountain cams from **Feratel**. Terms checked 18 Dec, see below: showing their images or reusing davos.ch data on our page needs written permission first.

### Terms checked (18 Dec)

- **Feratel** (imprint, `https://www.feratel.com/en/imprint`): "Without our express consent, it is not permitted to copy or otherwise utilize our offer in whole or in part." The GTC (`/en/gtc`) says nothing about embedding. So showing their still images or player on our page needs Feratel's consent (contact: info@feratel.at, the address in their imprint). The cams are run for Davos Klosters, so they may send us to them.
- **davos.ch** (GTC, `https://www.davos.ch/en/service/general-terms-and-conditions`): content is "freely accessible for browsing purposes only"; "the reproduction, transmission, modification, linking or use of the website www.davos.ch for public or commercial purposes is prohibited without our prior written consent" (contact: direktion@davos.ch). So reading its cam list or lift data for our page needs their consent. The clause even names linking; a plain link is common practice, but to be safe the links panel can point to the lift company and to Feratel's own public cam pages instead.
- **Davos Klosters Mountains** (the lift company, imprint `/en/mountains/imprint`): content "may not be copied, distributed or modified for commercial purposes without written permission". Our site is non-commercial, but showing their lift status on our page is still best asked first (contact: mountains@davosklosters.ch).
- **Result (first reading):** links only until permission is given.
- **Owner's decision (18 Dec): use Davos Klosters Mountains (DKM) as the source for both**, as our site is not commercial and DKM's imprint only forbids copying "for commercial purposes without written permission" (its "Terms of Use" page is the ticket terms and says nothing about the website). What that covers, checked the same day:
  - **Lift status: yes.** DKM's `current-operating-infos` page is the lift company's own status, in plain HTML: per area a count ("Parsenn Klosters 4 from 6", "Rinerhorn 5 from 5") and each lift with open / in preparation / closed and first and last ascent. Read it from our server at most every 15 to 30 minutes, cache it, credit "Source: Davos Klosters Mountains" with a link, and stop if they object.
  - **Webcams: not covered by DKM's imprint.** DKM's webcam page shows Feratel's cams (Feratel's player and images; DKM only hosts a few still teasers), so Feratel's own terms still apply: their express consent before we show the images. DKM has Madrisa (Panorama, Schaffürggli) and Parsenn (including "View Gotschna" and "View Dorftäli"), but no Klosters village cam; that one is Feratel cam 4005 (Klosters Sportzentrum), not on DKM at all. Until Feratel agrees: link to DKM's webcam page per mountain and to Feratel's page for the village.
- **Owner's decision (18 Dec): links are enough for the webcams.** No images on our page and no request to Feratel; step 3 is dropped.

### The four cams (as found on davos.ch, 18 Dec)

| Cam | First choice | Alternative |
|---|---|---|
| Madrisa | Madrisa upper terminus Schaffürggli (Feratel 4007, view 1) | Madrisa, view of Klosters (4007/0); view Madrisa-Alp and Madrisa-Land (4011/0) |
| Gotschna | Parsenn Weissfluhjoch, view of Gotschna (4002/1) | Arena, view of Gotschna (4005/4); Monbiel, view of Gotschna (4008/2) |
| Parsenn | Parsenn Weissfluhjoch, view of Dorftäli (4002/2) | view Schifer (4002/0) |
| Klosters village | Arena, view of Klosters (4005/0) | Bündelti, view of Klosters (4311/0); Garfiun, view of Klosters (4009/0) |

Image addresses look like `https://wtvhspt.feratel.com/hotspot/35/<cam>/<view>.jpeg?lg=en` (thumbnail: `hotspot/37/...&design=noxdesign`; some use the host `webtvhotspot.feratel.com`). They are not guaranteed to stay the same: read them from davos.ch rather than hard-coding them, or check them each season.

### Plan

1. **Terms check (S): done 18 Dec** (see above). The webcams stay links, so no consent was asked for. The lift numbers (step 4) use the lift company's own page under its non-commercial terms, credited and linked; stop if they object.
2. **Links panel (S): built 18 Dec** (`#mountain-section`, see README "On the mountain now"); live. As planned: An "On the mountain now" panel near the day's rating: the four cams by name and the lift status, each linking to the lift company's live-info pages (webcams and current operating infos) or Feratel's own public cam page (e.g. `https://www.feratel.com/en/webcams/switzerland/graubuenden/klosters-sportzentrum-klosters-4005`), rather than davos.ch, whose terms name linking, opening in a new tab. No server, storage or data changes.
3. **Webcam images: dropped 18 Dec (links are enough).** Kept for reference, if Feratel's consent is ever sought: the latest still for each of the four cams, loaded in the visitor's browser straight from the provider (no Redis or bandwidth cost for us), with its name, source and time; if an image fails, show the link instead. The cam list (names and addresses) comes from a small function that reads davos.ch and caches it for hours, or from a fixed list checked each season.
4. **Lift numbers (M): built 21 Dec** for Madrisa, Gotschna (Parsenn Klosters) and Parsenn (Davos side), as planned below; see README "On the mountain now". **Still to check:** when their page switches over to the next day, and whether the states before the first ascent are already today's (look at it late in the evening and early in the morning). If it switches late, the "due to open" line in the early morning may show yesterday's states: then show only "Not open yet" before the first ascent.
5. Each step that changes the site: update `README.md`, `CLAUDE.md` and this file, check `origin/main` and open pull requests first, and open or merge the pull request to `main` only once the owner says yes.

Network: `www.davos.ch` and `www.davosklostersmountains.ch` were added to the "Ideas" cloud environment's allowed hosts on 18 Dec for this. The Feratel image hosts are not allowed there; they are only needed by visitors' browsers, not the server.

### Lift numbers: the plan (19 Dec; built 21 Dec)

**What the source gives** (read once on Sat 19 Dec at 18:45, `current-operating-infos`, plain HTML, about 280 KB, no login, `robots.txt` allows it): six areas, each with a count and a row per lift: name, kind, state and first and last ascent.

| Area on their page | Count on 19 Dec | Show on our page |
|---|---|---|
| Madrisa | 8 from 9 | yes |
| Parsenn Klosters | 4 from 6 | yes, as "Gotschna (Parsenn Klosters)" |
| Parsenn Davos | 11 from 12 | yes, as "Parsenn (Davos side)" |
| Jakobshorn, Rinerhorn, Pischa | 11 from 12, 4 from 5, 0 from 1 | open question 1 |

**Two things to get right**
- **"Open" means open today, not running now.** At 18:45, hours after the last ascent (16:00 to 16:30), lifts were still marked open. So the page must use the hours too: before the first ascent "8 of 9 lifts due to open", between first and last ascent "8 of 9 lifts open", after the last one "Closed for today", without a count. Not known yet: when their page changes over to the next day, and whether the state then means tomorrow. Look at it in the evening and early morning before building.
- **Their count includes things that are not lifts:** "Madrisa-Land" (a play area, no lift kind) is one of Madrisa's 9. We show their count as published, so it matches their page, and list the row as it is.

**How it works**
- `lib/lifts.mjs`: fetches the English page and turns it into `{ areas: [{ name, open, total, lifts: [{ name, state, first, last }] }], fetched_at }`. Pure parser, separate from the fetch, no new dependency. States: open, in preparation, closed; anything else is "unknown", never guessed.
- Checks before anything is shown: the areas we show are there, each has rows, and the number of open rows equals their own count. If not, the whole answer is "status unavailable".
- `api/lifts.js`: its own function, apart from the 4-hourly refresh, the accuracy log and the snapshots. No Redis. Cached at Vercel's CDN for 15 minutes, with a short time limit and one try; a failure is cached for 5 minutes, so a broken page is not hammered. The CDN caches per region, so calls to them can be a little more than one per 15 minutes, and only while someone is looking.
- The page: in "On the mountain now", one line per area with the count and the time we read it, and "Show each lift" folded away (name, state, hours; the state word is coloured green, red or amber, 25 Dec). The panel loads after the rest and never holds it up. If the status is unavailable, it says so and keeps today's link. Text from their page is inserted as text, never as HTML.
- Credit: "Source: Davos Klosters Mountains" with the link. The note "This site does not copy their status or pictures" must change. Stop if they object.
- The ride-day score does not change.

**Tests:** the parser on small made-up samples of their layout (this repo is public, so do not commit a copy of their page), a changed layout, a count that does not match, an unknown state, the time-of-day wording (before, during, after, and the clock change), and the cache headers.

**Answered by the owner on 21 Dec:** the three areas Madrisa, Parsenn Klosters and Parsenn Davos (not Jakobshorn, Rinerhorn or Pischa); "Closed for today" without a count after the last ascent; the counts plus a folded list of each lift.

### Done 20 Dec: two more links to live lift status

In "On the mountain now", as links only:
- https://www.siscontrol.ch/d001/sismap/davos-nord/2
- https://www.siscontrol.ch/d001/sismap/davos-sued/2

Checked 19 Dec: both open in a browser without a login or a cookie question. Each is an interactive piste map ("SisMap - Davos") with lifts marked open, closed or in preparation:
- `davos-nord`: Parsenn (with Gotschna) and Madrisa.
- `davos-sued`: Pischa, Jakobshorn and Rinerhorn.

These are links only. Their terms were not looked for; reading their data or showing the map in a frame on our page would need that check first.

## 7. Tidy the dashboard

Looked at on 18 Dec 2026: the page was about 11,200 px long on a computer (15,100 on a phone), and the four accuracy sections were nearly two thirds of it.
- **Done 18 Dec:** the accuracy part is folded under "How accurate are the forecasts?" (about 4,100 px on a computer now, 7,100 on a phone); the headline no longer says "(11 sources with all 7 days)"; once it is too late to ride, the today card is one line ("Today, Fri 18 Dec: too late to ride. The picks below start tomorrow.") instead of a Title Case heading and an empty card; "Biggest daily snow gap" in At a glance is now "Where the forecasts disagree most" ("8.2 cm apart").
- **Done 18 Dec (later):** said once in "When to ride": the note under the pick cards keeps only the "a day more than a week out is a lean" sentence, the chart key says "combined rating out of 100", and one short line under the chart says "the average of the four forecasts' ratings, one vote each" and points to the folded "How the score and the type of day are worked out", which keeps the full explanation and now also holds the list of eight day types (no longer always shown).
- **Done 18 Dec (later):** the avalanche check shows only its cards and the "Full bulletin on the SLF site" link: the bulletin text (avalanche problems, snowpack, tendency) and the note on unsecured terrain were removed at the owner's request. The server still fetches the whole bulletin.
- **Done 18 Dec (later): the SLF snow depths are current again.** SLF stopped updating its open-data station files (`measurement-data.slf.ch/imis/data/by_station/*.csv` and `daily_snow.csv`) on Mon 14 Dec between 04:05 and 04:40 UTC, for every station tried (12, including Davos and Weissfluhjoch); not known whether it is a stall or a retirement. `fetchStations()` (`lib/slf.mjs`) now also reads SLF's live feed (`measurement-api.slf.ch`, CC BY 4.0, 24 hours) and the live feed wins; the files stay as a fallback. The cards say when the depth was measured (Zurich time) and mark a reading more than a day old in orange ("Old reading, from …: SLF has sent nothing newer."). The accuracy log's snowfall check gets end-of-day depths again from the first night after the deploy; 14 to 16 Dec stay empty. Tests in `test/slf.test.mjs`.

## 8. Easier to maintain (refactor)

From a review of the dashboard code on 19 Dec 2026. The server code (`lib/`, `api/`) was in good shape; the problem was `public/index.html`, one file with the text, the styles and about 900 lines of script, and almost no tests of what it draws. Nothing here is meant to change what a visitor sees. Each step is its own branch and pull request, so it can be undone on its own by reverting its merge (the latest first where a later step builds on it: 4 on 3, 3 on 1 and 2).

| Step | What | Status |
|---|---|---|
| 1 | Small fixes, unused code, one definition of the 60/40 limits | live 19 Dec (#5) |
| 2 | Tests that render the real page, as a safety net for step 3 | live 19 Dec (#7) |
| 3 | Split the page into plain browser modules and a style sheet, still no build step (`public/app/`, `public/styles.css`) | live 19 Dec (#10) |
| 4 | Share the code the three charts repeat (`public/app/charts.mjs`: one empty note, frame, scale, gridlines and source list); `renderAccuracy` split into verdict, tabs, scoreboard, measured and log functions | live 19 Dec (#11) |
| 5 | Split `refresh()` into named steps, one builder for saved forecasts | live 19 Dec (#6) |

The linter (ESLint, `npm run lint`, also run by GitHub after the tests) is live since 19 Dec (#12), with the unused code it found removed. Do not polish the page's accuracy code: it goes when the dashboard's accuracy part is retired (`suggestions.md`, section 2).

## 9. Better combined rating (weights, wind)

**Why:** the combined rating is too high. One day ahead it was off by 24.5 points on average and 21 too high (12 days, 10 to 21 Dec 2026). Nothing has been changed: the site keeps one vote per forecast.

**First test (22 Dec 2026, `npm run backtest:weights`, see README, Back-testing app).** Typical miss in points, every version against the same measured rating:

| Combined rating | 1 day ahead (12 days) | Right verdict | 3 days ahead (10 days) |
|---|---|---|---|
| Equal votes (now) | 24.5 | 50% | 14.2 |
| Without ECMWF | 21.5 | 67% | 10.5 |
| MeteoSwiss double | 21.0 | 75% | 12.2 |
| MeteoSwiss + ICON | 17.8 | 83% | 5.9 |
| MeteoSwiss only | 11.8 | 83% | 10.0 |
| Equal votes, MeteoSwiss wind and gusts for all | 12.4 | 92% | 8.3 |

- About half of the miss is wind: Met.no, ECMWF and ICON forecast 18 to 20 km/h too little at Weissfluhjoch, so stormy days look rideable.
- Too early to act on: few days, 7 of the 12 measured below 25 points (stormy), and the best of many versions tried on the same days always looks better than it is. "Measured" means the Weissfluhjoch and Davos stations, not Klosters.

**Next, around 10 Jan 2027 (about 30 days):** run it again on the newest backup. It reads the dashboard's accuracy log, so do not remove the accuracy part from the dashboard before then. The two to beat are "MeteoSwiss + ICON" and "equal votes, MeteoSwiss wind for all". Look at calm, sunny days as well as stormy ones. **The owner decides:** the wind version keeps all four votes but makes MeteoSwiss the only source for wind in the rating, which bends the rule that no single source is master.

## Done recently (for context)

- A Claude Code skill for page design and phone layout, `.claude/skills/ui-redesign/`, so every contributor can use it (20 Dec).
- Back-testing page redesign (20 Dec): sidebar of ski areas, one answer row per weather with a scale of typical misses, a chart with direct labels, quiet tables and a single row of figures, in the current cream colours, light and dark, with a phone layout. `test/backtest-page.test.mjs` added.
- Shared chart code (19 Dec): the three charts in `public/app/charts.mjs` share the empty note, svg frame, value scale, gridlines and source list (drawn output identical); `renderAccuracy` in `public/app/accuracy.mjs` is split into small functions (code moved only).
- Page split (19 Dec): `public/index.html` is HTML only; the CSS is `public/styles.css` and the script is plain browser modules in `public/app/` (`main`, `state`, `dom`, `format`, `ride`, `charts`, `matrix`, `slf`, `prefs`, `accuracy`), with `modulepreload` links and a reload message if a module cannot load. No change a visitor can see (page snapshots unchanged).
- Server tidy (19 Dec): `refresh()` split into small named functions in `lib/refresh.mjs`, `updateAccuracy()` and the archive rebuild share one row builder; `test/refresh.test.mjs` pins what a refresh writes (golden hashes in `test/helpers/refresh-golden.json`; rewrite with `UPDATE_GOLDEN=1` only when behaviour is meant to change).
- Ride-day score v4 (judge 08:00 to 16:00), v5 (bluebird needs 80% sun), v6 (cloudy days capped at 65).
- SLF check of the Davos region (Parsenn side), shown only when its danger rating differs from Northern Prättigau.
- Refresh schedule moved to 08:05, then every 4 hours, just after the 08:00 SLF bulletin; the GitHub poke now runs ten past each slot with a unique URL.
- Preference settings (16 Dec): the score shared with the browser, `rate()` taking five settings, and the "Your idea of a good day" panel with browser storage and a shareable link.
- Feels-like temperature (11 Dec), a much shorter ride-day tooltip, a tooltip hint that says to click the bar, and the day table scrolling into view.
- The day type for the combined day now comes from the average conditions of the four forecasts, so the label agrees with the score (14 Dec).
- Storage: the Vercel Blob store was suspended on 12 Dec (free plan limit of 2,000 advanced operations). Usage was cut, the data moved to Upstash Redis on 14 Dec, the Blob store deleted and its code removed on 16 Dec, and the account is back on Vercel Hobby.
- A daily backup of the accuracy log (`.github/workflows/backup.yml`, `/api/backup`, 90 days of artifacts), and a restore script.
- Forecast snapshots (18 Dec): every refresh keeps every source's hourly forecast and daily rows for back-testing (`lib/snapshots.mjs`), backed up daily with a restore script (`scripts/restore-snapshots.mjs`).
- The refresh schedule moved to Vercel Schedules, every 4 hours on Zurich time, in place of the daily Vercel cron (18 Dec).
- The "Day by day, every source" table is folded away behind a "Show each source's numbers" button (18 Dec).
- The accuracy part of the dashboard folded away under "How accurate are the forecasts?", plus small wording fixes (18 Dec, item 7).
- SLF snow depths from the live feed, with an old-reading marker, after SLF's station files stopped on 14 Dec (18 Dec, item 7).
- Limits (19 Dec): the accuracy data is cached for 1 hour instead of 5 minutes, and the refresh may take 300 seconds instead of 60 (`test/api-limits.test.mjs`).
- Safer refreshes (19 Dec): time limits on every outside request, failed refreshes reported by `/api/refresh` and the GitHub poke, the daily backup checks that yesterday's forecasts were saved, and the tests run on GitHub (`test.yml`).
- The accuracy data is loaded only when its section is opened, so the forecasts show sooner (19 Dec).
- Requests with made-up queries no longer each read Redis (19 Dec, `lib/cached.mjs`). If the bandwidth still runs away, a Vercel Firewall rate limit is the next step.
- Ski-area scoring version 2 (19 Dec): a forecast with a gap in its gusts no longer gets a strongest gust worked out from the remaining hours. Live days are scored again by the daily run. `backtest/public/rebuilt.json` still says version 1: it was worked out again as a check and every result was the same.
- The local preview server answers 404 for a missing file instead of stopping (19 Dec).
- One failing Open-Meteo height no longer throws away the other two (19 Dec).
- The combined rating moved from the page into `public/combine-core.mjs`, with tests; results are the same (19 Dec, 24,000 cases compared).
- Quick fixes (19 Dec): the stray backslashes in the "Feels like" note are gone, the unused `snowWindows()` and the unused dot-chart mode of the page's chart function (now `rideChart`) are removed, and the verdict limits (60 good, 40 mixed) are defined once per module (`GOOD`, `MIXED`, `band` in `ride-core.mjs`, a copy in `combine-core.mjs`, a test keeps them equal).
- Page tests (19 Dec): the real page rendered in jsdom with fixed data, 35 scenarios (snapshots, tooltips, clicks, settings, failures), as a safety net before the page is split into modules.
- The parallel back-fill test no longer depends on timing, so a busy machine cannot fail it (19 Dec, #8).
- "On the mountain now": lift numbers for Madrisa, Gotschna and Parsenn from Davos Klosters Mountains, with each lift folded away (21 Dec, backlog item 6 step 4).
- "On the mountain now": links to lift status and the Madrisa, Gotschna/Parsenn and Klosters village webcams (18 Dec, backlog item 6 step 2).
