// End Racing segment map (DG-09).
// Static only: reads style.json, ../data/toronto.pmtiles and ../data/segments.geojson.
// It never calls Strava. The only Strava traffic is the rider clicking the link out.
import * as maplibregl from "./vendor/maplibre-gl.mjs";
import { segmentStatus, formatRaceTime, nextDropLabel } from "./race-time.js";
import { asciiStyle, asciiSupported, addAsciiTexture } from "./ascii.js";

const TORONTO_CENTER = [-79.38, 43.7];
// Slightly larger than the pmtiles extract bbox (-79.64,43.58,-79.11,43.86) so edges aren't cramped.
const MAX_BOUNDS = [[-79.8, 43.5], [-78.95, 43.94]];

// Testing aid: ?now=2026-12-20T10:00:00-05:00 pretends it's that time. Display only.
const params = new URLSearchParams(location.search);
const fakeNow = params.has("now") ? Date.parse(params.get("now")) : NaN;
const now = () => (Number.isNaN(fakeNow) ? Date.now() : fakeNow);

const css = getComputedStyle(document.documentElement);
const color = (name) => css.getPropertyValue(name).trim();
const abs = (rel) => new URL(rel, location.href).href;

// --- base map --------------------------------------------------------------
const protocol = new pmtiles.Protocol();
maplibregl.addProtocol("pmtiles", protocol.tile);

// Labels are drawn from the Roboto Mono web font (map.css), so have it ready before the map starts.
// "ā" also pulls in the extended-Latin files. If a font fails to load, the map still works.
const fontsReady = Promise.allSettled(["400", "500", "700", "italic 400"].map(
  (face) => document.fonts.load(`${face} 16px "Roboto Mono"`, "Aā"),
));

const style = await (await fetch("style.json")).json();
// style.json keeps paths relative to this page (Maputnik-friendly); MapLibre needs absolute URLs.
style.sprite = abs(style.sprite);
for (const src of Object.values(style.sources)) {
  if (src.url?.startsWith("pmtiles://")) src.url = "pmtiles://" + abs(src.url.slice("pmtiles://".length));
}

await fontsReady;

// Light grey ASCII texture (ascii.js). ?plain shows the untextured base map for comparison.
const ascii = !params.has("plain") && asciiSupported();
const asciiColors = Object.fromEntries(
  ["paper", "highway", "road", "minor", "coast", "water", "park", "building", "label"]
    .map((name) => [name, color(`--ascii-${name}`)]),
);

const map = new maplibregl.Map({
  container: "map",
  style: ascii ? asciiStyle(style, asciiColors) : style,
  center: TORONTO_CENTER,
  zoom: 11,
  minZoom: 9,
  maxZoom: 18,
  maxBounds: MAX_BOUNDS,
  attributionControl: { compact: true },
  dragRotate: false,
  pitchWithRotate: false,
});
if (ascii) map.on("style.load", () => addAsciiTexture(map, asciiColors));
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
map.addControl(
  new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }),
  "bottom-right",
);

// --- segments --------------------------------------------------------------
const segments = await (await fetch("../data/segments.geojson")).json();

/** Copy of the data with a computed `status` on each feature. Upcoming/invalid ones are dropped. */
function withStatus() {
  const t = now();
  const features = [];
  for (const f of segments.features) {
    const status = segmentStatus(f.properties, t);
    if (status === "upcoming" || status === "invalid") {
      // Defence in depth only: the real rule is that such features are never shipped (brief 4.2).
      console.warn(`Segment ${f.properties.id} is ${status}; not drawn.`);
      continue;
    }
    features.push({ ...f, properties: { ...f.properties, status } });
  }
  return { type: "FeatureCollection", features };
}

const isOpen = ["==", ["get", "status"], "open"];

map.on("load", () => {
  map.addSource("segments", { type: "geojson", data: withStatus(), attribution: "Segments: Powered by Strava" });

  // White casing under every segment so lines read on any base colour.
  map.addLayer({
    id: "segments-casing",
    type: "line",
    source: "segments",
    layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["case", isOpen, 1, 0] },
    paint: {
      "line-color": color("--seg-casing"),
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, ["case", isOpen, 7, 5], 16, ["case", isOpen, 14, 10]],
    },
  });
  map.addLayer({
    id: "segments-line",
    type: "line",
    source: "segments",
    layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["case", isOpen, 1, 0] },
    paint: {
      "line-color": ["case", isOpen, color("--seg-open"), color("--seg-past")],
      "line-opacity": ["case", isOpen, 1, 0.65],
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, ["case", isOpen, 4.5, 2.5], 16, ["case", isOpen, 9, 6]],
    },
  });
  // Invisible fat line: makes thin segments easy to tap on a phone.
  map.addLayer({
    id: "segments-hit",
    type: "line",
    source: "segments",
    layout: { "line-cap": "round" },
    paint: { "line-color": "#000", "line-opacity": 0, "line-width": 24 },
  });

  for (const id of ["segments-hit"]) {
    map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
    map.on("click", id, (e) => {
      // Prefer the open segment if lines overlap.
      const f = e.features.find((x) => x.properties.status === "open") ?? e.features[0];
      openPopup(f, e.lngLat);
    });
  }

  renderStatus();
  // Flip open -> closed at Saturday 11:59 PM without a reload.
  setInterval(refresh, 60_000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refresh());
});

function refresh() {
  map.getSource("segments")?.setData(withStatus());
  renderStatus();
}

// --- popup ----------------------------------------------------------------
let popup;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children); // strings become text nodes: no HTML injection from segment names
  return node;
}

function popupContent(p) {
  const open = p.status === "open";
  return el("div", { class: "seg-popup" },
    el("h2", {}, p.name),
    el("p", { class: "meta" }, `Week ${p.week} · ${Number(p.length_km).toFixed(1)} km`),
    el("p", { class: `state ${open ? "open" : "closed"}` },
      open ? `Race open until ${formatRaceTime(p.closes)}` : `Closed ${formatRaceTime(p.closes)}`),
    el("a", { class: "strava-link", href: p.strava_url, target: "_blank", rel: "noopener" }, "View on Strava"),
    stravaAttribution(),
  );
}

// Strava API Brand Guidelines (developers.strava.com/guidelines, last revised 2025-09-29):
//  - interoperability must be referred to as "Powered by Strava" (official logo, unmodified)
//  - the logo must not be more prominent than our own name/logo
//  - links back to Strava data must read "View on Strava", styled bold/underline/#FC5200
function stravaAttribution() {
  return el("p", { class: "strava-attr" },
    el("img", { src: "assets/strava/powered-by-strava-orange.svg", alt: "Powered by Strava", width: "138", height: "14" }));
}

function openPopup(feature, lngLat) {
  popup?.remove();
  popup = new maplibregl.Popup({ maxWidth: "280px", focusAfterOpen: false })
    .setLngLat(lngLat)
    .setDOMContent(popupContent(feature.properties))
    .addTo(map);
}

// --- status banner --------------------------------------------------------
const statusEl = document.getElementById("status");

function renderStatus() {
  const open = withStatus().features.find((f) => f.properties.status === "open");
  statusEl.hidden = false;
  statusEl.replaceChildren();
  if (open) {
    const p = open.properties;
    statusEl.dataset.state = "open";
    statusEl.append(el("span", { class: "dot", "aria-hidden": "true" }),
      `Week ${p.week} is open · closes ${formatRaceTime(p.closes)}`);
    statusEl.onclick = () => {
      const coords = open.geometry.coordinates;
      const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
      map.fitBounds(bounds, { padding: { top: 110, bottom: 60, left: 40, right: 40 }, maxZoom: 15 });
      const mid = coords[Math.floor(coords.length / 2)];
      map.once("moveend", () => openPopup(open, { lng: mid[0], lat: mid[1] }));
    };
  } else {
    statusEl.dataset.state = "none";
    statusEl.textContent = `No race open right now · next segment drops ${nextDropLabel(now())} at 11:59 PM`;
    statusEl.onclick = null;
  }
}
