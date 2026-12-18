# Back-testing for the five ski areas: design and stage 1 plan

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

1. **Collect** (this plan, build now): save forecasts, Holfuy and SLF readings, back them up, and fix the missed snow checks.
2. **Score and show** (own plan later): hourly and daily scores per site, sunshine estimate, Arosa and KLA, and the page. Each score is marked *same place*, *nearby* or *stand-in*; only *same place* scores rank forecasts against each other. An hour of Holfuy wind needs at least 2 of its 4 readings. New sites stay out of the side-by-side check.
3. **Correct** (after 4 to 6 weeks of readings): learn each model's usual error at each station from earlier days only, and show raw and corrected scores together.

## Back-filling the past (script built 18 Dec 2026)
`npm run backtest:backfill` rebuilds the past into local files under `out/backfill/` (not in git, not in the database). It covers 1 November 2025 to yesterday, newest day first, and can be stopped and started again. Scoring from these files is part of stage 2, not built. Results made from this must be marked as rebuilt, like the dashboard's Open-Meteo history.
| Data | Past available |
|---|---|
| ECMWF IFS 9 km | complete runs from `single-runs-api.open-meteo.com`, for the whole range (from March 2024 according to their documents) |
| MeteoSwiss ICON-CH1, ICON-CH2 | complete runs from the same address, days from 3 April 2026; some runs are missing |
| DWD ICON (`icon_seamless`) | complete runs from the same address, days from 3 April 2026; slow (up to 3 minutes a request) |
| SLF automatic stations | every reading since the 1990s (DAV6: 2022), in files about 4 days behind |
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
| Vercel reply size | 4.5 MB | accuracy log 0.75 MB | log backup fails in about 10 months | Medium |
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

#### BigQuery, for stage 2 to decide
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
