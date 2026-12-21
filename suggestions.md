# Suggestions

Changes proposed and discussed. Checked on 18 Dec 2026 against the code, that day's backup, the GitHub runs, the live sources and the published plan limits. Built so far (18 Dec): saving every forecast (section 1, steps 1 to 5 and 7) and the move to Vercel Schedules (Scheduling, below), both live; the back-testing app (section 2, as changed on 18 Dec: one repo, two apps) with section 1's steps 6 and 8, built in `backtest/` and deployed as the Vercel project `klosters-backtest` (its two Redis environment variables are set); the history import (section 3); and the small file changes (section 4). Still open: order of work, steps 3 and 4; a permanent copy of the backups (section 3); confirming that Vercel Schedules runs six times a day (Scheduling). The Open-Meteo archive extra (section 1) is optional and not built.

**Order of work**
1. Save every forecast in this repo, and back those records up. Forecasts not saved are lost, so this comes first. **Built 18 Dec**; they are scored and shown by the back-testing app (step 2).
2. Set up the back-testing app: it collects its own measurements, scores the dashboard's snapshots, and imports the history. **Built and deployed 18 Dec (`backtest/`, project `klosters-backtest`); connected to the database.**
3. Run old and new side by side until the scores agree. **Started 18 Dec, not proven yet:** the ride ratings 1 and 3 days ahead matched (all 22 per-source comparisons and the combined ones, data through 17 Dec), but both sides were still scoring the same imported log rows. The real test starts once the new app scores saved forecasts (from about 20 Dec). The check covers ride ratings only, not temperature, snow or wind. **First real comparison, 20 Dec:** the forecasts issued on 19 Dec gave the same ratings in both, except Met.no one day ahead, which the new app dropped because its snow look-back is incomplete (fixed the same day). Those issued on 18 Dec differ for good: the first snapshot was saved at 12:05, after the dashboard had logged that day's forecasts. The app's run of 11:03 UTC on 18 Dec counted no snapshots yet (the dashboard's latest was saved at 11:05): check that the count is above zero after the 03:37 run on 19 Dec.
4. Only then remove back-testing from the dashboard.

Next steps for the back-testing app itself (the five ski areas) are in `Backtesting_Plan.md`.

## 1. Forecast back-testing: keep every forecast

**Goal:** store what every model forecast for every day ahead, then score each of those forecasts once the day has passed.

**Today:** the accuracy log keeps only the forecasts 1 and 3 days ahead (`LEADS` in `lib/accuracy.mjs`), only the first one saved each day, as daily summaries and ride-score inputs. Everything else is overwritten at the next refresh. MeteoSwiss and Met.no forecasts that were not saved cannot be recovered.

**Decided (18 Dec)**
- Save a snapshot at **every refresh**, starting now in this repo.
- Keep the **hourly** values as well as the daily summaries and ride-score inputs. Without them, a change to the riding hours makes saved forecasts impossible to re-rate (this has already happened to some December rows).
- The **first** forecast saved each day counts in the headline scores, the same rule as today's log. Later ones are stored and can be reported separately.

**Proposed** (steps 1 to 5 and 7 built on 18 Dec in `lib/snapshots.mjs`, see README, Forecast snapshots; steps 6 and 8 built the same day in the back-testing app, `backtest/`)
1. In `lib/refresh.mjs`, write one compressed record per refresh, taken from each source's `hourly` series before it is dropped. Key it by fetch time, so nothing is overwritten.
2. Skip any source marked `stale`: it is old data reused after a failed fetch. `updateAccuracy` already does this.
3. A snapshot that fails to save must be logged, but must not stop the normal refresh.
4. Keep the model's run time where there is one (MeteoSwiss and Met.no). Open-Meteo gives none: its `run` is our own fetch time, so repeats there can only be found by comparing the values.
5. Carry over the existing part-day marks (`partial` and `hours` from `lib/series.mjs`, and `ride.partial`).
6. Score each saved forecast once its day has passed; report by model and by days ahead.
7. Extend the backup and restore to the new records, and leave the existing log intact. Vercel limits a response to 4.5 MB, so export the snapshots in parts, for example one day at a time.
8. Show accuracy beyond 1 and 3 days in the back-testing app.

**Range available on 18 Dec (days ahead):** ECMWF IFS 14, Met.no 9 (8 full days and a part day; later days built from coarser 6-hour steps), MeteoSwiss 8, DWD ICON 7.

**Storage:** as built, one snapshot of all 11 sources (hourly series plus daily rows, ride inputs and scores) is 276 KB of JSON, 39 KB gzipped or 20 KB with Brotli, stored as 27 KB of base64 text (measured 18 Dec; the earlier estimate of 14 KB compressed did not include the daily rows). At 6 a day that is about 60 MB a year. The Upstash free plan holds 256 MB, so there is room for several years.

**Refreshes did not run every 4 hours.** GitHub started the refresh job only 18 times from 9 to 18 Dec, about 2 a day instead of 12. Visits and the daily Vercel cron added some. Every refresh is saved, so the timing decides how complete the record is (see Scheduling below).

**Possible extra:** Open-Meteo's archive also has other days ahead. Over the last 50 days, temperature is there for ECMWF up to 7 days ahead and ICON up to 6. The other variables are not checked yet. This could fill in Open-Meteo forecasts that were never saved, marked `backfill`.

### Scheduling

Vercel's old cron runs once a day on the free plan. Its replacement, **Vercel Schedules** (in beta), is documented as allowing a run every 15 minutes on the free plan, at a time up to 15 minutes late. That would cover the 4-hour refresh in both apps without GitHub or visitors. Note that its schedule can follow Zurich time, and that the old `crons` entry must be removed in the same change or the job runs twice.

**Built 18 Dec:** `vercel.json` has a `refresh` schedule calling `/api/refresh` at 00:07, 04:07, 08:07, 12:07, 16:07 and 20:07 Zurich time, and the `crons` entry is gone. `/api/refresh` only refreshes when one is due, so a late or doubled call is harmless. Still to confirm on the account after the deploy: that Hobby accepts it and that it runs six times a day. The GitHub poke stays as a back-up until then.

## 2. Split into two separate apps

**Changed on 18 Dec (later the same day): one repo, two apps, shared code.** Once the dashboard saved every forecast itself, the two-repo plan below meant copying about 1,000 lines and fetching every source twice. The user chose instead: the back-testing app lives in this repo (`backtest/`), deploys as a second Vercel project, shares `lib/` and the ride score, reads the dashboard's snapshots and accuracy log from the same Redis database (never writing them, its own keys start with `backtest:`) and fetches only the measurements. The dashboard keeps fetching and saving snapshots (two Redis commands a refresh) and will lose its accuracy features: no actuals, no scoring, nothing shown. Built in `backtest/` the same day and deployed as the Vercel project `klosters-backtest` (see README, Back-testing app). The trade-off accepted: back-testing depends on the dashboard, and both share one database and its free-plan limits.

What follows is the original two-repo plan, kept for the record. The lists of what leaves and changes in the dashboard still apply at the switch-over, except that shared files stay in `lib/` rather than being copied.

**Goal (original):** the dashboard and the back-testing become two apps in two repos. The dashboard no longer contains **or shows** any back-testing: it does not collect actuals, score forecasts or display accuracy results.

**Decided (18 Dec, replaced the same day, see above):** the back-testing app collects its own forecasts and its own measurements. Neither app depends on the other.

```
Dashboard app                     Back-testing app
fetch forecasts + SLF             fetch forecasts every 4 hours, save all (hourly)
  → /api/data                     fetch actuals, score
forecast page                     its own store, API, page and backup
```

**Leaves the dashboard repo**
- `lib/accuracy.mjs`, `lib/obs.mjs`, `lib/history.mjs`, `lib/backup.mjs`
- `lib/forecast.mjs`: only the accuracy code uses it (the page has its own copy of the mapping, in `public/combine-core.mjs`)
- `api/backup.js`, `scripts/restore-backup.mjs`, `.github/workflows/backup.yml`, the `BACKUP_TOKEN` variable and secret
- The snapshot saving added in section 1
- Tests: accuracy, history, backup and forecast, plus the accuracy log tests inside `test/ride.test.mjs` (the rest of that file stays). Since 19 Dec also the `accuracy-*` page scenarios and their snapshots (`test/helpers/page-scenarios.mjs`, `test/fixtures/page/`) and `test/fixtures/accuracy.json`; `test/refresh.test.mjs` stays, but its recorded results must be written again

**Changes in the dashboard repo**
- `lib/refresh.mjs`: no more fetching actuals, history backfill or accuracy log
- `lib/slf.mjs`: `end_of_day_hs` is only used for the snow check
- `api/data.js`: remove `?part=accuracy` and `publicView`
- `scripts/serve-local.mjs` (uses `publicView`) and `scripts/local-refresh.mjs` (prints the number of log rows)
- `public/index.html` and `public/app/accuracy.mjs` (all the page's accuracy code; remove its import, `wireAccuracy()` and `accuracyAfterReload()` in `public/app/main.mjs`):
  - the accuracy scoreboard, Open-Meteo history, "What was measured" and accuracy log sections
  - `renderAccuracy`, `renderHistory` and `fetchAccuracy` (the second fetch, `?part=accuracy`, made only when the section is opened since 19 Dec)
  - the page description, which mentions the accuracy log
  - the `observations` entry in `GROUP_NAME`
  - the notes on rebuilt history and on measurements in "How the numbers were made"
  - the settings panel line and the code comment that mention the accuracy section
- `README.md`, `CLAUDE.md` and `BACKLOG.md`: remove or move what describes back-testing

**Stays in the dashboard:** the forecast fetchers, SLF bulletin and latest station readings, the ride-day score, the settings panel and all the forecast views.

**Copied to the back-testing app (needed by both)**
- The fetchers: `lib/meteoswiss.mjs`, `lib/openmeteo.mjs`, `lib/metno.mjs`, and the station part of `lib/slf.mjs` (for the snow check)
- The score: `public/ride-core.mjs`, `lib/ride.mjs`, `lib/feels.mjs`
- The helpers: `lib/series.mjs`, `lib/time.mjs`, `lib/http.mjs`, `lib/store.mjs`, and the refresh timing (`lib/schedule.mjs`, `lib/ondemand.mjs`) if still needed

**Risks**
- **The live MeteoSwiss and Met.no forecast record cannot be rebuilt.** Back it up, import it and run side by side before removing anything from the dashboard.
- **The same code lives in two repos.** The ride score must stay identical, so both need a test against the same frozen reference. A fix to a fetcher must be made in both.
- **Each source is asked twice.** MeteoSwiss files are large (about 33 MB each, six per run) and Open-Meteo can refuse requests when a shared address asks too often.
- **Small differences from the dashboard.** The two apps fetch at different moments, so a saved forecast may not be exactly what visitors saw.
- **Timing.** The new app has no visitors to start a refresh, so it needs a reliable schedule (see Scheduling above).
- **Storage.** Upstash's billing page says the free plan allows one database per account; its pricing page is less clear. Check before assuming the new app gets its own for free.

## 3. Back up the history so far and import it into the back-testing app

**Import built 18 Dec** (`importLegacy` in `backtest/lib/backtest.mjs`): every run copies the dashboard's log rows issued before the first snapshot, keeping their flags, and the station measurements and snow depths, so no separate import script is needed while both apps share the database; once the dashboard's log is gone, what was imported stays. The side-by-side check of step 6 is on the back-testing page. A permanent copy of the backups outside the 90-day artifacts is still open.

**Goal:** nothing recorded so far is lost, and the new app starts with it.

**What there is** (`accuracy_log.json` in Redis, 908 rows on 18 Dec)
- 352 rows saved live, 1 and 3 days ahead. Full forecasts were issued from **6 Dec**. The 66 rows marked `snow_only`, issued 4 to 6 Dec, hold snowfall only.
- 556 rows rebuilt from Open-Meteo's archive (marked `backfill`), for 22 Oct to 7 Dec.
- Hourly station measurements (only the last 60 days are kept), daily snow depths and the scoreboard summary.

A daily GitHub Action already backs up this whole file (the 18 Dec run succeeded). Each copy is **deleted after 90 days**, so it is not a permanent archive.

**Back up**
1. Download the latest backup artifact, or call `/api/backup` with the token. `/api/data?part=accuracy` is not enough: it leaves out the rebuilt rows and the hourly measurements.
2. Save `/api/data` as well. It holds forecasts further ahead that the log does not, and can be the first snapshot, with daily values only.
3. Keep a permanent copy of both outside the 90-day artifacts and outside the public repo.

A first copy of both was taken on 18 Dec, kept outside the repo (`KlostersSnow-backup-2026-12-18` in the home folder). It was checked and is readable.

**Import**
1. Write a one-off import script in the back-testing app that converts the old file, and the snapshots saved by section 1, into the new records.
2. Keep the `backfill` mark, so rebuilt rows never count in the live scores, and the `backfill` marker on the log itself, so the rebuild does not run again.
3. Keep `snow_only` rows, `snow_check`, `hs_daily` and `ride_legacy`. 66 other live rows had their rating set aside (`ride_legacy`) after formula or riding-hours changes. Their weather numbers still count.
4. Accept the gaps: old rows have the date issued but no fetch time, no hourly values, and only 1 and 3 days ahead.
5. Make it safe to run twice (no duplicates), and have it refuse to overwrite newer data.
6. Check it: row counts match, and the new app's scores for 1 and 3 days match the old scoreboard, compared on data with the same `updated_at` and using the first-of-the-day rule.

`scripts/restore-backup.mjs` only puts the file back in its old form, so it is not enough for the import.

**When:** import once the new app can store records, then again at the switch-over to pick up the days in between.

**Measurements older than 60 days** drop out of the log but are not lost: MeteoSwiss's station files (`_h_recent`) go back to 1 Jan 2026. Snow depth from the SLF stations is more fragile. Each refresh reads only about 16 days, so keep `hs_daily` safe.

## 4. Small changes to other files

Found during the 18 Dec check. Made on 18 Dec: the `BACKLOG.md` and `CLAUDE.md` items, the `README.md` line, the footer wording and the `vercel.json` change.

- **`BACKLOG.md`**
  - Update the 18 Dec note: hourly snapshots decided, and the back-testing app collects its own data.
  - Link item 4 (review the accuracy scale and rank forecasts) to this file: more days ahead and more data change that work.
  - Item 1 says `/api/data` is cached for 2 minutes. It is 5 (`s-maxage=300` in `api/data.js`).
  - Section 5: add Vercel Schedules as a possible fix for the late refreshes.
- **`README.md`**: update the line describing `suggestions.md`.
- **`CLAUDE.md`**: mention `suggestions.md` beside `BACKLOG.md` under open work.
- **`public/index.html`**: done on 18 Dec. The footer said "nothing stored in your browser", but the settings panel saves choices there. It now says "No logins and no tracking. If you choose your own settings, they are saved in this browser only."
- **`vercel.json`**: done on 18 Dec, Vercel Schedules in place of the daily cron (see Scheduling in section 1).

## 5. More data for the dashboard (ideas only, nothing built)

Found on 18 Dec 2026 while looking for free sources for the back-testing app, by calling each service. All work without a login or key. The dashboard itself is not being changed: these are options for later, to be agreed before building any.

- **Live wind and temperature at the ski areas** from Holfuy: Gotschnagrat (376, 2280 m), Madrisa Schaffürggli (1668, 2372 m) and Brämabüel at Jakobshorn (1572, 2491 m). The API (`https://api.holfuy.com/?s=1572,376,1668&info`) is free for non-commercial use, at most one call a minute. Its terms ask for Holfuy to be named with a visible link to each station page next to the data. It gives only the latest average, no history.
- **Fresher SLF station readings.** The station files read today (`measurement-data.slf.ch`) were last updated on 14 Dec. The live feed (`https://measurement-api.slf.ch/public/api/imis/measurements`) was under an hour old, with snow depth, temperature and wind every 30 minutes, but holds only 24 hours. There are 16 stations in the region. Wind is in m/s. Licence CC BY 4.0. Since 18 Dec 2026 the dashboard reads its two snow depths (KLO2, KLO3) from it as well (`lib/slf.mjs`), the old files staying as a fallback.
- **Rain and snow measured in Klosters itself:** the MeteoSwiss rain gauge KLA (1186 m, every 10 minutes) and the SLF manual snow site 5KK0 (daily).
- **More MeteoSwiss forecast points:** 90 in the region, including Pischahorn, Flüelapass, Arosa and Silvrettahütte. They are in the files already downloaded, so more points add little time.
- **Detailed models through Open-Meteo:** MeteoSwiss ICON-CH1 (about 2 days ahead) and ICON-CH2 (about 5 days). Adding them to the ride rating would change the rule of four forecasts with one vote each, so that needs a decision.
- **More from the avalanche bulletin:** the neighbouring regions (CH-5112 Southern Prättigau, CH-5113 Western Silvretta), and past bulletins by date.

**Limits to fix on the dashboard (checked 18 Dec 2026; the first two built 19 Dec, the third waits for the side-by-side check).** Estimates from running the code locally; live usage was not visible.
- **Cache the accuracy data for 1 hour instead of 5 minutes (built 19 Dec).** It changes every 4 hours. Each uncached view reads about 1 MB from Redis, so at worst visits could use about 8 GB of the 10 GB a month; this cuts that to under 2 GB.
- **Raise the refresh limit from 60 to 300 seconds (built 19 Dec).** A refresh takes about a minute on Vercel, so one slow source could cut it off.
- **Remove the old accuracy log** once back-testing has replaced it. At its current growth, its backup would have passed Vercel's 4.5 MB reply limit in about 10 months; since 19 Dec it is gzip-compressed, which puts that years away, but every refresh still reads and writes the whole log.
