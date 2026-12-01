// Polls Spotify for what you're playing and serves it as JSON at /recent.json.
// No dependencies, Node 20.6 or newer. Configuration is all environment variables, see .env.example.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fromTrack, buildResponse } from "./shape.mjs";

const env = process.env;
const need = (k) => env[k] || (console.error(`Missing ${k}, see .env.example`), process.exit(1));
const CLIENT_ID = need("SPOTIFY_CLIENT_ID");
const CLIENT_SECRET = need("SPOTIFY_CLIENT_SECRET");
const ENV_TOKEN = need("SPOTIFY_REFRESH_TOKEN");
const PORT = +env.PORT || 8787;
const HOST = env.HOST || "127.0.0.1";
const POLL_MS = (+env.POLL_SECONDS || 120) * 1000;
const PREVIOUS = env.PREVIOUS ? +env.PREVIOUS : 2;
const ALLOW_ORIGIN = env.ALLOW_ORIGIN || "*";
const DATA_DIR = env.DATA_DIR || "./data";
const STATE_FILE = path.join(DATA_DIR, "state.json");

// What was last seen, kept on disk so a restart or a Spotify outage still has something to serve.
let state = { auth: null, now: null, plays: [], updated_at: null };
try {
  state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) };
} catch {}
function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE + ".tmp", JSON.stringify(state));
  fs.renameSync(STATE_FILE + ".tmp", STATE_FILE);
}

let access = null;
let accessExpires = 0;
let pausedUntil = 0;

async function accessToken() {
  if (access && Date.now() < accessExpires) return access;
  // Spotify may hand back a new refresh token, which we keep. A different one in .env wins over the saved one.
  if (state.auth?.env !== ENV_TOKEN) state.auth = { env: ENV_TOKEN, token: ENV_TOKEN };
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: state.auth.token }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`token refresh failed: ${res.status} (400 usually means the refresh token was revoked, run auth.mjs again)`);
  const json = await res.json();
  access = json.access_token;
  accessExpires = Date.now() + (json.expires_in - 60) * 1000;
  if (json.refresh_token && json.refresh_token !== state.auth.token) {
    state.auth.token = json.refresh_token;
    save();
  }
  return access;
}

async function spotify(p) {
  const res = await fetch("https://api.spotify.com/v1" + p, {
    headers: { Authorization: "Bearer " + (await accessToken()) },
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 204) return null; // nothing playing
  if (res.status === 429) {
    const wait = +res.headers.get("retry-after") || 30;
    pausedUntil = Date.now() + wait * 1000;
    throw new Error(`rate limited, backing off ${wait}s (until ${new Date(pausedUntil).toISOString()})`);
  }
  if (res.status === 401) access = null; // get a fresh token next time
  if (!res.ok) throw new Error(`${p} returned ${res.status}`);
  return res.json();
}

let seenId; // track id from the last poll; undefined until the first one

async function poll() {
  if (Date.now() < pausedUntil) return;
  try {
    const current = await spotify("/me/player/currently-playing");
    const playing = current?.is_playing && current.currently_playing_type === "track" && current.item;
    const id = playing ? current.item.id : null;
    // Plays only show up in recently-played once they finish, so only ask for it when the current track changes.
    if (id !== seenId) {
      const recent = await spotify("/me/player/recently-played?limit=50");
      state.plays = (recent?.items ?? []).map((i) => fromTrack(i.track, Math.floor(Date.parse(i.played_at) / 1000)));
    }
    seenId = id;
    state.now = playing ? fromTrack(current.item) : null;
    state.updated_at = new Date().toISOString();
    save();
  } catch (e) {
    console.error(new Date().toISOString(), e.message);
  }
}

http
  .createServer((req, res) => {
    if (new URL(req.url, "http://localhost").pathname !== "/recent.json") return res.writeHead(404).end();
    const body = buildResponse({ now: state.now, plays: state.plays, previous: PREVIOUS, updatedAt: state.updated_at });
    res.writeHead(body ? 200 : 503, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": ALLOW_ORIGIN,
      "Cache-Control": "public, max-age=30",
    });
    res.end(JSON.stringify(body ?? { error: "no plays yet" }));
  })
  .listen(PORT, HOST, () => console.log(`Serving http://${HOST}:${PORT}/recent.json, polling every ${POLL_MS / 1000}s`));

poll();
setInterval(poll, POLL_MS);
