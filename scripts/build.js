// Assembles the deployable site in dist/ from an explicit allowlist.
// Nothing outside this list is copied, so tools/, drafts/ and .env can never ship.
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";

const root = new URL("../", import.meta.url);
const p = (rel) => new URL(rel, root);
const dist = p("dist/");

rmSync(dist, { recursive: true, force: true });
mkdirSync(p("dist/map/vendor"), { recursive: true });
mkdirSync(p("dist/data"), { recursive: true });

// Site files
cpSync(p("map/"), p("dist/map/"), { recursive: true });

// Data: only these two files, by name.
for (const f of ["segments.geojson", "toronto.pmtiles"]) {
  if (!existsSync(p(`data/${f}`))) {
    console.error(`Missing data/${f}. See README (Base map extract).`);
    process.exit(1);
  }
  cpSync(p(`data/${f}`), p(`dist/data/${f}`));
}

// Pinned libraries, copied from node_modules (versions pinned in package.json).
const vendor = {
  "node_modules/maplibre-gl/dist/maplibre-gl.mjs": "maplibre-gl.mjs",
  "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs": "maplibre-gl-worker.mjs",
  "node_modules/maplibre-gl/dist/maplibre-gl.css": "maplibre-gl.css",
  "node_modules/maplibre-gl/LICENSE.txt": "LICENSE-maplibre-gl.txt",
  "node_modules/pmtiles/dist/pmtiles.js": "pmtiles.js",
};
for (const [from, to] of Object.entries(vendor)) cpSync(p(from), p(`dist/map/vendor/${to}`));

// Until DG-05 builds the real site, the root just points at the map.
writeFileSync(p("dist/index.html"),
  `<!DOCTYPE html><meta charset="utf-8"><title>End Racing</title>` +
  `<meta http-equiv="refresh" content="0; url=map/"><a href="map/">Segment map</a>\n`);
writeFileSync(p("dist/.nojekyll"), "");

console.log("Built dist/");
