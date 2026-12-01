# now-playing

A tiny service that watches your Spotify account and serves what you're playing as JSON, so a static site (a `/now` page, say) can show it without a third party in between.

It's one Node script with no dependencies or database. It runs on any VPS with Node 20.6 or newer, listens on localhost, and expects your web server in front of it. It works across every device you play on, because it follows your account, not a device.

It serves one thing, `GET /recent.json`:

```json
{
  "track": "Song title",
  "artist": "Artist, Other Artist",
  "album": "Album",
  "url": "https://open.spotify.com/track/...",
  "played_at": 1764000000,
  "now_playing": false,
  "previous": [{ "track": "...", "artist": "...", "album": "...", "url": "...", "played_at": 1763999000 }],
  "updated_at": "2026-11-28T12:00:00.000Z"
}
```

`now_playing` is true while something is playing, and `played_at` is then `null`. `updated_at` is the last time Spotify answered, so a consumer can tell when the data has gone stale. It returns 503 until it has seen a play.

The endpoint is public. Anyone with the URL can see what you've been listening to, which is the point, but be sure you want that.

## What you need

- A Spotify account **with Premium**. Spotify requires the owner of a developer app to have it, and the app stops working if Premium lapses.
- Node 20.6 or newer on the server (`node -v`).

There's no SDK. It calls `GET /v1/me/player/currently-playing` and `GET /v1/me/player/recently-played` on the Spotify Web API with Node's built-in `fetch`, plus the accounts service for sign-in and token refresh. It asks for two scopes, `user-read-currently-playing` and `user-read-recently-played`.

Spotify sets a few limits. It leaves out plays shorter than about 30 seconds and anything played in a private session, and it only keeps your last 50 plays. A new developer app can have up to five users, which is plenty for one account.

## 1. Create a Spotify app

1. Go to the [Spotify developer dashboard](https://developer.spotify.com/dashboard) and create an app.
2. If it asks which APIs the app will use, tick **Web API**. The playback SDKs and Ads API aren't needed.
3. Add `http://127.0.0.1:8888/callback` as a redirect URI, exactly as written.
4. Copy the client ID and client secret.

## 2. Get a refresh token

This is a one-off step, and it's easiest on your own computer.

```sh
git clone <this repo> && cd now-playing
cp .env.example .env        # fill in SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET
node --env-file=.env auth.mjs
```

The three variable names in `.env` are `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` and `SPOTIFY_REFRESH_TOKEN`. Leave the last one blank for now.

The scripts only read the process environment, so a plain `node auth.mjs` won't see `.env`. Load it with `--env-file=.env` as above, or use `npm run auth` (and `npm start` for the server), which do that for you.

Open the URL it prints, approve access, and copy the `SPOTIFY_REFRESH_TOKEN=...` line it prints into `.env`.

To do this on the server instead, run `ssh -L 8888:127.0.0.1:8888 you@your-server` first and open the URL in the browser on your own computer.

## 3. Try it

```sh
node --env-file=.env server.mjs
curl http://127.0.0.1:8787/recent.json
```

## 4. Install on Ubuntu with systemd

```sh
sudo mkdir -p /opt/now-playing
sudo cp server.mjs shape.mjs now-playing.service /opt/now-playing/
sudo cp .env /opt/now-playing/.env
sudo chmod 600 /opt/now-playing/.env
sudo cp now-playing.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now now-playing
journalctl -u now-playing -f
```

The unit runs as a throwaway user and keeps its saved state in `/var/lib/now-playing`. If your Node isn't at `/usr/bin/node`, change `ExecStart` (`which node`). Ubuntu's own `nodejs` package is often too old, so install a current one from [NodeSource](https://github.com/nodesource/distributions) or similar.

## 5. Put Apache in front

Use a subdomain with a certificate (certbot works), for example `nowplaying.example.com`.

```sh
sudo a2enmod proxy proxy_http
```

Inside that site's `<VirtualHost *:443>`:

```apache
ProxyPreserveHost On
ProxyPass        /recent.json http://127.0.0.1:8787/recent.json
ProxyPassReverse /recent.json http://127.0.0.1:8787/recent.json
```

Then check the config and reload Apache:

```sh
sudo apachectl configtest && sudo systemctl reload apache2
```

Only that one path is passed through, so everything else on that subdomain gets Apache's normal 404. Leave `HOST` on `127.0.0.1` so Apache is the only way in.

Then open `https://nowplaying.example.com/recent.json`.

## 6. Use it

Fetch it at build time, and keep your last good copy as a fallback if the fetch fails:

```sh
curl -fsS https://nowplaying.example.com/recent.json -o _data/now/spotify.json
```

If the domain is behind Cloudflare, requests from a GitHub Actions runner may get a challenge page instead of the JSON. Send a recognisable `User-Agent`, check the status, and only replace your data file on a 200, so a challenge page can't overwrite it:

```sh
code=$(curl -sS --max-time 20 --retry 2 --retry-delay 3 \
  -A "my-site-build/1.0 (+https://example.com)" \
  -o /tmp/recent.json -w '%{http_code}' \
  https://nowplaying.example.com/recent.json)
echo "HTTP $code"
[ "$code" = "200" ] && mv /tmp/recent.json _data/now/spotify.json
```

If it still gets challenged, add a Cloudflare rule that skips the challenge for that user agent or path.

Or fetch it in the browser. `ALLOW_ORIGIN` defaults to `*`, so cross-origin requests work. Set it to your site's origin to tighten that.

## Settings

All optional, set in `.env`:

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `8787` | |
| `HOST` | `127.0.0.1` | Leave on localhost behind a web server |
| `POLL_SECONDS` | `120` | How often it asks Spotify what's playing. It only asks for recent plays when the track changes |
| `PREVIOUS` | `2` | How many earlier tracks to include |
| `ALLOW_ORIGIN` | `*` | Value of `Access-Control-Allow-Origin` |
| `DATA_DIR` | `./data` | Where it keeps `state.json` |

## If it stops working

- `journalctl -u now-playing` shows what Spotify said.
- "token refresh failed: 400" means the refresh token was revoked. Run `auth.mjs` again and update `.env`. If you re-authorise, the new token in `.env` replaces the one saved in `state.json`.
- Rate limiting (429) is handled by backing off for as long as Spotify asks.

## Tests

`node test.mjs` checks how plays are turned into the JSON.
