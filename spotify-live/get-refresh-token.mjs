// One-time helper: logs in to Spotify and prints your refresh token.
// Run on your own computer:  node get-refresh-token.mjs
import http from "node:http";
import readline from "node:readline/promises";
import { randomBytes } from "node:crypto";

const REDIRECT = "http://127.0.0.1:8888/callback"; // add this EXACT text in the Spotify dashboard
const SCOPES = "user-read-currently-playing user-read-playback-state user-read-recently-played";

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const clientId = (await rl.question("Client ID: ")).trim();
const clientSecret = (await rl.question("Client Secret: ")).trim();
rl.close();

const state = randomBytes(8).toString("hex");
const authUrl = "https://accounts.spotify.com/authorize?" + new URLSearchParams({
  client_id: clientId, response_type: "code", redirect_uri: REDIRECT, scope: SCOPES, state,
});
console.log("\nOpen this link in your browser and click Agree:\n\n" + authUrl + "\n");

const code = await new Promise((resolve, reject) => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1:8888");
    if (u.pathname !== "/callback") { res.end("Waiting..."); return; }
    const ok = u.searchParams.get("state") === state && u.searchParams.get("code");
    res.end(ok ? "Done! You can close this tab and go back to the terminal." : "Something went wrong. Check the terminal.");
    server.close();
    ok ? resolve(u.searchParams.get("code")) : reject(new Error(u.searchParams.get("error") || "state mismatch"));
  }).listen(8888, "127.0.0.1");
});

const res = await fetch("https://accounts.spotify.com/api/token", {
  method: "POST",
  headers: {
    Authorization: "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64"),
    "Content-Type": "application/x-www-form-urlencoded",
  },
  body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT }),
});
const data = await res.json();
if (!res.ok) { console.error("Token request failed:", data); process.exit(1); }
console.log("\nYour refresh token (keep it secret, never commit it):\n\n" + data.refresh_token + "\n");
