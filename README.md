# End Racing website

Toronto cycling race series. This repo currently holds the **segment map** (card DG-09). Registration and the rest of the site (DG-05) will be built around it.

> ⚠️ **This repo is public.** Anything committed is visible to everyone, including unreleased segments. Drafts live in `drafts/`, which is gitignored, and a pre-commit hook blocks leaks. Don't work around either one.

## Layout

```
map/                 the map page (deployed)
  index.html, map.js, map.css
  ascii.js           light grey ASCII texture over the base map
  race-time.js       open/closed logic (Toronto time)
  style.json         base map look. Edit in Maputnik
  assets/            font (Roboto Mono, OFL), map icons, Powered by Strava logo
data/                (deployed)
  toronto.pmtiles    base map, Protomaps build 2026-12-19, zoom 0-14, ~20 MB
  segments.geojson   RELEASED segments only
tools/               local only, NOT deployed. See tools/README.md
drafts/              gitignored: pulled but unreleased segments
scripts/             build, checks, local server, style generator
.githooks/           pre-commit leak check
```

## Run it locally

Requires Node 22 or later.

```bash
npm install
```

```bash
npm run build && npm run serve
```

Then open <http://localhost:8080/map/>.

`npm install` also turns on the pre-commit hook (`core.hooksPath=.githooks`).

To see the map as it would look at another time, add `?now=` to the address, for example `/map/?now=2027-04-11T10:00:00-04:00`. This only changes what's displayed.

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`. It builds `dist/` from an allowlist, runs `npm run check` on the built output, and publishes to GitHub Pages.

**One-time setup:** in the repo's Settings > Pages, set Source to **GitHub Actions**.

`npm run check` fails the deploy if any of these are true:
- `tools/`, `drafts/` or `.env` is in the output
- any site file references the Strava API
- `segments.geojson` contains a segment whose race hasn't opened yet, an extra field, or swapped `[lat, lon]` coordinates

## How to release a segment

You can pull a segment any time before its week. Only the release has to happen on Sunday night.

**Ahead of time:**

1. Pull the line into a draft:

   ```bash
   npm run segment -- <strava_segment_id>
   ```

   Check the name and length it prints, then answer `y`.
2. Open `drafts/<strava_id>.geojson` and fill in:
   - `id`: `"seg-03"` and so on
   - `week`: `3`
   - `opens`: that Sunday at 11:59 PM, for example `"2027-04-18T23:59:00-04:00"`
   - `closes`: the following Saturday at 11:59 PM, for example `"2027-04-24T23:59:00-04:00"`

   Toronto is `-04:00` from mid-March to early November and `-05:00` otherwise. A season running April to October is all `-04:00`.

**Sunday at 11:59 PM or later:** takes about 2 minutes.

```bash
node tools/release.js drafts/<strava_id>.geojson
```

```bash
git add data/segments.geojson && git commit -m "Release week N" && git push
```

`release.js` refuses to run before the `opens` time, so you can't release early by accident. GitHub Pages is usually live about a minute after the push.

## Base map

Protomaps basemap v4 tiles, extracted with the [pmtiles CLI](https://github.com/protomaps/go-pmtiles):

```bash
pmtiles extract https://build.protomaps.com/20261219.pmtiles data/toronto.pmtiles \
  --bbox=-79.64,43.58,-79.11,43.86 --maxzoom=14
```

Zoom 15 was 55 MB, zoom 14 is 20 MB, and the map still draws sharply at street level because MapLibre scales up the vector tiles. Browsers fetch only the tiles in view. A first load on a phone transferred about 3 MB in testing, almost all of it MapLibre's own code.

To refresh the base map (rarely needed), pick a current build from <https://maps.protomaps.com/builds>. Each refresh adds about 20 MB to git history, so don't do it often.

## Restyling (brand pass, after BR-03)

- **Base map:** open `map/style.json` in [Maputnik](https://maplibre.org/maputnik/). Its paths are relative, so set the source to your local server's `pmtiles` URL while editing. `npm run style` regenerates the default and overwrites `style.json`.
- **Segment roller:** `map/roller.js` is the ball on the right that slides out into a list; its look is under "segment roller" in `map/ui.css` (`--see-through` is the open wheel's opacity). It lists the races in `data/segments.geojson`, newest first. The live race (open right now) is the thick navy line with riders; every finished race stays on the map in faded blue. Entries with `strava_id` 0 are made-up samples: they're labelled as samples in the roller, and hidden as soon as the file has one real race. Keep names to about 14 characters or they're cut short.
- **Frame, nav and city title:** `map/ui.css`, with the markup in `map/index.html` and images in `map/assets/ui/`. The film frame keeps its corners and lettering in shape and stretches only the plain long sides; landscape screens use a rotated copy. If you replace the frame, keep both files the same size (1004 x 1413, and rotated 90° counter-clockwise) or update the slice numbers in `ui.css`.
- **Pretend riders:** `map/riders.js` animates them on the open segment once you zoom in. They're decorative, not real data. Number, speed and trail are at the top of that file.
- **ASCII texture:** `map/ascii.js` redraws the base map as grey characters. Shades are the `--ascii-*` variables in `map/map.css`; character size (`DOT_PITCH`), the characters (`GLYPHS`) and road widths are at the top of `ascii.js`. While it's on, colours and line widths in `style.json` are ignored, but its layers, filters and label placement still apply. Add `?plain` to the address to see the map without it.
- **Segments and start/finish markers:** the colour variables at the top of `map/map.css`. The start arch and the "end" emblem are drawn in `map/map.js` (`EMBLEMS`) and sized by the `.seg-end` rules in `map.css`; the "e" is `map/assets/end-logo.png`. With the ASCII texture on, segments are drawn as dots by `ascii.js`. Direction arrows and line widths are in `map/map.js`. Coordinates must run from start to finish, because the arrows and markers follow that order.

## Attribution

These are required and must stay visible:
- **© OpenStreetMap contributors** (ODbL) and Protomaps, in the map's attribution control.
- **Segments: Powered by Strava**, in the map's attribution control. Before a line pulled from Strava goes live, the page also needs a **"View on Strava"** link to that segment (`strava_url` in the data) and the official logo (`map/assets/strava/`). Both follow Strava's [API Brand Guidelines](https://developers.strava.com/guidelines/), last revised 2025-09-29.
