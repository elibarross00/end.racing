#!/usr/bin/env node
// Pulls one segment from Strava and shows it on the map, on this computer only.
//   npm run preview -- <Strava segment link or ID>
// The line goes to drafts/ (gitignored). The page is only reachable from this computer.
// If the draft has no race dates yet, it's shown as an open "week 0" race so you can see it in red.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const TEMP = `${ROOT}drafts/.preview.geojson`;
const run = (...args) => {
  const { status } = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
  if (status !== 0) process.exit(status ?? 1);
};

const input = process.argv[2] ?? "";
run("tools/strava-segment.js", input, "--yes");
run("scripts/build.js");

const id = input.match(/\d+(?=\D*$)/)[0];
const draft = JSON.parse(readFileSync(`${ROOT}drafts/${id}.geojson`, "utf8"));
const day = 86400e3, iso = (t) => new Date(t).toISOString();
Object.assign(draft.properties, { id: "preview", week: draft.properties.week ?? 0, opens: iso(Date.now() - day), closes: iso(Date.now() + 6 * day) });
writeFileSync(TEMP, JSON.stringify({ type: "FeatureCollection", features: [draft] }));
process.on("exit", () => rmSync(TEMP, { force: true }));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0));

console.log("\nOpen the address below, then click the navy line to zoom to the segment. Ctrl+C stops it.");
process.env.SEGMENTS_FILE = TEMP;
await import("../scripts/serve.js");
