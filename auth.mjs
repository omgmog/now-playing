// One-time helper: signs you in to Spotify and prints the refresh token for .env.
// Run with: node --env-file=.env auth.mjs
import http from "node:http";
import crypto from "node:crypto";

const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error("Put SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .env first.");
  process.exit(1);
}

const PORT = 8888;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`; // add exactly this under Redirect URIs in the Spotify dashboard
const state = crypto.randomBytes(8).toString("hex");
const authorizeUrl =
  "https://accounts.spotify.com/authorize?" +
  new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    scope: "user-read-currently-playing user-read-recently-played",
    redirect_uri: REDIRECT,
    state,
  });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, REDIRECT);
  if (url.pathname !== "/callback") return res.writeHead(404).end();
  const code = url.searchParams.get("code");
  if (url.searchParams.get("state") !== state || !code) {
    return res.writeHead(400, { "Content-Type": "text/plain" }).end("Sign-in was cancelled or the state didn't match. Run auth.mjs again.");
  }
  try {
    const r = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT }),
    });
    const json = await r.json();
    if (!r.ok || !json.refresh_token) throw new Error(JSON.stringify(json));
    res.writeHead(200, { "Content-Type": "text/plain" }).end("Done. Copy the token from your terminal and close this tab.");
    console.log("\nAdd this to .env:\n\nSPOTIFY_REFRESH_TOKEN=" + json.refresh_token + "\n");
  } catch (e) {
    res.writeHead(500, { "Content-Type": "text/plain" }).end("Spotify refused the code. See the terminal.");
    console.error("Token exchange failed:", e.message);
  }
  server.close();
});

server.listen(PORT, "127.0.0.1", () => console.log("Open this URL in your browser and approve access:\n\n" + authorizeUrl + "\n"));
