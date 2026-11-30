// Run with: node test.mjs
import assert from "node:assert/strict";
import { fromTrack, buildResponse } from "./shape.mjs";

const spotifyTrack = (name) => ({
  name,
  artists: [{ name: "A" }, { name: "B" }],
  album: { name: "Album" },
  external_urls: { spotify: `https://open.spotify.com/track/${name}` },
});
const play = (name, at) => fromTrack(spotifyTrack(name), at);
const plays = [play("one", 300), play("two", 200), play("three", 100), play("four", 50)];

assert.equal(fromTrack(spotifyTrack("x")).artist, "A, B");

// Nothing playing: the latest play leads and the next two follow
let r = buildResponse({ now: null, plays, updatedAt: "t" });
assert.deepEqual([r.track, r.now_playing, r.played_at], ["one", false, 300]);
assert.deepEqual(r.previous.map((p) => p.track), ["two", "three"]);

// Playing: it leads with no played_at, and the latest play is first in previous
r = buildResponse({ now: fromTrack(spotifyTrack("live")), plays, updatedAt: "t" });
assert.deepEqual([r.track, r.now_playing, r.played_at], ["live", true, null]);
assert.deepEqual(r.previous.map((p) => p.track), ["one", "two"]);

// Spotify already lists the playing track as played: no duplicate
r = buildResponse({ now: fromTrack(spotifyTrack("one")), plays, updatedAt: "t" });
assert.deepEqual(r.previous.map((p) => p.track), ["two", "three"]);

// No data at all
assert.equal(buildResponse({ now: null, plays: [], updatedAt: null }), null);
console.log("ok");
