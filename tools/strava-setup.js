#!/usr/bin/env node
// One-time Strava connection:  npm run strava:setup
// Asks for your app's Client ID and Client Secret, opens Strava so you can click Authorize, and
// writes .env in the repo root (gitignored). Only asks for the "read" scope. Never prints credentials.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { Writable } from "node:stream";
import { createInterface } from "node:readline/promises";
import { writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ENV_PATH = fileURLToPath(new URL("../.env", import.meta.url));
const PORT = 8721;
const REDIRECT = `http://localhost:${PORT}/`;
const die = (m) => { console.error(`\nError: ${m}`); process.exit(1); };

// What you type is echoed, except while `hidden` is on.
let hidden = false;
const output = new Writable({ write(chunk, enc, done) { if (!hidden) process.stdout.write(chunk, enc); done(); } });
const rl = createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY) });
async function ask(question, secret = false) {
  process.stdout.write(question);
  hidden = secret;
  const answer = (await rl.question("")).trim();
  hidden = false;
  if (secret) process.stdout.write("\n");
  return answer;
}

console.log(`
Connect End Racing to Strava (one time)

1. Open https://www.strava.com/settings/api and create an app if you don't have one.
   Authorization Callback Domain must be exactly:  localhost
2. Copy the Client ID and Client Secret from that page into here.
`);
if (existsSync(ENV_PATH) && !/^y(es)?$/i.test(await ask("You're already set up (.env exists). Replace it? [y/N] "))) {
  console.log("Nothing changed.");
  process.exit(0);
}
const clientId = await ask("Client ID: ");
if (!/^\d+$/.test(clientId)) die("the Client ID should be digits only.");
const clientSecret = await ask("Client Secret (stays hidden as you paste): ", true);
if (!/^[0-9a-f]{20,}$/i.test(clientSecret)) die("that doesn't look like a Client Secret. Copy it again from the Strava page.");
rl.close();

const state = randomBytes(16).toString("hex");
const authorizeUrl = `https://www.strava.com/oauth/authorize?${new URLSearchParams({
  client_id: clientId, response_type: "code", redirect_uri: REDIRECT, approval_prompt: "force", scope: "read", state,
})}`;

const code = await new Promise((resolve) => {
  const server = createServer((req, res) => {
    const url = new URL(req.url, REDIRECT);
    if (url.pathname !== "/" || url.searchParams.get("state") !== state) return res.writeHead(404).end();
    const got = url.searchParams.get("code");
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
    res.end(got ? "Done. Close this tab and go back to your terminal." : "Not connected. Go back to your terminal.");
    server.close();
    resolve(got);
  });
  server.on("error", (e) => die(`couldn't listen on port ${PORT} (${e.code}). Close whatever is using it and try again.`));
  server.listen(PORT, "localhost", () => {
    console.log(`\nOpening Strava. Click Authorize there. If no page opens, go to:\n\n${authorizeUrl}\n`);
    const [cmd, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", authorizeUrl]]
      : process.platform === "darwin" ? ["open", [authorizeUrl]] : ["xdg-open", [authorizeUrl]];
    spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  });
});
if (!code) die("access wasn't granted on Strava, so nothing was saved.");

const res = await fetch("https://www.strava.com/oauth/token", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, grant_type: "authorization_code" }),
});
if (!res.ok) die(`Strava rejected the connection (HTTP ${res.status}). Check the Client ID and Secret, then run this again.`);
const { refresh_token: refreshToken } = await res.json();
if (!refreshToken) die("Strava's reply had no refresh token.");

writeFileSync(ENV_PATH,
  `STRAVA_CLIENT_ID=${clientId}\nSTRAVA_CLIENT_SECRET=${clientSecret}\nSTRAVA_REFRESH_TOKEN=${refreshToken}\n`, { mode: 0o600 });
console.log("Connected. Your keys are saved in .env on this computer only.\n\nNow try:  npm run preview -- https://www.strava.com/segments/41899770\n");
process.exit(0);
