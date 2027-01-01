# Handoff: Klosters dashboard (1 Jan 2027)

A snapshot for the next Claude session on `claireb82-code/KlostersSnow`, written on 1 Jan 2027.
It can go out of date: `BACKLOG.md` and the code are the record, so check them before acting on anything here.
This repo is public, so account details and the owner's other projects are deliberately left out.

Read `CLAUDE.md` first and follow it:
- Check `origin/main` and open pull requests before any work.
- Keep `README.md`, `CLAUDE.md` and `BACKLOG.md` up to date in the same change.
- Ask before opening or merging a pull request, deploying, or adding env vars or domains.
- `main` is protected (ruleset "Protect main": the `test` check must pass, no bypass, no force push), so every change goes through a pull request. GitHub refuses an approval from a pull request's own author, and none is needed to merge.

## Open right now

No open pull requests.

## Done from 20 Dec 2026 to 1 Jan 2027

- PR #17: shorter intro text, and the docs updated for "Protect main".
- PR #18: lift numbers for Madrisa, Gotschna (Parsenn Klosters) and Parsenn Davos side, in "On the mountain now".
- PR #19: docs check; backlog item 3b (logging layers of clothing) dropped.
- PR #20 (weighting test) and PR #21 (lift state colours), by other contributors.
- PR #22: backlog item 5 now has the steps to link both projects to Redis through Vercel's Storage page.
- PR #23: the dashboard's new address, https://klosters.themathers.ch.
  - Added to the `klosters-dashboard` project on 1 Jan 2027, for production, with no redirects.
  - Its DNS is at Cloudflare and run by the domain's owner: a CNAME to Vercel, set to "DNS only", and a `_vercel` TXT record. It was verified the same day and serves over HTTPS.
  - The back-testing page links to it. The workflows keep using `klosters-dashboard.vercel.app`, which stays.

## Waiting on the owner

1. **Link both projects to Redis through Vercel's Storage page** (`BACKLOG.md`, item 5, with the steps). Step 1 is to check that it is the same database.
   - Both Klosters projects still use `KV_REST_API_URL` and `KV_REST_API_TOKEN` copied in by hand (production only).
   - The database is very likely the account's one free Upstash database (in `iad1`), which other projects on the account share.
   - When the owner has done it: check both sites and the next refresh, then update the docs.
2. **The lift page's switch to the next day**: not yet checked (`BACKLOG.md`, item 6).
3. **Weighting test**: run it again around 10 Jan 2027 (`BACKLOG.md`, item 9).

## Vercel facts (checked 27 Dec 2026)

- The account is on the Hobby plan.
- Both Klosters projects run their functions in `fra1`, and the database is in `iad1`, about 0.1 s per command. Leave that as it is unless a job starts running out of time (`BACKLOG.md`, item 5).
- Neither Klosters site uses Vercel Blob any more. A Blob usage warning from Vercel comes from another project on the account.
- Observability Plus is not on, so the API gives no per-project request or bandwidth figures.

## Network note for cloud sessions

A cloud session's network may allow `klosters-dashboard.vercel.app` but not `klosters-backtest.vercel.app`
or `klosters.themathers.ch`. The Vercel tool `web_fetch_vercel_url` can still fetch both.
