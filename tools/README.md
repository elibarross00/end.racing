# tools/: local only, never deployed

| File | What it does |
|---|---|
| `strava-segment.js` | Pulls **one** segment's line from Strava into `drafts/<strava_id>.geojson` |
| `release.js` | Moves a finished draft into `data/segments.geojson` (refuses if its race hasn't opened yet) |
| `.env.example` | Variable names for `.env`. No values |
| `fixtures/segment-sample.json` | A **fake** Strava response, for testing the script without network or credentials |

`scripts/build.js` copies an allowlist into `dist/`, so nothing in this folder ships.

## Rules (DG-09 brief, 4.1)

- The script makes exactly one data call: `GET /segments/{id}`. It also refreshes the OAuth token, which that call needs.
- It keeps only the segment's **id, name, distance and line**. Everything else in Strava's response is thrown away.
- Never add calls for efforts, leaderboards, athletes, activities or streams. Never run it on a schedule.
- The website never talks to Strava. `npm run check` fails if any other code file references the Strava API.

## One-time setup: your Strava API app

You only do this once. Steps follow Strava's [authentication docs](https://developers.strava.com/docs/authentication/) as of December 2026.

1. Go to <https://www.strava.com/settings/api> and create an app.
   - **Website:** the End Racing site URL.
   - **Authorization Callback Domain:** `localhost`
2. Copy `tools/.env.example` to `.env` in the **repo root**. Fill in `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET` from that page.
3. Get a refresh token with the `read` scope, which covers public segments. Open this in your browser, with your client ID in place of `YOUR_ID`:

   ```
   https://www.strava.com/oauth/authorize?client_id=YOUR_ID&response_type=code&redirect_uri=http://localhost&approval_prompt=force&scope=read
   ```

   Click **Authorize**. The browser then lands on a `localhost` page that won't load, which is expected. Copy the `code=` value from its address bar.
4. Swap the code for tokens. The code works once and expires quickly:

   ```bash
   curl -X POST https://www.strava.com/oauth/token \
     -d client_id=YOUR_ID -d client_secret=YOUR_SECRET \
     -d code=THE_CODE -d grant_type=authorization_code
   ```

   Put the `refresh_token` from the response into `.env` as `STRAVA_REFRESH_TOKEN`. Don't paste the response anywhere else.

After that, the script gets a fresh access token on every run. Strava can issue a new refresh token at any time, and once it does the old one stops working. When that happens, the script saves the new one into `.env` for you.

If `.env` is ever exposed, revoke the app's access at <https://www.strava.com/settings/apps> and reset the client secret on the API settings page.

## Pulling a segment

```bash
npm run segment -- 123456
```

You can also run `node tools/strava-segment.js 123456`. The script prints the name, length and point count, and asks before writing.

**First real pull:** compare the drawn line with the segment on Strava. If it's visibly too coarse, tell Elijah and don't switch endpoints (brief, Step 3.6).

## Testing without Strava

```bash
STRAVA_FIXTURE=tools/fixtures/segment-sample.json node tools/strava-segment.js 999999999
```

That writes `drafts/999999999.geojson` from the fake sample. Delete it afterwards.
