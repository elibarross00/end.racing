# tools/: local only, never deployed

| File | What it does |
|---|---|
| `strava-segment.js` | Pulls **one** segment's line from Strava into `drafts/<strava_id>.geojson` |
| `strava-setup.js` | Connects your Strava app once and writes `.env` |
| `preview.js` | Pulls a segment and shows it on the map, on this computer only |
| `release.js` | Moves a finished draft into `data/segments.geojson` (refuses if its race hasn't opened yet) |
| `.env.example` | Variable names for `.env`. No values |
| `fixtures/segment-sample.json` | A **fake** Strava response, for testing the script without network or credentials |

`scripts/build.js` copies an allowlist into `dist/`, so nothing in this folder ships.

## Rules (DG-09 brief, 4.1)

- The script makes exactly one data call: `GET /segments/{id}`. It also refreshes the OAuth token, which that call needs.
- It keeps only the segment's **id, name, distance and line**. Everything else in Strava's response is thrown away.
- Never add calls for efforts, leaderboards, athletes, activities or streams. Never run it on a schedule.
- **Don't release a line pulled from Strava until Strava has confirmed in writing that it may be shown publicly.** Their API Policy (June 2026) limits showing Strava data to third parties and caching it for more than 7 days.
- The website never talks to Strava. `npm run check` fails if any other code file references the Strava API.

## One-time setup: your Strava API app

You only do this once. Steps follow Strava's [authentication docs](https://developers.strava.com/docs/authentication/) as of December 2026.

1. Go to <https://www.strava.com/settings/api> and create an app (needs a paid Strava subscription).
   - **Website:** the End Racing site URL.
   - **Authorization Callback Domain:** `localhost`
2. Run this, paste the Client ID and Client Secret when asked, then click **Authorize** on Strava:

   ```bash
   npm run strava:setup
   ```

   It asks for the `read` scope only, which covers public segments, and saves your keys in `.env`.

After that, the script gets a fresh access token on every run. Strava can issue a new refresh token at any time, and once it does the old one stops working. When that happens, the script saves the new one into `.env` for you.

If `.env` is ever exposed, revoke the app's access at <https://www.strava.com/settings/apps> and reset the client secret on the API settings page.

## Pulling a segment

```bash
npm run preview -- https://www.strava.com/segments/123456
```

This pulls the segment and shows it on the map at `localhost`, on this computer only. To save the draft without opening the map:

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
