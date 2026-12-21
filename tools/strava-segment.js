#!/usr/bin/env node
// Pulls ONE segment's line from Strava and writes it to drafts/<strava_id>.geojson.
// Run by hand only:  node tools/strava-segment.js <segment link or ID> [--yes]
//
// Hard rules (DG-09 brief, 4.1). Don't loosen these without checking with Elijah:
//   - The only data call is GET /segments/{id}. (Plus the OAuth token refresh needed to make it.)
//   - Keep only id, name, distance and map.polyline. Every other field in the response is dropped.
//   - Never fetch efforts, leaderboards, athletes, activities or streams.
//   - Never run on a schedule. Never print credentials.
//
// NOT deployed: scripts/build.js copies an allowlist that excludes tools/.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import polyline from "@mapbox/polyline";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ENV_PATH = `${ROOT}.env`;
const DRAFTS = `${ROOT}drafts/`;

const API = "https://www.strava.com/api/v3";
const TOKEN_URL = "https://www.strava.com/oauth/token";

function die(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

// --- args -------------------------------------------------------------------
const input = process.argv[2] ?? "";
const id = input.match(/^(?:https?:\/\/(?:www\.)?strava\.com\/segments\/)?(\d+)\/?$/)?.[1];
if (!id) die("usage: npm run segment -- <Strava segment link or ID>, e.g. https://www.strava.com/segments/32615110");
const skipPrompt = process.argv.includes("--yes");

// --- credentials --------------------------------------------------------------
async function getAccessToken() {
  if (!existsSync(ENV_PATH)) die("not connected to Strava yet. Run this once:  npm run strava:setup");
  process.loadEnvFile(ENV_PATH);
  const { STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_REFRESH_TOKEN } = process.env;
  for (const [k, v] of Object.entries({ STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_REFRESH_TOKEN })) {
    if (!v) die(`${k} is empty in .env`);
  }

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: STRAVA_CLIENT_ID,
      client_secret: STRAVA_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: STRAVA_REFRESH_TOKEN,
    }),
  });
  if (!res.ok) die(`token refresh failed: HTTP ${res.status} ${await stravaMessage(res)}. Check the values in .env.`);
  const tok = await res.json();

  // Strava may hand back a new refresh token; keep .env current so the next run works.
  if (tok.refresh_token && tok.refresh_token !== STRAVA_REFRESH_TOKEN) {
    const env = readFileSync(ENV_PATH, "utf8");
    writeFileSync(ENV_PATH, env.replace(/^STRAVA_REFRESH_TOKEN=.*$/m, `STRAVA_REFRESH_TOKEN=${tok.refresh_token}`));
    console.log("(Saved the new refresh token to .env)");
  }
  return tok.access_token;
}

async function stravaMessage(res) {
  try {
    const j = await res.json();
    return j.message ? `(${j.message})` : "";
  } catch {
    return "";
  }
}

// --- fetch ------------------------------------------------------------------
async function fetchSegment() {
  // Test hook: STRAVA_FIXTURE=tools/fixtures/segment-sample.json reads a saved response, no network.
  if (process.env.STRAVA_FIXTURE) return JSON.parse(readFileSync(process.env.STRAVA_FIXTURE, "utf8"));

  const token = await getAccessToken();
  const res = await fetch(`${API}/segments/${id}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) die(`segment ${id} not found (or it's private).`);
  if (!res.ok) die(`GET /segments/${id} failed: HTTP ${res.status} ${await stravaMessage(res)}`);
  return res.json();
}

// --- main -------------------------------------------------------------------
const seg = await fetchSegment();

// Whitelist: these four fields are all we read. Nothing else from `seg` is used or stored.
const stravaId = seg.id;
const name = seg.name;
const distanceM = seg.distance;
const encoded = seg.map?.polyline;

if (String(stravaId) !== id) die(`response id ${stravaId} doesn't match requested ${id}`);
if (!encoded) die("response has no map.polyline");

// Decodes to [lat, lon]; GeoJSON wants [lon, lat].
const coordinates = polyline.decode(encoded).map(([lat, lon]) => [lon, lat]);

const feature = {
  type: "Feature",
  properties: {
    id: "",                 // fill in: our own stable id, e.g. "seg-03"
    strava_id: stravaId,
    name,
    length_km: Math.round(distanceM / 100) / 10,
    week: null,             // fill in: race week number
    opens: null,            // fill in: Sunday 11:59 PM Toronto, e.g. "2027-04-04T23:59:00-04:00"
    closes: null,           // fill in: Saturday 11:59 PM Toronto, e.g. "2027-04-10T23:59:00-04:00"
    strava_url: `https://www.strava.com/segments/${stravaId}`,
  },
  geometry: { type: "LineString", coordinates },
};

console.log(`\n  ${name}`);
console.log(`  ${feature.properties.length_km} km · ${coordinates.length} points · ${feature.properties.strava_url}\n`);

const out = `${DRAFTS}${stravaId}.geojson`;
if (!skipPrompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`Write ${out.slice(ROOT.length)}${existsSync(out) ? " (replaces the line, keeps your dates)" : ""}? [y/N] `)).trim();
  rl.close();
  if (!/^y(es)?$/i.test(answer)) {
    console.log("Nothing written.");
    process.exit(0);
  }
}
// Pulling again refreshes the line but keeps anything you've already filled in.
if (existsSync(out)) {
  const old = JSON.parse(readFileSync(out, "utf8")).properties ?? {};
  for (const k of ["id", "week", "opens", "closes"]) if (old[k]) feature.properties[k] = old[k];
}

mkdirSync(DRAFTS, { recursive: true });
writeFileSync(out, JSON.stringify(feature, null, 2) + "\n");
console.log(`Wrote ${out.slice(ROOT.length)}. Fill in id, week, opens and closes, then see "How to release a segment" in README.md.`);
