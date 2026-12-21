# Back-testing for the five ski areas: design, stage 1 and stage 2 (both live)

**Scope: the back-testing app only.** The dashboard's page, rating, refresh and settings do not change. Ideas for the dashboard are in `suggestions.md`, section 5.

## Context

The back-testing app (`backtest/`) scores forecasts for Klosters against two stations, Weissfluhjoch and Davos. The spike on 18 Dec 2026 found that only 1 of the 11 forecast rows is for the place it is scored against. The rest are 1 to 12 km away, and moving the forecast to the station changed DWD ICON's daytime wind by 11 to 21 km/h on average. Some of what is counted as forecast error is therefore only distance.

**Goal:** find out how good each forecast is at Parsenn/Gotschna, Madrisa, Jakobshorn, Pischa and Rinerhorn, hour by hour, with each forecast made for the place it is checked against.

**Decided with the user**
- All five ski areas, plus the three Holfuy stations (1572, 376, 1668).
- Back-testing app only. The dashboard must not change. Ideas for it are in `suggestions.md`, section 5 (added, not yet committed).
- Collect first, score and show second. Missed Holfuy readings, Met.no forecasts and (after about 3 days) MeteoSwiss local forecasts cannot be recovered; most of the rest can (see Back-filling the past).
- Work on branch `backtest-locations-granularity`.

**Not included:** changes to the dashboard's page, rating or refresh; any source that needs a login; avalanche bulletin scoring (there is no measurement to score it against, and past bulletins can be fetched by date later).

## Weather sources

All are free, need no login or key, and answered when tested on 18 Dec 2026.

### Forecasts (saved once a day)
| Source | What we take | Range | Place |
|---|---|---|---|
| **MeteoSwiss local forecast** | Weissfluhjoch, Davos, Klosters, Weissfluh, Madrisahorn, Pischahorn | about 9 days | fixed points only |
| **MeteoSwiss ICON-CH1** (Open-Meteo) | all 8 sites | about 2 days | exact position, 1 km grid |
| **MeteoSwiss ICON-CH2** (Open-Meteo) | all 8 sites | about 5 days | exact position, 2 km grid |
| **DWD ICON** (Open-Meteo) | all 8 sites | about 7 days | exact position |
| **ECMWF IFS, 9 km** (Open-Meteo) | all 8 sites | 15 days | exact position; nearest grid point 3 to 9 km away |
| **Met.no** | all 8 sites | about 9 days | exact position |

ECMWF here is `ecmwf_ifs`, not the dashboard's coarser `ecmwf_ifs025`, whose nearest grid point is 8 to 21 km away.

### Measurements
| Source | What we take | How often |
|---|---|---|
| **Holfuy** | wind, gusts, direction, temperature at Gotschnagrat 376, Schaffürggli 1668, Brämabüel 1572 | every 15 min, 07:00 to 17:00 |
| **SLF automatic stations** | snow depth, temperature, wind, reflected light: PAR2, WFJ2, KLO1, KLO2, KLO3, DAV1, DAV2, DAV6, SLF2 | twice a day (the live feed holds 24 h of 30-min readings) |
| **SLF manual snow sites** | snow depth and new snow: Klosters 5KK0, Davos 5DF0, Weissfluhjoch 5WJ0, Frauenkirch 5MA0 | with the SLF stations |
| **MeteoSwiss stations** | Weissfluhjoch, Davos (already used); Arosa for sunshine; Klosters KLA rain gauge | stage 2, as the files go back to 1 January |

### Terms to follow
- **Holfuy approved the collecting** (18 Dec 2026). Their general terms forbid collecting data by script without agreement. `HOLFUY_ON` switches it off if that changes.
- **Holfuy:** non-commercial, at most one call a minute, named as the source with a visible link to each station page wherever its data is shown.
- **SLF:** CC BY 4.0, named as the source. **MeteoSwiss:** "Source: MeteoSwiss".
- **Open-Meteo:** non-commercial, CC BY 4.0, under 10,000 calls a day. **Met.no:** CC BY 4.0, coordinates to at most 4 decimals.

### Tested and left out
Open-Meteo and MeteoSwiss satellite sunshine, and sunshine worked out from SLF light sensors. At Weissfluhjoch and Davos all were less accurate than using the nearby sunshine sensors. 

## The eight sites

Forecasts are requested at the **station's** position and height, not the middle of the ski area.

| Site | Position, height | Wind and temperature | Snow | MeteoSwiss point | Station on the area? |
|---|---|---|---|---|---|
| **Gotschna (Parsenn)** | 46.8587, 9.8457, 2280 m | Holfuy 376 | PAR2 | Weissfluh: nearby | yes |
| **Weissfluhjoch (Parsenn)** | 46.8333, 9.8064, 2691 m | MeteoSwiss WFJ | WFJ2 | same place | yes |
| **Madrisa** | 46.9177, 9.8701, 2372 m | Holfuy 1668 | KLO2 | Madrisahorn: nearby | yes |
| **Jakobshorn** | 46.7806, 9.8493, 2491 m | Holfuy 1572 | DAV6 (3 km) | none | yes, snow nearby |
| **Pischa** | 46.8413, 9.9317, 2299 m | SLF KLO3 | KLO3 | Pischahorn: nearby | no, about 3 km |
| **Rinerhorn** | 46.6989, 9.8194, 2558 m | SLF DAV2 | DAV2 | none | no, about 4 km |
| **Davos (valley)** | 46.8130, 9.8436, 1594 m | MeteoSwiss DAV | SLF2, 5DF0 | same place | reference |
| **Klosters (valley)** | 46.8652, 9.8897, 1186 m | none | 5KK0; rain from KLA | same place | reference, rain and snow only |

**Sunshine for the five areas:** the average of Weissfluhjoch, Davos and Arosa, marked "estimated from three stations", with the spread between them shown. In the spike this kind of estimate missed by 6 to 7 points.

## Three stages

1. **Collect** (built and live since 18 Dec 2026): save forecasts, Holfuy and SLF readings, back them up, and fix the missed snow checks.
2. **Score and show** (live since 19 Dec 2026, see "Stage 2" at the end): hourly and daily scores per site, from the live data and the back-fill, and the page. New sites stay out of the side-by-side check.
3. **Correct** (after 4 to 6 weeks of readings): learn each model's usual error at each station from earlier days only, and show raw and corrected scores together.

## Back-filling the past (script built 18 Dec 2026)
`npm run backtest:backfill` rebuilds the past into local files under `out/backfill/` (not in git, not in the database). It covers 1 November 2025 to yesterday, newest day first, and can be stopped and started again. Since 19 Dec 2026 it works on four days at once: each answer takes about 15 seconds, so one at a time used only a tenth of the limit of 300 a minute. They are scored with `npm run backtest:score-past` (stage 2). Results made from this must be marked as rebuilt, like the dashboard's Open-Meteo history.
| Data | Past available |
|---|---|
| ECMWF IFS 9 km | complete runs from `single-runs-api.open-meteo.com`, for the whole range (from March 2024 according to their documents) |
| MeteoSwiss ICON-CH1, ICON-CH2 | complete runs from the same address, days from 3 April 2026; some runs are missing |
| DWD ICON (`icon_seamless`) | complete runs from the same address, days from 3 April 2026; slow (up to 3 minutes a request) |
| SLF automatic stations | every reading since the 1990s (DAV6: 2022), but the files **stopped updating on 14 Dec 2026**, so 15 to 17 Dec is missing unless SLF resumes |
| SLF manual snow sites | daily files (Klosters 5KK0 tested, since 1945) |
| MeteoSwiss local forecast | only about 3 days. 16 to 18 Dec 2026 were saved and are with the back-fill files, not in the database |
| Met.no | no archive known |
| MeteoSwiss stations | hourly, the whole range (Weissfluhjoch, Davos, Arosa, Klosters rain gauge) |
| Holfuy | not available: their past data will not be used (decided 18 Dec 2026), their readings start on 18 Dec 2026 |

- The forecast used for a day is the one the 00:37 collection would have had: the 18 UTC run of the evening before (12 UTC for ECMWF), or up to 12 hours earlier if it is missing, never a later one.
- The service puts today's summer or winter time on every hour when asked for Zurich time, so the script asks for UTC and converts.
- Free limits: one request at a time, at most 8,500 counted calls a UTC day, so the full range takes more than one day.

This allows months of scores at Pischa, Rinerhorn, Weissfluhjoch and Davos. Gotschna, Madrisa and Jakobshorn have station readings only from 18 Dec 2026.

## Limits

Checked on 18 Dec 2026 by running the real code on a Mac with an in-memory store. Live usage was **not** visible: it needs someone with access to the Claireb82 Vercel team and the Upstash console.

| Limit (free plans) | Allowed | Now | With stage 1 | Risk |
|---|---|---|---|---|
| Redis transfer | 10 GB a month | about 0.4 GB plus visits (about 1 MB per uncached view) | visits could add up to 8 GB at worst; full daily backups could reach almost 3 GB after a year | **High** |
| Vercel reply size | 4.5 MB | accuracy log 0.75 MB | log backup would have failed in about 10 months; gzip-compressed since 19 Dec, so years away | Low (was Medium) |
| Redis storage | 250 MB (one page says 256) | a few MB, 75 MB a year | plus an estimated 30 to 45 MB a year: full in about 2 years | Medium |
| Vercel schedule runs, whole team | 5,000 a month, at most every 15 min | about 220 | about 1,500 | Low |
| Vercel CPU | 4 hours a month | about 6 min at Mac speed | slightly more | Low |
| Redis commands | 500,000 a month | a few thousand | about 20,000 | Low |
| Redis request size | 10 MB | under 1 MB | each record far below | Low |

### Built into stage 1
- **Smaller backups:** the last 7 days each day and a full copy once a month (see Backup), instead of everything every day.
- **More time:** 300 seconds for the back-testing app's collection and scoring.
- **Less data:** forecasts compressed and saved once a day, not at every refresh.
- **A storage warning:** the back-testing page shows the estimated Redis storage used (from the sizes of the saved records) and warns at 60%.

### Shared with the dashboard
Both apps use the same Redis database, so page views on the dashboard count towards the same transfer limit. This plan keeps back-testing's own share small; it does not change the dashboard's.

The only shared code touched is three fetchers in `lib/`, which gain optional settings. The dashboard does not use them, and tests must show its results stay the same.

### Schedules
- On the free plan, every run starts up to 15 minutes late. **Some Holfuy readings will therefore be missed**, so coverage is recorded and incomplete hours are handled in stage 2.
- The dashboard's new 4-hourly schedule is not proven yet: the refresh seen on 18 Dec started at 12:05, before its 12:07 slot. Check it before relying on the same feature here.
- GitHub is not a dependable fallback: 3 or 4 refreshes a day that week, and the 18 Dec backup ran more than 6 hours late.

## Stage 1: what to build

### 1. Sites: `backtest/lib/sites.mjs` (new)
The site table above as data: id, name, position, height, wind/snow stations, MeteoSwiss point key and match label. Everything else reads from it.

### 2. Fetchers
- Add **optional parameters** to the shared fetchers, with today's values as defaults, so the dashboard's calls give the same result:
  - `fetchMeteoSwiss(points = POINTS)` in `lib/meteoswiss.mjs`
  - `fetchMetNo({ lat, lon, altitude })` in `lib/metno.mjs`
  - `lib/openmeteo.mjs`: move the conversion of one model's answer into an exported function, so the one-hour shift stays in one place
- New `backtest/lib/stations.mjs`: Holfuy (`https://api.holfuy.com/?s=376,1572,1668&info`) and SLF (`https://measurement-api.slf.ch/public/api/imis/station/<code>/measurements` and `study-plot/station/<code>/measurements`). Convert SLF wind from m/s to km/h.
- All eight sites and four models go in one Open-Meteo request.

### 3. Collection: `backtest/lib/collect.mjs` (new)
| Key (all start with `backtest:`) | Holds |
|---|---|
| `fc:YYYY-MM-DD` | 13 fields: `meteoswiss`, `openmeteo:<model>` (4) and `metno:<site>` (8): hourly series, fetch time, model run; compressed with `encodeSnapshot` (changed while building: with one field per group, one failed site would have blocked or lost the other seven) |
| `fc_days` | the days saved |
| `holfuy:YYYY-MM-DD` | one field per station and reading time |
| `slf:YYYY-MM-DD` | one field per station: that day's readings |

- **Forecasts are never overwritten:** written with `hsetnx`. Each group saves on its own, so one failed source does not lose the others.
- **Hourly values only.** Daily rows and ride scores can be worked out again with `dailyRows` and `addRide`.
- **SLF readings are merged** by reading time with what is saved. A failed read stops the write, so an outage never looks like an empty day.

### 4. Endpoints and schedules
| Route | When (Zurich) | Does |
|---|---|---|
| `backtest/api/collect.js` | 00:37 and 12:37 | SLF readings; forecasts for any group not yet saved today, so 12:37 is the second chance |
| `backtest/api/holfuy.js` | every 15 min, 07:00 to 16:45 | latest Holfuy readings |
| `backtest/api/refresh.js` (exists) | 03:37, unchanged | scoring; time limit raised from 60 to 300 s |

- Add both to `schedules` and `functions` in `backtest/vercel.json`, with 300 s for `collect`.
- Anyone can call these addresses, so each uses `store.tryLock`: at most one Holfuy call every 2 minutes and one collection every 10.
- `collect` answers with what was saved and what is missing.

### 5. Missed snow checks: `backtest/lib/backtest.mjs`
The SLF files read today were 4 days old on 18 Dec, and each day is scored only once, so its mountain snow check can stay empty for good.
- Add end-of-day snow depths for KLO2 and KLO3 from the collected live readings to `hs_daily`.
- At each run, fill empty `snow_check` values for days scored in the last 45 days, once the depths are there. Nothing else in a scored day changes.

### 6. Backup
- New `backtest/api/backup.js`, with the same token check as `lib/backup.mjs`, one day per call. It covers the new data plus `obs.json` and `hs_daily.json` (an open item in `BACKLOG.md`).
- Extend `.github/workflows/backup.yml`:

| Copy | When | What | Where |
|---|---|---|---|
| Recent | daily | the last 7 days, plus the accuracy log, `obs.json` and `hs_daily.json` | Google bucket; GitHub artifacts (90 days) for everything except Holfuy |
| Full | monthly | everything | Google bucket only: 13 months, and one a year for good |

- **Holfuy readings go only to the private bucket.** The repo is public, and republishing their raw data there would need their agreement.
- Until the bucket exists, keep today's full daily copy in GitHub artifacts, and leave Holfuy out of it.
- The workflow fails if yesterday has no forecasts or no readings, or if an upload fails, so a silent stop is noticed.
- New `scripts/restore-backtest.mjs`, modelled on `scripts/restore-snapshots.mjs`: adds what is missing, never overwrites.
- **Needs the user:** set `BACKUP_TOKEN` on the `klosters-backtest` Vercel project, with the same value as the dashboard.

#### Google Cloud Storage (set up 18 Dec 2026)
**We need a new Google project for this.** It holds only the Klosters backups and is kept separate from any other project. The project, the bucket, the access and the budget alert were set up on 18 Dec 2026.
- **One private bucket** in Finland (`europe-north1`), with public access blocked. Dated file names, so nothing is overwritten.
- **Access:** the GitHub workflow signs in through Workload Identity Federation, limited to this repo's `main` branch, so no key is stored. It may only add files to this bucket, not read, change or delete them.- **Cost:** no free storage in Europe. At roughly 0.1 GB a year of new data, expect cents a month, not yet confirmed for Finland. Full copies add up, so a bucket rule deletes `monthly/` files after 13 months and daily files after 90 days; the January copy is also saved under `yearly/`, which is kept for good. The workflow itself never deletes. Set a small budget alert; it warns but does not stop spending.
- **Each step needs the user's go-ahead:** creating the new project, setting up payment for it, the bucket, the access and the alert.

#### BigQuery (proposed for stage 2: not now)
It could hold the scoring history for questions such as "which forecast is best for wind at Madrisa, 3 days ahead?". The free allowance is 10 GB and 1 TB of queries a month. It does not replace Redis for the page.

### 7. Documents
This file (`Backtesting_Plan.md`) is the design. Update `README.md`, `CLAUDE.md`, `BACKLOG.md` and `suggestions.md` in the same change. Add Holfuy to the page's source line.

## Order of work
**Shipped in two parts (decided 18 Dec), so collecting starts sooner:** part A is steps 1 to 4, part B steps 5 to 7; documents and review come with each. Between the two, the new data is only in Redis.

**This repo is public:** keep personal details (accounts, other projects, payment set-up) out of every file and commit.

Write each test before its code.
1. Sites and fetcher parameters, with tests that the dashboard's defaults are unchanged.
2. Station fetchers.
3. Collection and storage.
4. Endpoints, schedules, and a local script (`npm run backtest:collect`).
5. Snow check fix.
6. Backup and restore, with the Google upload switched off until the bucket exists.
7. Storage estimate and warning on the page.
8. Documents, full test run, code review.

## Verification
- **Tests (`npm test`):** existing tests still pass. New tests cover: default fetcher calls unchanged; the Open-Meteo hour shift; m/s to km/h; a second collection overwrites nothing; one failed source leaves the rest saved; a failed read writes nothing; Holfuy duplicates ignored; an empty snow check is filled later; backup needs the token; restore never overwrites; the storage warning appears at 60%.
- **Real run on disk:** `npm run backtest:collect` into `./out`. Expect 6 MeteoSwiss points, 8 sites × 4 models and 8 Met.no series, 3 Holfuy and 9 SLF stations. Run it again and confirm no forecast changed. Record the stored size and compare it with the estimate.
- **Dashboard unchanged:** run `npm run refresh:local` and confirm the same 11 sources and fields.
- **After deploy:** `vercel schedules list` shows the new jobs. The next day, check both collections, the number of Holfuy readings (up to 40 per station), the first backup (and, once the bucket exists, a test restore from a full copy), and Vercel's CPU use after a week.

## Going live
The branch does not deploy, so **nothing is recorded until it is merged to `main`**, which deploys both apps. Commit locally as the work goes, and ask the user before pushing, opening a pull request, merging, setting the variable or creating anything in Google Cloud.

## Stage 2: score and show (built 18 Dec, live since 19 Dec 2026)

### Built, and what changed from the plan below
The user confirmed the five points at the end on 18 Dec 2026. All three parts are built and tested. The back-fill finished on 19 Dec 2026 with no missing days (ECMWF 412 days from 1 Nov 2025, the other three 259 days from 3 Apr 2026), `rebuilt.json` is final, and a checked copy of the files is in the private bucket under `backfill/`. Live since 19 Dec 2026. The first day scored from live forecasts is 18 Dec, on 20 Dec at the earliest.
- **No wind recommendation at Pischa and Rinerhorn.** KLO3 and DAV2 stand in sheltered spots (4 to 5 km/h on average). ECMWF "won" there only because it forecasts too little wind everywhere: at Weissfluhjoch it is the worst, about 11 km/h too low. Wind, gusts and the ride rating are shown there without naming a forecast; temperature, snow and sunshine are ranked.
- **Sun-heated sensors:** at KLO3 and DAV2, readings with strong reflected light (over 300 W/m²) and wind under 7 km/h were 2 to 3 °C warmer than ICON-CH2, against about 0 to 0.5 °C in weak light. They are left out, which removes about two thirds to three quarters of the daytime temperatures from March to May. The page says so.
- **Snow and rain:** days on which neither the station nor any ranked forecast had at least 1 cm (or 1 mm) are left out and counted. A snow day runs from 07:00 to 07:00.
- **Past results** are in `backtest/public/rebuilt.json`, not `backtest/data/`, so the page loads them without a function or the database. Three periods: ski season days since 3 Apr 2026, the whole year since then, and last winter with ECMWF only.
- **Squared misses are not kept** (nothing uses them, and every day can be scored again).
- **A clear winner** must lead in at least 90% of 500 resamples of the shared days, drawn in runs of 5 days.
- **Checked on real data:** SLF and MeteoSwiss hours match best with no shift (WFJ2 and SLF2 against WFJ and DAV); the live path and the past path gave identical scores on 15 days; one result worked out separately agreed (7.0 and 6.97 km/h over 256 hours); a stored day is about 11 KB, so about 4 MB a year.
- **Seen so far (3 Apr to 17 Dec 2026):** in Klosters village all three models forecast far too little snow, ICON-CH2 almost none, because they give rain near 0 °C on days when it snowed.

**The question it answers:** for each ski area, which forecast should I trust for wind, temperature, snow and sunshine, and how many days ahead? Back-testing app only; the dashboard, its rating and the side-by-side check do not change.

### Checked on 18 Dec 2026
- **Pischa and Rinerhorn are exact matches.** Both sites are the position and height of their SLF station (KLO3, DAV2: 0 km), so forecasts can be ranked fairly there. What is missing is only that the station is not on the ski area.
- **Snow stations are further away than wind stations:** 3.2 km for Gotschna (PAR2) and Jakobshorn (DAV6), 1 km for Madrisa (KLO2), under 0.5 km for Weissfluhjoch and Davos.
- **Past SLF readings are nearly complete:** at most 1% missing at KLO2, KLO3, DAV2, DAV6 and PAR2, and no gust sensor stuck at 0 for 6 hours or more.
- **Range of the past forecasts:** ICON-CH1 covers the day itself; ICON-CH2 and DWD ICON about 4 days after it, ECMWF about 14.
- A saved MeteoSwiss forecast also holds hours from before it was fetched. Those must never be scored.

### Two labels instead of one
This replaces the single *same place / nearby / stand-in* rule.
| Label | Says | Used for |
|---|---|---|
| **Forecast to station** | *exact* (made for the station) or *nearby* (a MeteoSwiss summit point) | only *exact* forecasts are ranked against each other; *nearby* ones are shown, marked, without a rank |
| **Station to ski area** | *on the area* or *stand-in* (3 to 4 km away) | a note beside the result; it does not affect the ranking |

### What is compared
| Weather | Measured by | Score |
|---|---|---|
| Wind, gusts | Holfuy (3 areas), SLF (Pischa, Rinerhorn), MeteoSwiss (Weissfluhjoch, Davos) | hourly: average miss, and whether it is usually too high or too low; also how often gusts above a set speed were forecast |
| Temperature | same stations | hourly: average miss, too warm or too cold |
| New snow | manual sites 5WJ0, 5DF0, 5KK0: morning to morning; automatic stations: change in snow depth | daily, in cm; the automatic ones are marked as rough |
| Rain and melted snow | Davos, Klosters rain gauge (KLA), Weissfluhjoch | daily, in mm |
| Sunshine | Weissfluhjoch and Davos measured; the five areas the average of Weissfluhjoch, Davos and Arosa, marked as estimated, with their spread | daily, share of 08:00 to 16:00 |
| Ride verdict | `addRide` on the forecast and on the measurements | daily: was good, mixed or poor right? Marked as estimated where sunshine or snow is |

### Rules for a fair score
1. **Days ahead:** a forecast saved on day D counts as 0 for D, 1 for the next day, and so on.
2. **Day 0 counts only if it was saved before 06:00** Zurich time. The first collection (18 Dec, about 13:35) and any 12:37 second attempt count from day 1 on.
3. **Never score an hour that had already passed** when the forecast was saved.
4. **Same hours for everyone:** a ranking uses only the hours and days that every ranked forecast covers. ECMWF's extra winter is shown separately.
5. **A simple yardstick:** "tomorrow will be like the last day measured when the forecast was saved". A forecast that does not beat it is not useful at that range.
6. **No winner without enough data:** at least 20 shared days, and a lead that holds up when the days are resampled. Otherwise the page says "too close to call" or "not enough days yet".
7. **Daytime first:** 08:00 to 16:00 is the main result, in three blocks (08 to 11, 11 to 14, 14 to 16); all 24 hours are kept as well.
8. **Incomplete hours:** Holfuy needs at least 2 of its 4 readings in an hour, SLF both half-hours. Gusts from samples every 15 minutes can miss the peak, so that is stated beside Holfuy gust scores. Since scoring version 2 (19 Dec 2026), a forecast's strongest gust of the day is empty when it lacks a gust for any measured riding hour; version 1 used the hours that were left. The past was scored again as a check and no result changed.
9. **Doubtful readings** (a frozen wind sensor, a jump, a sensor heated by the sun) are left out and counted, never corrected.
10. **MeteoSwiss ICON and the MeteoSwiss local forecast are scored separately**, and so are all other models. Nothing here changes the dashboard's four-vote mean.

### Live scores and past scores
| | Days | Forecasts | Areas |
|---|---|---|---|
| **Live** | from 18 Dec 2026 | all six | all eight sites |
| **Rebuilt, all models** | 3 Apr to 17 Dec 2026 | ECMWF, ICON-CH1, ICON-CH2, DWD ICON | Pischa, Rinerhorn, Weissfluhjoch, Davos; snow and rain also at Klosters, snow also near the other three |
| **Rebuilt, ECMWF only** | 1 Nov 2025 to 2 Apr 2026 | ECMWF | same |

- Both use the same scoring code. They are **never added together**: the page shows them side by side, the rebuilt ones marked.
- Past scores are worked out on the Mac and saved as one small results file in the repo, `backtest/public/rebuilt.json` (planned as `backtest/data/`, moved so the page loads it directly). It needs no database space or password, and holds no Holfuy data. The raw files stay out of the repo, with a copy in the private bucket.

### What to build
**Part A: scoring and live results**
1. `backtest/lib/score-sites.mjs`: pure functions that pair forecast and measured hours, apply the rules above and return, per day, site, forecast, days ahead, weather and time block: the count, the sum of misses, of absolute misses and of squared misses. Totals for any period are then simple sums.
2. `backtest/lib/site-obs.mjs`: one hourly layout for Holfuy, SLF and MeteoSwiss readings, with Arosa and KLA added and doubtful readings left out.
3. `backtest/api/score-sites.js`, daily at 04:37 Zurich, separate from the 03:37 run so neither can stop the other. A day is scored once its readings are there, or after 14 days with what there is. New keys: `backtest:site_scores:<month>` and `backtest:sites_summary.json`. A failed read stops the run. Everything can be worked out again from the saved forecasts and readings.

**Part B: past results**

4. `npm run backtest:score-past`: the same functions on `out/backfill/`, writing `backtest/data/rebuilt.json` (now `backtest/public/rebuilt.json`).

**Part C: the page**

5. A new first section on the back-testing page. Pick an area, then see:
   - **Which forecast to trust:** one line each for wind, temperature, snow and sunshine, with the typical miss in km/h, °C, cm or percent, and "too close to call" where that is true.
   - **How it fades:** the miss by days ahead, with the simple yardstick as a line.
   - **Usually too high or too low**, by time of day.
   - **How sure we are:** days counted, live or rebuilt, and the station's label and distance.
6. The present page stays below it, including the side-by-side check. Holfuy, SLF, MeteoSwiss, Open-Meteo and Met.no are named as sources, with the Holfuy station links. Only scores are shown, not raw Holfuy readings.

Ship A first (nothing visible changes), then B, then C. Opus plans and reviews, Sonnet agents build, tests before code. Ask before every push that changes a site.

### How we know it works
- **Tests with hand-worked answers:** a forecast 5 km/h too high everywhere gives exactly that; hours before the saving time never count; a forecast shifted by one hour gets worse; a missing station gives no score, not 0; live and rebuilt never mix; 19 shared days name no winner.
- **Cross-check:** Weissfluhjoch and Davos daily results against the present scoring, with every difference explained (other place, other model, other saving time).
- **Time check:** forecasts match the stations best with no time shift, in summer and winter (done for July at Davos on 18 Dec).
- **Limits:** one run reads at most 15 days of forecasts, about 1 MB, so about 30 MB of the 10 GB a month. Measure the size of a scored day before switching it on.
- **Unchanged:** `npm test` passes, and the dashboard and the side-by-side check give the same numbers as before.

### Confirmed by the user on 18 Dec 2026
1. Rank forecasts at Pischa and Rinerhorn, marked as stand-ins for the ski area.
2. Keep the past results as a small file in this public repo.
3. Put the new section at the top of the back-testing page.
4. No BigQuery for now: the daily sums are small, and it can be added later.
5. The gust speed for the "strong wind" score: 50 km/h to start with.
