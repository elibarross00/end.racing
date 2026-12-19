#!/usr/bin/env node
// Moves one finished draft into data/segments.geojson. Run it on Sunday at 11:59 PM or later.
//   node tools/release.js drafts/<strava_id>.geojson
// Refuses if the draft isn't filled in or its race hasn't opened yet (brief 4.2).
// Doesn't commit or push; the README routine covers that.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { segmentStatus } from "../map/race-time.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SEGMENTS = `${ROOT}data/segments.geojson`;
const die = (m) => (console.error(`Error: ${m}`), process.exit(1));

const draftPath = process.argv[2];
if (!draftPath) die("usage: node tools/release.js drafts/<strava_id>.geojson");

const draft = JSON.parse(readFileSync(draftPath, "utf8"));
const p = draft.properties ?? {};

if (!p.id) die('fill in "id" (e.g. "seg-03")');
if (typeof p.week !== "number") die('fill in "week" as a number');
const status = segmentStatus(p, Date.now());
if (status === "invalid") die('fill in "opens" and "closes", e.g. "2027-04-04T23:59:00-04:00"');
if (status === "upcoming") die(`this race opens ${p.opens}. Not yet: run this at or after that time.`);

const fc = JSON.parse(readFileSync(SEGMENTS, "utf8"));
if (fc.features.some((f) => f.properties.id === p.id)) die(`id ${p.id} is already in segments.geojson`);
if (fc.features.some((f) => f.properties.strava_id === p.strava_id)) die(`Strava segment ${p.strava_id} is already in segments.geojson`);

fc.features.push(draft);
writeFileSync(SEGMENTS, JSON.stringify(fc, null, 2) + "\n");
rmSync(draftPath);
console.log(`Released week ${p.week}: ${p.name}. Now commit and push (see README).`);
