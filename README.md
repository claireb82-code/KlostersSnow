# Klosters weather and ride-day dashboard

A public page that shows forecasts for Klosters from several public sources side by side (no single master forecast; the ride-day result is the median of all sources),
a ride-day score per source, the SLF avalanche bulletin (region CH-5111, Northern Prättigau) and an accuracy log
scored against measured snow depth at the SLF stations Madrisa (KLO2) and Gatschiefer (KLO3). No logins anywhere.

## Layout
- `public/index.html` – the page (vanilla JS, no build step). Reads `/api/data` and `/api/data?part=accuracy`.
- `api/refresh.js` – daily safety-net cron (`vercel.json`, 05:30 UTC) and manual trigger. Fetches sources, writes `latest.json` and `accuracy_log.json` to Vercel Blob.
- Schedule in code: `lib/schedule.mjs` defines a refresh every 4 hours from 08:35 Zurich time (follows daylight saving). `api/data.js` starts a background refresh (`lib/ondemand.mjs`, with a 10-minute lock) when the saved data is older than the current slot, so it is driven by visitors; the daily cron covers days nobody visits.
- `api/data.js` – read-only JSON for the page, cached 5 minutes.
- `lib/` – `meteoswiss`, `openmeteo`, `metno`, `slf` fetchers; `series` (hourly to daily), `ride` (score), `accuracy` (log), `refresh` (orchestrator), `store` (Blob or disk).
- `scripts/local-refresh.mjs`, `scripts/serve-local.mjs` – run the refresh into `./out` and preview the page without Vercel.

## Run locally
```bash
npm install
npm run refresh:local   # in a sandbox with an HTTPS proxy: NODE_USE_ENV_PROXY=1 npm run refresh:local
npm run serve:local     # http://localhost:3000
```

## Sources (all public, no key)
| Source | What | Notes |
|---|---|---|
| MeteoSwiss open data (`ogd-local-forecasting`) | Klosters village (7250), Weissfluhjoch station, Weissfluh and Madrisahorn summit points | Hourly CSV per parameter, UTC, Latin-1, ~33 MB each, streamed. No snow parameter: snow is estimated. `point_id` is not unique, key on id + type. Credit "Source: MeteoSwiss". |
| Open-Meteo | ECMWF IFS and DWD ICON at 1743, 2286 and 2844 m | Free for non-commercial use, CC BY 4.0. Shared-IP rate limit (429) happens; failed sources keep their last data, marked stale. |
| Met.no Locationforecast | 2286 m | Needs a User-Agent. No snow field: snow is estimated. |
| SLF | Bulletin JSON and IMIS station CSVs (HS = column 10, snow depth cm) | Station files are 50 MB; only the last 80 KB is fetched with an HTTP Range request. |

Snow estimate (sources without a snow field): cm of snow per mm of water by temperature at the source's height:
1.5 at or below -8 °C, 1.2 to -4, 1.0 to -1, 0.6 to +1, 0 above.

## Ride-day score
Ported from the earlier dashboard, scored per source. Start at 50; +2 per cm of snow in the last 24 h (cap 15 cm);
+1 per cm in the 24 h before (cap 10 cm); sun +/- up to 18; bluebird powder +14; snow while riding +6 (or -12 at 10 cm or more);
-2 per degree of daytime high above 3 °C; windy day -15 (wind 25 km/h or more, gusts 40 km/h or more). Clamped to 0-100.
"Last 24 h" runs from noon the day before to noon; "while riding" is 08:00-17:00; sun, wind and gusts use 09:00-15:00 Zurich time.

## Accuracy log
Every refresh, each source's forecast for 1 and 3 days ahead is saved in full (high, low, precipitation, snow, sun, wind, gusts and the
ride rating; first one issued wins). Once the day is over it is compared with what the MeteoSwiss automatic stations measured
(`lib/obs.mjs`, hourly, open data): Weissfluhjoch 2691 m for sources at 2140 m and above, Davos 1594 m for the rest. There is no
station in Klosters. Measurements are shifted to the source's height at 0.65 °C per 100 m. The ride rating is worked out on the
measurements with the same `rate()` and compared per source and for the combined median (miss in points, and whether the verdict
good/mixed/poor matched). Snowfall is a secondary check against the rise in snow depth (SLF KLO2/KLO3 for mountain sources, Davos
for the rest). The SLF station files were found stale (last reading 30 Nov when checked on 6 Dec), which is why they are no longer the main truth.
`npm test` runs the checks in `test/`.

Time stamps: MeteoSwiss (forecast and stations) and Open-Meteo sums (precipitation, snow, sunshine, gusts) mark the END of the hour; the
dashboard labels hours by their start, so these are shifted by one hour (found on 6 Dec by comparing with station data).
