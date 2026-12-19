# Klosters weather and ride-day dashboard

A public page that shows forecasts for Klosters from several public sources side by side (no single master forecast; the ride-day result is the average of the four forecasts behind them),
a ride-day score per source, the SLF avalanche bulletin (region CH-5111, Northern Prättigau; Davos, CH-5123, the Parsenn side, is checked too and shown as its own card only when its danger rating differs; the page shows the danger level and two snow depths as cards with a link to the full bulletin, not the bulletin's text, since 18 Dec 2026) and an accuracy log
that scores each source's forecasts against what the MeteoSwiss automatic stations measured (Weissfluhjoch and Davos). No logins anywhere.

This repo holds two apps that share their code: the dashboard (the repo root) and the back-testing app (`backtest/`, see Back-testing app below), which scores every forecast the dashboard saves.

Live: https://klosters-dashboard.vercel.app. Charts work with mouse hover or touch (tap a day for the description, tap it again for the table with each source's numbers).

## Layout
- `public/index.html` – the page (vanilla JS, no build step). Reads `/api/data` at once, and `/api/data?part=accuracy` when the accuracy section is opened.
- `public/ride-core.mjs` – the ride-day score and day type as pure maths (no imports). `rate(inputs, settings)` takes an optional settings object (`powder`, `sunshine`, `wind`, `cold`, `falling`, each with a few choices; see `SETTING_CHOICES`) for people who want their own idea of a good day; the Standard settings (the default) give exactly the old score, which `test/ridesettings.test.mjs` proves against a frozen copy of the old formula. The page's "Your idea of a good day" panel uses them (see Your idea of a good day). `lib/ride.mjs` re-exports it for the server and the page loads it in the browser, so there is one copy of the numbers; `vercel.json` includes it in the functions that need it and `test/ridecore.test.mjs` checks it stays pure.
- `api/refresh.js` – the scheduled refresh, called by Vercel Schedules every 4 hours (`vercel.json`, see Schedule below), and a manual trigger. It only refreshes when one is due (`lib/ondemand.mjs`), runs the refresh inside the call and answers with its log. A refresh that failed or could not start answers 500 with `ok: false`, `state: failed` and the reason; one whose forecast snapshot was not saved answers `ok: false`. A refresh fetches the sources, saves a forecast snapshot (see Forecast snapshots) and writes `latest.json` and `accuracy_log.json` to the store (`lib/store.mjs`).
- Schedule: `lib/schedule.mjs` defines a refresh every 4 hours from 08:05 Zurich time (just after the 08:00 SLF bulletin) (follows daylight saving). Three things start one, and each only does so when the saved data is older than the current slot (`lib/ondemand.mjs`, with a 10-minute lock), so extra calls are cheap and a slot is never refreshed twice:
  1. **Vercel Schedules** (the main one, from 18 Dec 2026): the `schedules` entry in `vercel.json` calls `/api/refresh` at 00:07, 04:07, 08:07, 12:07, 16:07 and 20:07 Zurich time (`timezone: Europe/Zurich`, so it follows daylight saving). Schedules is in beta; on the free plan a run can come up to 15 minutes late. It replaced the daily Vercel cron (`crons`), which Hobby allowed only once a day; the two must never both be in `vercel.json`, or the route runs twice. `vercel schedules list` shows it once deployed.
  2. Visits: `api/data.js` starts a background refresh when one is due.
  3. `.github/workflows/refresh.yml`, kept as a back-up: it calls `/api/refresh` ten past each slot (12 calls a day: each slot is listed in UTC for winter and for summer; the call in the other season finds the data fresh and does nothing), waits for the answer and fails when the refresh failed or its snapshot was not saved, so GitHub tells the owner. It does not try again by itself: the lock would still be held and the second answer (`busy`) would hide the failure. GitHub's scheduler is not reliable (it started the job only 18 times from 9 to 18 Dec, about 2 a day instead of 12). GitHub pauses scheduled workflows in a public repo after 60 days without repo activity: open the Actions tab and re-enable it if that happens.
- `api/data.js` – read-only JSON for the page, cached 5 minutes. `?part=accuracy` returns the scoreboard and the newest rows of the accuracy log (those the page's table can show, `publicView()` in `lib/accuracy.mjs`), without the stored hourly measurements, cached 1 hour (behind it is the big read from Redis, the whole log of about 1 MB, which changes every 4 hours; about 120 KB is sent), so the accuracy part can be about an hour behind the forecasts after a refresh. The page asks for it only when a visitor opens the accuracy section (`fetchAccuracy()` in `public/index.html`), so the forecasts never wait for it. Each function instance also keeps what it read in memory (the main data 1 minute, the accuracy data and the back-testing summaries 5 minutes; `lib/cached.mjs`), so requests with made-up queries, which skip the CDN cache, do not each read Redis. That is not a rate limit. The `X-Refresh` header says whether this request started a refresh (`started`), one was already running (`busy`) or the data was current (`fresh`).
- `lib/` – `meteoswiss`, `openmeteo`, `metno`, `slf` fetchers; `obs` (MeteoSwiss station measurements); `series` (hourly to daily), `ride` (score), `forecast` (which source belongs to which forecast), `history` (Open-Meteo archive backfill), `accuracy` (log and scoring), `refresh` (orchestrator), `snapshots` (every forecast kept for back-testing), `schedule` and `ondemand` (refresh timing), `store` (Redis or disk), `cached` (what an endpoint has just read, kept in memory for a short time), `http` and `time` (helpers).
- `api/backup.js`, `lib/backup.mjs` – the whole accuracy log and the forecast snapshots (one day per call) for the daily backup, only for a caller with the `BACKUP_TOKEN` secret (404 otherwise; see Backup). `lib/feels.mjs` – feels-like temperature (see Feels like).
- `scripts/local-refresh.mjs`, `scripts/serve-local.mjs` – run the refresh into `./out` and preview the page without Vercel. `scripts/restore-backup.mjs` puts an accuracy log backup into Redis, `scripts/restore-snapshots.mjs` puts snapshot backups back.
- `.github/workflows/` – `refresh.yml` (back-up poke so a refresh follows each slot), `backup.yml` (daily backup of the accuracy log and the forecast snapshots) and `test.yml` (`npm test` on every pull request and every push to `main`; it does not hold back a deploy unless the check is made required for `main` in the repository settings).
- `public/ride-core.mjs` (the ride-day score) and `public/combine-core.mjs` (the combined rating of a day: one vote per forecast, its range, type and better half): pure modules the page loads; both are tested.
- `test/` – `npm test` (Node's built-in test runner; `jsdom`, for the page tests, is the only development dependency and is not part of the live sites). `test/refresh.test.mjs` pins the whole refresh (what it writes, in which order) with faked fetchers.
  - Page tests (`test/page.test.mjs`, helpers in `test/helpers/page-*.mjs`, `dom-snapshot.mjs`, `block-loader.mjs`; the only dev dependency is `jsdom`): the real `public/index.html` is rendered in jsdom with fixed data (`test/fixtures/latest.json` and `accuracy.json`, real public data; `node test/helpers/make-fixtures.mjs write <out-folder>` rebuilds them), a frozen clock and fixed layout, one child process per scenario. Scenarios with a snapshot compare the page's DOM, one element per line, with `test/fixtures/page/<scenario>.txt`; the others assert tooltips, clicks, settings and the load order directly. A change a visitor can see fails a snapshot. If the change is meant, review it, then rewrite the snapshots with `UPDATE_SNAPSHOTS=1 npm test` (or `npm run test:update-page`) and commit them with the change. A missing snapshot fails; it is never written without that variable. The harness runs today's inline script and, for a later split into modules, `<script type="module" src>` as well.
- `backtest/` – the back-testing app, the second Vercel project (`klosters-backtest`, root folder `backtest`; see Back-testing app). `Backtesting_Plan.md` is the design for the five ski areas: stage 1 (collecting) is live, stage 2 (scoring and showing) is live since 19 Dec 2026.
- `suggestions.md` – proposed changes and where they stand: keeping every forecast (saving built 18 Dec), the back-testing app (built, deployed and connected to the database; the side-by-side check is running) and backing up the history.

## Run locally
```bash
npm install
npm run refresh:local   # in a sandbox with an HTTPS proxy: NODE_USE_ENV_PROXY=1 npm run refresh:local
npm run serve:local     # http://localhost:3000
npm run backtest:local  # the back-testing run on ./out (add -- --force to repeat it within the hour)
npm run backtest:collect # save today's forecasts for the eight sites and the station readings in ./out
npm run backtest:score-past # score ./out/backfill into backtest/public/rebuilt.json (seconds)
npm run backtest:backfill # rebuild past forecasts and readings in ./out/backfill (an hour or so; stop and start as you like)
npm run backtest:serve  # http://localhost:3001
```

## Contributing
Others may contribute. Changes from outside come as pull requests on `claireb82-code/KlostersSnow`, and the owner decides what is merged. Merging to `main` deploys the live site, even for documents only. Before starting work, fetch the repo and look at new commits and open pull requests (see `CLAUDE.md`).

## Licence
The code in this repo is under the MIT licence (see `LICENSE`). The weather and avalanche data it shows is not covered by it: each source keeps its own terms and credit (see Sources below and the footer of the page).

## Deploy
Hosted on Vercel (project `klosters-dashboard`), deployed from this repo's `main`. There is no build step: Vercel serves `public/` and the functions in `api/`.
- Storage is Upstash Redis (free plan), connected by the `KV_REST_API_URL` and `KV_REST_API_TOKEN` environment variables on the Vercel project; without them the app fails loudly instead of starting an empty log. Each file is one string key (`klosters:latest.json`, `klosters:accuracy_log.json`; the lock is `klosters:refresh_lock.json`, taken with `SET NX EX 600`). The forecast snapshots are one hash per day (`klosters:snapshots:YYYY-MM-DD`) and a set of the days (`klosters:snapshot_days`). Nothing is committed. Vercel Blob was used before: Hobby gives only 2,000 advanced operations a month and the store was suspended on 12 Dec 2026; the data was moved to Redis on 14 Dec and the Blob store deleted on 16 Dec.
- The 4-hourly refresh is a Vercel Schedule in `vercel.json` (see Schedule in Layout); the old Vercel cron, which Hobby allowed only once a day, was removed in the same change. `api/refresh.js` and `api/data.js` have `maxDuration` 300 s, the most Hobby allows (60 s until 19 Dec 2026); a refresh takes about a minute on Vercel, and one slow source must not cut it off: each try of a request has 30 s (a MeteoSwiss forecast file 150 s, a Redis command 30 s; `lib/http.mjs`, `lib/store.mjs`), and a source that is not done after 200 s counts as failed, so the rest is still saved (`lib/refresh.mjs`). When only some of Open-Meteo's three heights fail, the others are used and saved in the snapshot; the missing ones keep their old data, marked stale, and the page's banner names Open-Meteo. The refresh lock (10 minutes, `lib/ondemand.mjs`) must stay longer than that, so two refreshes never overlap. The project is on the Hobby plan again since 16 Dec 2026 (it was on Pro for a month after the Blob store was suspended); Hobby is for personal, non-commercial use and pauses a team that goes over its free usage.
- Vercel is linked to this repo, so every push to `main` deploys to production automatically (a docs-only push deploys too). A deploy can also be started by hand with the Vercel `create_deployment` tool from a full commit sha. The project's Ignored Build Step only lets `main` of `KlostersSnow` build, so other branches and repos are skipped on purpose. If a deploy is cancelled with "ignored build step", check that rule in the project settings.
- Preview deployments are disabled on the project.

## Sources (all public, no key)
| Source | What | Notes |
|---|---|---|
| MeteoSwiss open data (`ogd-local-forecasting`) | Klosters village (7250), Weissfluhjoch station, Weissfluh and Madrisahorn summit points | Hourly CSV per parameter, UTC, Latin-1, ~33 MB each, streamed. No snow parameter: snow is estimated. `point_id` is not unique, key on id + type. Credit "Source: MeteoSwiss". |
| Open-Meteo | ECMWF IFS and DWD ICON at 1743, 2286 and 2844 m | Free for non-commercial use, CC BY 4.0. Shared-IP rate limit (429) happens; failed sources keep their last data, marked stale. The one-off history backfill also uses `previous-runs-api.open-meteo.com` (same terms). |
| Met.no Locationforecast | 2286 m | Needs a User-Agent. No snow field: snow is estimated. |
| SLF | Bulletin JSON; snow depth (HS, cm) at KLO2 Madrisa and KLO3 Gatschiefer from the live feed (`measurement-api.slf.ch/public/api/imis/station/<code>/measurements`, last 24 hours, CC BY 4.0) and the IMIS station CSVs (HS = column 10) | Since 18 Dec 2026 `fetchStations()` (`lib/slf.mjs`) reads both and merges them, the live feed winning, because SLF stopped updating the station CSVs on 14 Dec 2026 for every station. The CSVs (50 MB each; only the last 80 KB is fetched with an HTTP Range request) stay as a fallback and for older end-of-day depths. Only one failing does not stop the refresh. The cards say when the depth was measured and mark a reading over a day old as old. |
| MeteoSwiss open data (`ogd-smn`) | Measurements at Weissfluhjoch (WFJ) and Davos (DAV): temperature, precipitation, sunshine, wind, gusts, snow depth (Davos) | Used only as the truth for the accuracy log, not shown as a forecast. Hourly CSV (`_h_now` plus the tail of `_h_recent` by Range request, about 48 days), UTC. |
| Holfuy (back-testing app only) | Latest wind and temperature at stations 376, 1668 and 1572 | Free for non-commercial use, at most one call a minute. Must be named, with a visible link to each station page, wherever its data is shown. Do not republish the raw readings without their agreement. |
| SLF live feed (`measurement-api.slf.ch`, back-testing app only) | 9 automatic stations and 4 manual snow sites | CC BY 4.0. Holds 24 hours; wind in m/s, times UTC. |

### On the mountain now (links only)
The dashboard's "On the mountain now" panel (`#mountain-section` in `public/index.html`, under "When to ride") is plain links that open in a new tab: lift and piste status and the Madrisa and Parsenn/Gotschna webcams on the lift company's site (Davos Klosters Mountains, `davosklostersmountains.ch`, `webcams?mountain=1233` is Madrisa and `1234` Parsenn Davos), and the Klosters village webcam (Sportzentrum, cam 4005) on Feratel's site. Nothing is fetched or copied: Feratel's terms ask for consent before their images are used, and the owner decided on 18 Dec 2026 that links are enough for the webcams. Showing lift counts from Davos Klosters Mountains on the page is planned (`BACKLOG.md`, item 6). If a link stops working, check the mountain ids on their webcam page.

The back-testing app also asks MeteoSwiss, Open-Meteo and Met.no for its own places (see Collecting for the ski areas).

Snow estimate (sources without a snow field): cm of snow per mm of water by temperature at the source's height:
1.5 at or below -8 °C, 1.2 to -4, 1.0 to -1, 0.6 to +1, 0 above.

## Ride-day score
Ported from the earlier dashboard, scored per source, formula version 6 (`RIDE_VERSION` in `lib/ride.mjs`). Start at 50; +2 per cm of snow in the
last 24 h (cap 15 cm); +1 per cm in the 24 h before (cap 10 cm); sun +/- up to 18; bluebird powder up to +14 (eases in with sun and fresh
snow, out with snow while riding); snow while riding +6 for light snow, falling to -12 at 10 cm and -30 at 20 cm; -2 per degree of daytime
high above 3 °C.

Wind (version 3, 8 Dec 2026): average wind takes 0 off up to 20 km/h, 18 at 25, 38 at 40 and 60 at 55; gusts the same from 32 (18 at 40, 38 at 55,
60 at 75), whichever penalty is larger. Sun forgives moderate wind: with `s` rising from 0 at 40% sun to 1 at 80%, the penalty is multiplied by
`1 - 0.5 s (1 - ramp(wind, 30, 40))` (gusts: ramp 45 to 58), so a clear day pays half and the forgiveness is gone by 40 km/h. A cap holds the score:
wind 100 up to `20 + 10 s` km/h easing to 59 at `25 + 13 s` and to 30 at 50 (gusts `32 + 12 s`, `40 + 14 s`, 75); 10 cm or more of snow falling while riding
also caps at 59. So a grey day is never good from 25 km/h wind or 40 km/h gusts, a clear day from about 38 and 54, and a gale is poor in any weather.
"Windy day" is the same threshold. Everything is piecewise linear, so there are no cliffs. Clamped to 0-100.
Version 4 (8 Dec): the day is judged on the riding hours only, 08:00-16:00 Zurich time, by `rateWindow()` in `lib/ride.mjs`: sun, wind (average), gusts (maximum),
the high and the snow falling are those hours (a mild night or a warm evening no longer counts), and "last 24 h" and "the 24 h before" are the snow that fell up to 08:00
(it used to be noon, which counted a snowy morning twice). Snow falling in the 8 hours is scaled up to a 9-hour riding day, as the formula was set for that. The
plain daily columns (high, sun, wind) on the page still use the whole day or 09:00-15:00; only the rating uses the riding window.

Version 6 (9 Dec): a cloudy day is capped at 65 however much snow there is (65 up to 40% sun, easing up to 100 at 60% sun), so a grey powder day no longer
out-scores a clear one. Inputs unchanged, saved rows are re-rated.

Version 5 (9 Dec): a bluebird day needs 80% sun (it was 60%): the Bluebird and Bluebird powder types start at 80%, and the bluebird powder bonus (up to +14)
eases in between 60% and 80% sun (it was 40% to 60%). Saved rows are re-rated; the inputs are unchanged.

The combined day's type (Bluebird powder, Grey day and so on) is not a vote of the forecasts' own types any more (14 Dec): the page averages the conditions the four forecasts were rated on (one vote each, as for the score) and types that average with the same rules as above (`rate()` from the shared `public/ride-core.mjs`, which the page loads), so the label agrees with the score. A forecast that is the odd one out (say, MeteoSwiss alone calling a day windy) no longer sets the label; its own score and type are in the day table. The day table ("Day by day, every source") is folded away until a visitor presses "Show each source's numbers" (18 Dec 2026), so the page opens shorter; nothing in it changed.

Version 2 (7 Dec) made everything smooth and capped windy and storm days below 60 whatever the sun; version 1 had hard steps (sun above 60%,
wind at 25 km/h, 10 cm falling) and a flat 15-point wind penalty. Saved accuracy rows carry
`ride_v` and their raw `ride_in` inputs, so a formula change re-rates them; rows saved before the inputs were kept have their old
rating set aside (`ride_legacy`) and only their other numbers (temperature, rain, snow, sun, wind) are scored. The same goes for inputs taken from other hours
(`ride_in.w` is the version of the window; version 4 set the 22 version-3 forecasts aside), and the Open-Meteo history is dropped and rebuilt when its window changes
(`backfill.ride_inputs`).

Morning and afternoon: `ratePart()` in `lib/ride.mjs` works the same score out for 08:00-12:00 and 12:00-16:00 (each source's `ride.parts.am` and
`pm`), from the sun, wind, gusts, high and snow falling in those hours; snow falling in a 4-hour part is scaled up to a 9-hour riding day, and snow
already down (the 24 h and 24 h before) is taken up to the start of the part. The page only mentions it when a part is clearly better: the average of the forecasts
8 or more points higher and two thirds of the forecasts leaning the same way (it says nothing when they look alike). The two parts together are the 08:00-16:00 hours the whole day is judged on. The accuracy log does not
score the parts yet.

Today after 13:00: from 13:00 Zurich time the page no longer offers the same day as a day to ride (the "Ride today" card says it is too late, and the
takeaway and picks start with tomorrow). The charts and tables still show today's numbers. The check runs in the visitor's browser (`todayClosed()` in `public/index.html`).

Combined rating: the page lists 11 source rows, but only four independent forecasts stand behind them (MeteoSwiss at four points, Met.no,
and ECMWF IFS and DWD ICON, each at three heights with the same sun). Each forecast gets one vote: its sources' scores are averaged first,
then the four are averaged (`lib/forecast.mjs` on the server, `public/combine-core.mjs` on the page; a test keeps their mappings the same). The accuracy log's combined line does the same on the
forecasts and on what was measured. Until 8 Dec 2026 this was the median of all 11 rows, which Open-Meteo's six rows (two models) could carry.

## Your idea of a good day (settings)
Visitors can change what a good day means to them with the "Your idea of a good day" button under "When to ride". There are five settings, shown as two buttons each (Cold as one); nothing pressed is the site's own view, which is exactly the score described above. Pressing a button selects it, pressing the other swaps, pressing a pressed one clears it, and "Clear my choices" clears all five. Every day is re-scored in the browser with `rate(inputs, settings)` from `public/ride-core.mjs` using the saved `ride.in` inputs of each source (and `ride.feels_c` for Cold), so the chart, the Today card, the picks, the summary line, the tooltips and the day table all follow; an orange note and a line under the chart say when someone's own settings are on.

The panel shows a short description under each setting that names its buttons and says what they do (button names in bold). The wording is the `PREF_UI` list in `public/index.html`.

| Setting | Buttons | What it does to the score |
|---|---|---|
| Powder | Love it / Don't care | Snow points ×1.5 / snow adds nothing |
| Sunshine | Love it / Doesn't impact my day | Sun effect and the "sun after snow" bonus ×1.6 and the grey-day limit 55 (was 65) / sun adds nothing and no grey-day limit |
| Wind | Hate it / Don't care | Wind and gusts count 25% higher / one third lower (windy-day and storm limits stay) |
| Cold | Feel the cold | −1.5 points per degree of feels-like below −12 °C (the site's view has no cold penalty) |
| Snow falling | Love it / Prefer dry | Light snow +10 and heavy snow costs half / no bonus and heavy snow costs 1.5× |

The choice is saved in that browser (`localStorage` key `kd-prefs`) and can be copied as a link (`?prefs=powder:love,wind:hate`): opening it on another device applies and saves the settings there. Unknown settings or choices in a link are ignored. The accuracy log, the morning/afternoon comparison and everything the server writes always use the site's view; only what the visitor sees changes. `test/ridesettings.test.mjs` proves the site's view equals a frozen copy of the version 6 formula on more than 50,000 combinations and locks in the options above. The mild-weather penalty and the 80% bluebird threshold are not adjustable. Why no accounts: see `BACKLOG.md`.

## Backup
The accuracy log (`accuracy_log.json` in the store) and the forecast snapshots cannot be rebuilt: the live record of MeteoSwiss and Met.no forecasts is only kept here. A daily GitHub Action (`.github/workflows/backup.yml`, 03:25 UTC) downloads the whole log from `/api/backup` (`lib/backup.mjs`; gzip-compressed when the caller accepts it, because the log grows about 5.6 MB a year and Vercel allows 4.5 MB an answer), checks it has rows, and keeps a gzipped copy as a workflow artifact for 90 days (Actions, open a run, Artifacts: `accuracy-log-<date>`). It then lists the snapshot days (`/api/backup?snapshots=days`), downloads every day, one call each (`?snapshots=YYYY-MM-DD`, so no answer comes near Vercel's 4.5 MB limit), checks that every record decodes, and keeps them as `forecast-snapshots-<date>` (a `.tar.gz` of one JSON file per day). Every artifact is a full copy, so the newest one is enough to restore. The run fails, so GitHub says so, if it cannot make the backup, or (after saving it) if yesterday has no saved forecasts. The artifacts are deleted after 90 days, so they are not a permanent archive (see `suggestions.md`, section 3).

Setup (once): choose a long random string, then (1) add it as the `BACKUP_TOKEN` environment variable on the Vercel project (Production) and redeploy, and (2) add the same string as the `BACKUP_TOKEN` repository secret on GitHub (Settings, Secrets and variables, Actions). Without the variable `/api/backup` answers 404 like any unknown address, and so it does for a wrong token. Restore: download the artifact and run `KV_REST_API_URL=... KV_REST_API_TOKEN=... node scripts/restore-backup.mjs <file.json.gz>` (`vercel env pull` gives the two values; it refuses to overwrite an existing log without `--force`). Snapshots: unpack the `forecast-snapshots-<date>` artifact and run `node scripts/restore-snapshots.mjs <folder>` with the same two variables; it checks every record, adds only what is missing and never overwrites, so it is safe to run twice.

**The back-testing app's data** has its own jobs in the same workflow, so one failing does not stop the others:
- `backtest`: every saved forecast, the SLF readings, `obs.json` and `hs_daily.json`, from `https://klosters-backtest.vercel.app/api/backup` (`?data=days`, `?data=YYYY-MM-DD`, `?data=obs`, `?data=hs_daily`; `backtest/lib/backup.mjs`), kept as `backtest-data-<date>` for 90 days, a full copy every time. Holfuy readings are left out, because artifacts of this public repo are public; the copy only says how many there are. After saving, the job fails if yesterday has no forecasts, no SLF readings or no Holfuy readings, so a silent stop is noticed.
- `google`: runs when the repository variable `GCS_BACKUP` is `on`, with the repository secrets `GCS_BUCKET`, `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT` (no key is stored; only this repo's `main` can sign in, and it can only add files). The private bucket in Finland was created on 18 Dec 2026; it deletes `daily/` files after 90 days and `monthly/` files after 13 months, and keeps `yearly/`. To make a full copy at once, start the workflow by hand with "full" ticked. It is the only copy with the Holfuy readings: the last 7 days daily, everything on the 1st of the month, and the January copy kept yearly. It only adds files.
- Setup: the same `BACKUP_TOKEN` value must also be set on the `klosters-backtest` Vercel project (Production), followed by a redeploy. Until then the `backtest` job fails and says so.
- Restore: `node scripts/restore-backtest.mjs <folder>` with the same two variables; it checks each day in full first, adds only what is missing and never overwrites.

## Forecast snapshots
Since 18 Dec 2026 every refresh keeps what every source forecast, for every hour and day ahead, for back-testing later (`lib/snapshots.mjs`, called from `lib/refresh.mjs`; the plan is in `suggestions.md`, section 1). Before this, only the 1- and 3-day forecasts in the accuracy log were kept and everything else was overwritten at the next refresh.
- One record per refresh, keyed by its fetch time, so nothing is overwritten: each source's hourly series, its daily rows as the page has them (summaries, ride score and inputs, with the part-day marks `hours`, `partial` and `ride.partial`), its metadata and the ride formula version and window. `model_run` is the model's own run time for MeteoSwiss and Met.no; Open-Meteo gives none (its `run` is our fetch time), so `model_run` is null there and repeated runs can only be found by comparing values. Met.no's later days come in 6-hour steps, kept as they are.
- Stale sources (old data reused after a failed fetch) are left out, and the failed groups listed in `missing`.
- A snapshot that fails to save is logged and recorded in `latest.json` (`snapshot.saved: false` and the error), but never stops the refresh or shows on the page.
- Size: about 27 KB per refresh for all 11 sources (Brotli-compressed JSON in base64; gzip made it twice that), so about 60 MB a year at 6 refreshes a day, within the 256 MB Upstash free plan for several years. Two Redis commands per refresh.
- Nothing is scored or shown yet. The first forecast saved each day is meant to count in headline scores, the same rule as the accuracy log (decided 18 Dec).

## Back-testing app
The second app in this repo (`backtest/`, decided 18 Dec 2026, see `suggestions.md`, section 2): it scores every forecast the dashboard saves (Forecast snapshots) against the station measurements, for every day ahead, and shows the results on its own page. Both apps share the code in `lib/` and `public/ride-core.mjs`, so the fetchers and the ride score exist once. It is meant to take over the dashboard's accuracy log, which will be removed from the dashboard only after both have run side by side and agree.
- **Deploy:** Vercel project `klosters-backtest` (created 18 Dec 2026), https://klosters-backtest.vercel.app. Root folder `backtest`, the same repo, deployed from `main` like the dashboard (the same Ignored Build Step; preview deployments off; no deployment protection, like the dashboard; functions in Frankfurt, `fra1`; "include files outside the root directory" on, which lets it use `lib/`, checked on its first deploy). It needs the same Upstash database as the dashboard: the `KV_REST_API_URL` and `KV_REST_API_TOKEN` environment variables (Production) with the same values. Without them, `/api/data` answers 503 "storage unavailable" and the daily run fails. They are set: on 18 Dec 2026 the live app was reading the database. A push to `main` deploys both projects.
- **Data:** it reads the dashboard's snapshots and `accuracy_log.json` from the shared database and never writes them. Everything of its own starts with `backtest:` (with the database's `klosters:` prefix): `backtest:obs.json` (hourly station measurements, kept for good, where the dashboard keeps 60 days), `backtest:hs_daily.json` (SLF snow depths), `backtest:legacy.json` (the imported accuracy log rows), `backtest:scores:YYYY-MM` (one hash per month, one field per scored day), `backtest:months`, `backtest:summary.json` (what the page reads) and `backtest:lock`.
- **One run** (`backtest/lib/backtest.mjs`, daily at 03:37 Zurich time by Vercel Schedules in `backtest/vercel.json`, or `GET /api/refresh`; a call within an hour of the last run does nothing): it reads its own data and the dashboard's log (a failed read stops it before anything is written), fetches the measurements (`lib/obs.mjs`) and SLF snow depths, imports the dashboard's log rows issued before the first snapshot (flags kept: `backfill`, `snow_only`, `ride_legacy`; again at every run until that log is gone, then what was imported stays), and scores every day that is over and measured at both stations (up to 10 a run; a day still not measured after 45 days is scored with what there is). For each day it was forecast on, 1 to 14 days before, the first snapshot of that day counts. Part days are left out, a ride rating worked out on part of the riding window is dropped, and ratings from an older formula are re-rated from their inputs; a formula change re-scores every day.
- **Page** (`backtest/public/index.html`, `GET /api/data`): the combined ride rating by days ahead, each source's ride rating by days ahead, the weather numbers behind it, a side-by-side check against the dashboard's own scoreboard for 1 and 3 days over the same days, and the Open-Meteo history.
- **Size:** two Redis commands a day per month of results plus about 30 a scored day, once a day; about 45 KB of results per scored day.
- Tests: `test/backtest.test.mjs`.

### Collecting for the ski areas
Stage 1 of `Backtesting_Plan.md` (the design, with the eight sites): forecasts made for the exact place of each station, and readings from the ski areas, saved so they can be scored later. It is scored and shown by stage 2 (next section); the dashboard does not use it. The sites, points and station lists are data in `backtest/lib/sites.mjs`.
- **Forecasts** (`backtest/lib/collect.mjs`, `GET /api/collect`, 00:37 and 12:37 Zurich time): the first forecast of each Zurich day, in 13 parts: `meteoswiss` (6 points), `openmeteo:<model>` (MeteoSwiss ICON-CH1 and ICON-CH2, DWD ICON, ECMWF IFS 9 km; each for all 8 sites) and `metno:<site>` (8 sites). Each part is saved by itself and never overwritten, so a source that fails loses only its own part, and the 12:37 run fetches only what is missing. Hourly values only; daily rows and ride scores can be worked out again with `dailyRows` and `addRide`.
- **SLF readings** (`backtest/lib/stations.mjs`, in the same run): 9 automatic stations every 30 minutes and 4 manual snow sites. The live feed holds only 24 hours, so two runs a day overlap. New readings are added to the saved ones by time; an empty value never replaces a saved one. Wind is converted from m/s to km/h. KLO1 and DAV1 give no snow depth.
- **Holfuy readings, with Holfuy's approval (18 Dec 2026)** (`HOLFUY_ON` in `backtest/lib/sites.mjs`; when it is false, `/api/holfuy` answers `state: "off"` and asks them nothing) (`GET /api/holfuy`, every 15 minutes from 07:00 to 16:45): wind, gusts, direction and temperature at Gotschnagrat, Madrisa Schaffürggli and Brämabüel. The feed gives only the latest reading, so one that is missed is gone; schedules can run up to 15 minutes late, so expect gaps.
- **Keys:** `backtest:fc:YYYY-MM-DD`, `backtest:fc_days`, `backtest:slf:YYYY-MM-DD`, `backtest:holfuy:YYYY-MM-DD`, and the locks `backtest:collect_lock` (10 minutes) and `backtest:holfuy_lock` (2 minutes; Holfuy allows one call a minute). Anyone can call the two addresses: the locks limit what that does, and the answers give counts, not readings.
- **Size:** the forecasts of one day take 66 KB (measured on 18 Dec 2026); with a full day of readings about 90 KB (estimate), so 30 to 35 MB a year on top of the snapshots.
- **Backup:** daily, without the Holfuy readings (see Backup). Holfuy has no backup until the private Google bucket exists.
- **Already used by the daily run:** the collected end-of-day snow depths of KLO2 and KLO3 (last 7 days) fill gaps in `backtest:hs_daily.json`, never replacing a saved value, and empty snow checks of days scored in the last 45 days are filled in once the depths are there. Nothing else in a scored day changes.
- **Storage estimate:** the run works out how full the shared Redis database is (size of a recent day of each kind times the number of days, plus its own records; limit taken as 250 MB). The page shows it on a card and warns from 60%.
- Local run: `npm run backtest:collect` (into `./out`). Tests: `test/collect.test.mjs`, `test/stations.test.mjs`, `test/fetchers.test.mjs`, `test/backtest-snow.test.mjs`, `test/backtest-backup.test.mjs`.
- Past data: `npm run backtest:backfill` (`backtest/lib/backfill.mjs`, tests `test/backfill.test.mjs`) rebuilds forecasts and readings from 1 November 2025 into local files only, four days at a time (`--parallel 1-8`) within one shared count of the free service's limits, so never run two copies at once; see "Back-filling the past" in `Backtesting_Plan.md`.

### Scoring the ski areas
Stage 2 of `Backtesting_Plan.md`, which has the rules and the reasons. It answers: at each ski area, which forecast should I trust, and how many days ahead?
- **Readings** (`backtest/lib/site-obs.mjs`): Holfuy, SLF and MeteoSwiss in one hourly layout per site. Doubtful readings (frozen, impossible, jumping, heated by the sun) are left out and counted, never corrected. No reading is never 0.
- **Scores** (`backtest/lib/score-sites.mjs`, pure): per day, site, forecast and days ahead (0 to 14) the sums of the misses in four blocks of the day, plus daily snow, rain, sunshine, highest gust and ride rating, next to a simple guess ("same as the day before"). A block counts for a forecast only if it covers every measured hour, and its highest gust of the day only if it has a gust for every measured riding hour (scoring version 2, 19 Dec 2026). `summarizeSites` ranks only forecasts made for the station's place, over the days they share, and names a winner only with at least 20 days and a clear lead. Wind, gusts and the ride rating get no recommendation at Pischa and Rinerhorn (sheltered stations). A change of the rules needs a new `SCORE_V`.
- **Live** (`backtest/lib/score-sites-run.mjs`, `GET /api/score-sites`, daily at 04:37 Zurich time): scores days up to two days ago, at most 5 a run, waiting up to 14 days for MeteoSwiss. Keys: `backtest:site_scores:YYYY-MM`, `backtest:site_months`, `backtest:sites_summary.json`, `backtest:site_scores_lock`. It only reads the saved forecasts and readings. About 11 KB a day. The page reads `GET /api/sites`.
- **Past** (`npm run backtest:score-past`, `backtest/lib/score-past.mjs`): the same scoring on `out/backfill/`, up to 17 Dec 2026, into `backtest/public/rebuilt.json`. Never mixed with the live scores, and without any Holfuy data.
- **Page:** the first section of `backtest/public/index.html`. Area, day ahead and source of the results are kept in the address (`#area=pischa&day=1&from=season`).
- Tests: `test/site-obs.test.mjs`, `test/score-sites.test.mjs`, `test/score-sites-run.test.mjs`, `test/score-past.test.mjs`.

## Feels like
Each source's riding window (08:00-16:00) also gets a feels-like temperature: the standard wind chill (`lib/feels.mjs`, Environment Canada / NWS) from its own hourly air temperature and 10 m wind, as the average and the coldest hour (`ride.feels_c`, `ride.feels_min_c`). It is "standing in the wind" (skiing is faster, so colder; sun, which warms, is ignored), equals the air temperature above 10 °C or in wind under 4.8 km/h, and is not part of the ride score. Shown on the Today card, the day tooltip and the day table.

## Accuracy log
On the dashboard the whole accuracy part (scoreboard, the rebuilt Open-Meteo history, what was measured and the log) is folded under "How accurate are the forecasts?" until a visitor presses "Show the accuracy check" (18 Dec 2026), with a link to the back-testing site; nothing in it changed and it is still loaded with the page. It stays on the dashboard until the side-by-side check with the back-testing app agrees and the owner decides to remove it.

Every refresh, each source's forecast for 1 and 3 days ahead is saved in full (high, low, precipitation, snow, sun, wind, gusts and the
ride rating; first one issued wins). Once the day is over it is compared with what the MeteoSwiss automatic stations measured
(`lib/obs.mjs`, hourly, open data): Weissfluhjoch 2691 m for sources at 2140 m and above, Davos 1594 m for the rest. There is no
station in Klosters. Measurements are shifted to the source's height at 0.65 °C per 100 m. The ride rating is worked out on the
measurements with the same `rate()` and compared per source and for the combined rating (miss in points, and whether the verdict
good/mixed/poor matched). Snowfall is a secondary check against the rise in snow depth (SLF KLO2/KLO3 for mountain sources, Davos
for the rest). Since 18 Dec 2026 the end-of-day depths also come from SLF's live feed (24 hours, so each refresh catches the previous evening), because the station files stopped on 14 Dec; days from 14 to 16 Dec have none. The SLF station files can lag: on 6 Dec their last reading was from 30 Nov, and on 7 Dec the newest reading was 12 hours older than the refresh (updating again, but behind). That is why they are only used for the snow check and the MeteoSwiss stations are the main truth.
`npm test` runs the checks in `test/`; GitHub runs them too (`.github/workflows/test.yml`).

### Rebuilt history (one-off backfill)
The first refresh after this was added (and any later one, until it succeeds once) also reads Open-Meteo's previous-runs archive
(`previous-runs-api.open-meteo.com`, `lib/history.mjs`): what ECMWF IFS and DWD ICON said 1 and 3 days before each of the last ~50 days,
at the three heights. Forecasts for days the stations already cover are added to the log as rows flagged `backfill: true` (ids end in `-bf`)
and scored at once. They are NOT part of the live scoreboard, the combined rating or the best single source, and the public view of the log
leaves them out; `summary.history` (Open-Meteo only, with live rows winning where both exist) feeds a separate section on the page. Only
Open-Meteo has such an archive, so MeteoSwiss and Met.no cannot be rebuilt and this cannot rank sources against each other. Limits: the IFS
archive has no snowfall or gusts, so IFS snow is estimated from precipitation and temperature (`snow_estimated`) and its gust column is empty.
The marker `backfill.openmeteo` in the log records that it ran.

Time stamps: MeteoSwiss (forecast and stations) and Open-Meteo sums (precipitation, snow, sunshine, gusts) mark the END of the hour; the
dashboard labels hours by their start, so these are shifted by one hour (found on 6 Dec by comparing with station data).
