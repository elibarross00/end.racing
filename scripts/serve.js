// Local preview of dist/ with HTTP range support (PMTiles needs range requests).
// Usage: npm run build && npm run serve   ->  http://localhost:8080/map/
import { createServer } from "node:http";
import { createReadStream, statSync, existsSync } from "node:fs";
import { join, normalize, extname } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
// tools/preview.js sets this to show a private draft. The server then only answers this computer.
const SEGMENTS_FILE = process.env.SEGMENTS_FILE;
const PORT = Number(process.env.PORT) || 8080;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".geojson": "application/geo+json",
  ".png": "image/png", ".svg": "image/svg+xml", ".pbf": "application/x-protobuf",
  ".pmtiles": "application/octet-stream", ".txt": "text/plain",
};

createServer((req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = join(DIST, path);
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  if (SEGMENTS_FILE && file === join(DIST, "data", "segments.geojson")) file = SEGMENTS_FILE;
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) return res.writeHead(404).end("Not found");

  const size = statSync(file).size;
  const headers = { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Accept-Ranges": "bytes" };
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? "");
  if (m) {
    const start = m[1] ? +m[1] : size - +m[2];
    const end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
    if (start >= size || start > end) return res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Length": size });
  createReadStream(file).pipe(res);
}).listen(PORT, SEGMENTS_FILE ? "localhost" : undefined, () => console.log(`Serving dist/ at http://localhost:${PORT}/map/`));
