# Backlog

Future enhancements for the Klosters dashboard, with rough size estimates. Estimates are working days for one person (or one Claude session plus review), made on 11 Dec 2026 from the current code. They are rough, and the size of S/M/L/XL is a guide to how much is unknown, not a promise.

Sizes: **S** = under 1 day, **M** = 1 to 3 days, **L** = 3 to 7 days, **XL** = more than a week or a lot of unknowns.

Rules that still apply to everything here (see `CLAUDE.md`): public data sources only, no source that needs a login, sources shown side by side with no single master, and ask before deploying, adding env vars, adding domains or anything public. A push to `main` deploys to production.

## Summary

| # | Item | Size | Depends on | Status |
|---|------|------|------------|--------|
| 1 | Logins for visitors | L (about 4 to 8 days) | decisions below | not started |
| 2 | Personal "When to ride" preferences | M, or L with logins | 1 for saving them across devices | not started |
| 3a | Feels-like temperature | S to M (about 1 to 2 days) | none | not started |
| 3b | Log layers of clothing | L (about 4 to 6 days) | 1, 3a | not started |
| 4 | Review the accuracy scale and rank forecasts | M for the analysis, then weeks of waiting for data | none | not started |

Suggested order: **3a, then 4 (set-up) and 2 without logins, then 1, then 3b**. Reasons are under each item.

## 1. Logins for visitors

**Goal:** people can sign in. Signed-out visitors see the dashboard exactly as it is now.

**Where it stands:** there is no user concept today. `index.html` is one static page and the only storage is Vercel Blob, used for the forecast and accuracy files (`lib/store.mjs`). Blob holds whole files, so it is the wrong tool for per-user records.

**Work involved**
- Pick a sign-in method (see questions) and add the API routes for sign-in, session and sign-out.
- Add a real database for user records (a Vercel Marketplace store such as Postgres or Redis), with a small data layer.
- Env vars, secrets and probably an email service or an OAuth app. The project rules say to ask before adding env vars.
- Sign-in and sign-out UI in the page, plus a safe fallback so the public page never depends on being signed in.
- Privacy: an account stores personal data (at least an email). That needs a short privacy note, a way to delete an account and a decision on where data is held.
- Tests for session handling, and a check that signed-out pages stay cacheable (`/api/data` is cached for 2 minutes at the CDN, so personal data must never go through it).

**Size: L (4 to 8 days).** The code is not hard, the decisions are. Most of the risk is in accounts and personal data, not in the forecast code.

**Open questions for you**
- Who is it for: friends and family, or anyone? That decides how much sign-up protection, privacy text and support it needs.
- Sign-in method: email magic link (needs an email sender), Google sign-in (no passwords to store), or a managed service. I'd lean towards Google plus magic link through a managed provider, because it avoids storing passwords.
- `CLAUDE.md` and `package.json` currently say "No logins". That line is about the public data sources, but it also reads as a promise for the site. It would need to be reworded if you go ahead.

## 2. Personal "When to ride" preferences

**Goal:** a signed-in person can set what a good day means for them. Signed-out visitors, and the accuracy log, keep using your settings.

**Where it stands:** the ride score is calculated on the server by `rate()` in `lib/ride.mjs` with fixed numbers (snow points, sun weighting, wind penalties, the 80% bluebird rule, the 65 cloud cap). Each day's raw inputs are already sent to the page (`ride.in`: fresh, older, during, sun, hi, wind, gust), so the page could re-rate a day itself.

**Work involved**
- Turn the fixed numbers in `rate()` into a settings object with your values as the default.
- Serve `rate()` to the browser as a shared module so the page can score each source again with someone's own settings.
- A settings panel: for example how much they value sun against snow, wind tolerance, cold tolerance and a cloud cap.
- Keep the accuracy log, the combined rating shown to signed-out visitors and the saved history on your defaults, and test that they cannot be changed from a settings page.
- Save the settings per account (needs 1).

**Size: M (2 to 3 days) without accounts, L with them.**

**Suggestion:** first build it with settings saved only in the visitor's own browser (no login needed). That gives most of the value for about half of the work, and the saved settings can move to accounts once 1 exists.

**Risks:** the page and `lib/ride.mjs` must score the same way, so there should be one shared module with a test, not two copies. Today the README says the combination of forecasts is "repeated in `public/index.html`", which is already a place where the two can drift.

## 3. Feels-like temperature and layers of clothing

### 3a. Feels-like temperature (S to M, about 1 to 2 days)

**Goal:** show what the riding hours will feel like, not only the air temperature.

**Where it stands:** the fetchers keep temperature, wind and gusts per hour, so wind chill can be worked out from those two without new data. Humidity is not kept.

**Work involved**
- Work out a wind-chill style feels-like value for each source over 08:00 to 16:00, using the same riding-hours window as the ride score.
- Decide the formula and caveat it: the usual wind-chill formula is only valid below about 10 °C with wind over about 5 km/h. Wind speed is the 10 m forecast wind, not the wind you feel on a moving lift or a descent. Sun on skin makes a real difference and wind chill ignores it.
- Show it next to the temperature and add to the tests.

**Size: S to M.** It is a display feature on data already collected. The size depends mostly on how much care you want over the formula.

### 3b. Log layers of clothing (L, about 4 to 6 days)

**Goal:** people record how many layers they wore and how it felt, so the dashboard can learn what to suggest.

**Work involved**
- Needs logins (1) so a log belongs to a person.
- A data model for a log entry: date, time or window, layers, how it felt, and a snapshot of the conditions (temperature, feels-like, wind, sun) when it was logged.
- A short entry form that is quick to use on a phone, and a history view for the person.
- Later, a suggestion such as "last time it was this cold you wore three layers". That part needs many logs per person before it says anything useful.

**Size: L for logging alone, XL if the suggestions are included.**

**Risk:** the value depends on people logging regularly. With a handful of users it may stay a personal diary, so it's worth deciding who it is for before building it.

## 4. Review the accuracy scale and rank the forecasts

**Goal:** define which forecast is more accurate, and why.

**Where it stands:** `lib/accuracy.mjs` already scores each source against MeteoSwiss station measurements (temperature, rain, snow, sun, wind and the ride rating, with a miss in points and whether the good, mixed or poor verdict matched). There is a one-off Open-Meteo history back-fill, but it only covers ECMWF IFS and DWD ICON and it is deliberately kept out of the live scoreboard. MeteoSwiss and Met.no cannot be rebuilt, so their record only starts when logging started (first week of December).

**Work involved**
- Decide what "more accurate" means: which variables matter most for riding (sun and snow probably more than temperature), whether to rank on the ride rating or on the raw weather, and how to treat the days ahead (1 day against 3 days).
- Review the scale: how a point is defined, the verdict bands (good, mixed, poor) and whether the station used (Weissfluhjoch or Davos) is a fair test for a Klosters forecast. There is no station in Klosters.
- Add a minimum number of days before any ranking is shown, and show how confident it is.
- Show the result on the page without making any one source the master.

**Size: M (2 to 3 days) for the analysis and the new scale.** After that, the answer depends on time, not work. With about two weeks of live data for three of the four forecasts, any ranking now would be noise. A fair ranking needs several weeks, and ideally a whole season with a mix of weather.

**Open question for you:** the 8 Dec rule says each forecast has one vote and "no single source is master". Showing an accuracy ranking fits that rule. Weighting the combined rating by accuracy would change it, so that would need your explicit decision.

## Done recently (for context)

- Ride-day score v4 (judge 08:00 to 16:00), v5 (bluebird needs 80% sun), v6 (cloudy days capped at 65).
- SLF check of the Davos region (Parsenn side), shown only when its danger rating differs from Northern Prättigau.
- Refresh schedule moved to 08:05, then every 4 hours, just after the 08:00 SLF bulletin.
