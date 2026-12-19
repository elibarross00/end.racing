// Guards for the hard rules in the DG-09 brief (section 4) and the acceptance criteria.
//
//   node scripts/check.js           source checks + built-output checks (run after `npm run build`)
//   node scripts/check.js --source  source checks only (used by the pre-commit hook)
//
// Exits non-zero on any failure.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { segmentStatus } from "../map/race-time.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIST = join(ROOT, "dist");
const sourceOnly = process.argv.includes("--source");

const errors = [];
const warnings = [];
const fail = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

// Built from parts so this file doesn't match its own search.
const STRAVA_API = new RegExp(["strava\\.com", "api", "v3"].join("/"), "i");

// ---------------------------------------------------------------------------
// 1. segments.geojson: schema + "nothing upcoming" (brief 4.2 and 5)
// ---------------------------------------------------------------------------
const SCHEMA = {
  id: "string", strava_id: "number", name: "string", length_km: "number",
  week: "number", opens: "string", closes: "string", strava_url: "string",
};
// Rough Toronto box with margin; a [lat, lon] swap lands far outside it.
const LON = [-80.2, -78.6];
const LAT = [43.3, 44.2];

function checkSegments(path, label) {
  let fc;
  try {
    fc = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return fail(`${label}: not valid JSON (${e.message})`);
  }
  if (fc.type !== "FeatureCollection" || !Array.isArray(fc.features)) {
    return fail(`${label}: must be a GeoJSON FeatureCollection`);
  }
  const now = Date.now();
  const ids = new Set();
  for (const [i, f] of fc.features.entries()) {
    const p = f.properties ?? {};
    const where = `${label} feature ${i} (${p.id ?? "no id"})`;
    if (f.geometry?.type !== "LineString") fail(`${where}: geometry must be a LineString`);

    const keys = Object.keys(p);
    for (const k of keys) if (!(k in SCHEMA)) fail(`${where}: unexpected property "${k}" (only section 5 fields allowed)`);
    for (const [k, t] of Object.entries(SCHEMA)) {
      if (typeof p[k] !== t) fail(`${where}: "${k}" must be a ${t}`);
    }
    if (ids.has(p.id)) fail(`${where}: duplicate id`);
    ids.add(p.id);

    const status = segmentStatus(p, now);
    if (status === "invalid") fail(`${where}: opens/closes must be ISO times with offset, e.g. 2027-04-04T23:59:00-04:00`);
    if (status === "upcoming") {
      fail(`${where}: opens ${p.opens} is in the future. Upcoming segments must stay in drafts/ until they open (brief 4.2).`);
    }
    if (Date.parse(p.closes) <= Date.parse(p.opens)) fail(`${where}: closes must be after opens`);
    if (p.strava_url !== `https://www.strava.com/segments/${p.strava_id}`) {
      fail(`${where}: strava_url must be https://www.strava.com/segments/${p.strava_id}`);
    }
    for (const c of f.geometry?.coordinates ?? []) {
      const [lon, lat] = c;
      if (!(lon >= LON[0] && lon <= LON[1] && lat >= LAT[0] && lat <= LAT[1])) {
        fail(`${where}: coordinate [${c}] is outside Toronto. Coordinates must be [lon, lat] (swap them?).`);
        break;
      }
    }
    if (/FAKE/i.test(p.id) || p.strava_id === 0) warn(`${where}: fake test segment. Remove before launch.`);
  }
}

checkSegments(join(ROOT, "data", "segments.geojson"), "data/segments.geojson");

// ---------------------------------------------------------------------------
// 2. Git: drafts and secrets never tracked or staged (brief 4.1, 4.2)
// ---------------------------------------------------------------------------
function git(...args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}
const tracked = git("ls-files", "--cached");
if (tracked !== null) {
  for (const f of tracked.split("\n").filter(Boolean)) {
    if (f.startsWith("drafts/")) fail(`git: ${f} is tracked. drafts/ must never be committed (public repo).`);
    if (/(^|\/)\.env($|\.)/.test(f) && !f.endsWith(".env.example")) fail(`git: ${f} is tracked. Secrets must never be committed.`);
  }
  // Every committed GeoJSON outside data/segments.geojson is suspicious (a draft in the wrong place).
  for (const f of tracked.split("\n").filter((x) => x.endsWith(".geojson"))) {
    if (f !== "data/segments.geojson" && !f.startsWith("tools/fixtures/")) {
      fail(`git: ${f} is tracked. Only data/segments.geojson may hold segments.`);
    }
  }
  // If data/segments.geojson is staged, check the staged copy (that's what gets committed).
  const staged = git("show", ":data/segments.geojson");
  if (staged !== null) {
    try {
      const fc = JSON.parse(staged);
      const now = Date.now();
      for (const f of fc.features ?? []) {
        if (segmentStatus(f.properties ?? {}, now) === "upcoming") {
          fail(`git: staged data/segments.geojson contains upcoming segment ${f.properties.id}.`);
        }
      }
    } catch { /* invalid JSON already reported above if working copy matches */ }
  }
}

// ---------------------------------------------------------------------------
// 3. Only tools/strava-segment.js may call the Strava API (acceptance criteria)
// ---------------------------------------------------------------------------
const CODE = /\.(m?js|cjs|ts|html|json)$/;
const repoFiles = tracked !== null
  ? tracked.split("\n").filter(Boolean)
  : walk(ROOT).map((f) => relative(ROOT, f).split(sep).join("/")).filter((f) => !/^(node_modules|dist|\.git)\//.test(f));
for (const f of repoFiles) {
  if (!CODE.test(f) || f === "tools/strava-segment.js" || f === "package-lock.json") continue;
  const full = join(ROOT, f);
  if (!existsSync(full)) continue;
  if (STRAVA_API.test(readFileSync(full, "utf8"))) fail(`${f}: references the Strava API. Only tools/strava-segment.js may.`);
}

// ---------------------------------------------------------------------------
// 4. Built output (acceptance criteria: "check this in the built output")
// ---------------------------------------------------------------------------
if (!sourceOnly) {
  if (!existsSync(DIST)) {
    fail("dist/ not found. Run `npm run build` first.");
  } else {
    const files = walk(DIST).map((f) => relative(DIST, f).split(sep).join("/"));
    const ALLOWED_TOP = new Set(["index.html", ".nojekyll", "map", "data"]);
    for (const f of files) {
      const top = f.split("/")[0];
      if (!ALLOWED_TOP.has(top)) fail(`dist/${f}: not on the deploy allowlist`);
      if (/(^|\/)(tools|drafts|node_modules)(\/|$)/.test(f)) fail(`dist/${f}: must not be deployed`);
      if (/(^|\/)\.env/.test(f)) fail(`dist/${f}: secrets file in deploy`);
      if (/\.(m?js|html|json|css|geojson)$/.test(f) && STRAVA_API.test(readFileSync(join(DIST, f), "utf8"))) {
        fail(`dist/${f}: references the Strava API. The site must never call Strava.`);
      }
      if (/(^|\/)data\//.test(f) && !["data/segments.geojson", "data/toronto.pmtiles"].includes(f)) {
        fail(`dist/${f}: unexpected data file`);
      }
    }
    if (existsSync(join(DIST, "data/segments.geojson"))) checkSegments(join(DIST, "data/segments.geojson"), "dist/data/segments.geojson");

    const pm = join(DIST, "data/toronto.pmtiles");
    if (existsSync(pm)) {
      const mb = statSync(pm).size / 1e6;
      console.log(`toronto.pmtiles: ${mb.toFixed(1)} MB (browsers fetch only the tiles in view, via range requests)`);
      if (mb > 95) fail("toronto.pmtiles is over 95 MB: GitHub rejects files over 100 MB. Lower --maxzoom.");
    }
    const total = files.reduce((n, f) => n + statSync(join(DIST, f)).size, 0) - (existsSync(pm) ? statSync(pm).size : 0);
    console.log(`Site files excluding pmtiles: ${(total / 1e6).toFixed(2)} MB on disk (fonts load per glyph range on demand)`);
  }
}

// ---------------------------------------------------------------------------
for (const w of warnings) console.warn(`WARN  ${w}`);
for (const e of errors) console.error(`FAIL  ${e}`);
if (errors.length) {
  console.error(`\n${errors.length} check(s) failed.`);
  process.exit(1);
}
console.log(`All checks passed${sourceOnly ? " (source only)" : ""}.`);
