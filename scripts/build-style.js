// Generates map/style.json from the Protomaps "light" basemap flavour.
// Run once (npm run style), then hand-edit style.json or restyle it in Maputnik.
// Re-running OVERWRITES style.json, so only do it to reset the base look.
//
// URLs in style.json are relative to map/index.html. map.js turns them into
// absolute URLs at load time, so the site works at any path (e.g. /end.racing/map/).
import { writeFileSync } from "node:fs";
import { layers, namedFlavor } from "@protomaps/basemaps";

const style = {
  version: 8,
  name: "End Racing - base (placeholder, pre BR-03)",
  glyphs: "assets/fonts/{fontstack}/{range}.pbf",
  sprite: "assets/sprites/light",
  sources: {
    protomaps: {
      type: "vector",
      url: "pmtiles://../data/toronto.pmtiles",
      attribution:
        '<a href="https://protomaps.com" target="_blank" rel="noopener">Protomaps</a> © <a href="https://openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
    },
  },
  layers: layers("protomaps", namedFlavor("light"), { lang: "en" }),
};

writeFileSync(new URL("../map/style.json", import.meta.url), JSON.stringify(style, null, 2) + "\n");
console.log(`Wrote map/style.json (${style.layers.length} layers)`);
