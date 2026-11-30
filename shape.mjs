// Turns Spotify track objects into the JSON the /now page reads.

export const fromTrack = (t, playedAt = null) => ({
  track: t.name,
  artist: t.artists.map((a) => a.name).join(", "),
  album: t.album?.name ?? null,
  url: t.external_urls?.spotify ?? null,
  played_at: playedAt, // unix seconds; null while it is still playing
});

// now: the track playing right now, or null. plays: recent plays, newest first.
// The first track leads (the playing one if there is one), the rest go in `previous`.
export function buildResponse({ now, plays, previous = 2, updatedAt }) {
  // Spotify can list a track as played while it is still playing, so don't show it twice
  if (now && plays[0]?.url === now.url) plays = plays.slice(1);
  const [head, ...rest] = now ? [now, ...plays] : plays;
  if (!head) return null;
  return { ...head, now_playing: !!now, previous: rest.slice(0, previous), updated_at: updatedAt };
}
