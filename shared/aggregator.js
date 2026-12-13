import { PlaybackMode } from "./normalizer.js";

export const RecapPeriod = Object.freeze({
  TODAY: "TODAY",
  WEEK: "WEEK",
  MONTH: "MONTH",
  YEAR: "YEAR",
  ALL_TIME: "ALL_TIME"
});

export function periodStartEpochMs(period, nowEpochMs = Date.now()) {
  const d = new Date(nowEpochMs);
  switch (period) {
    case RecapPeriod.TODAY:
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    case RecapPeriod.WEEK:
      d.setDate(d.getDate() - 6);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    case RecapPeriod.MONTH:
      d.setDate(1);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    case RecapPeriod.YEAR:
      d.setMonth(0, 1);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    case RecapPeriod.ALL_TIME:
    default:
      return 0;
  }
}

export function buildSnapshot({
  period = RecapPeriod.TODAY,
  sessions = [],
  modeFilter = null,
  nowEpochMs = Date.now()
}) {
  const sinceMs = periodStartEpochMs(period, nowEpochMs);
  const inPeriod = sessions
    .filter((s) => s.startedAtEpochMs >= sinceMs)
    .sort((a, b) => b.startedAtEpochMs - a.startedAtEpochMs);

  let totalDurationMs = 0;
  let songDurationMs = 0;
  let videoDurationMs = 0;
  let unknownDurationMs = 0;

  for (const s of inPeriod) {
    totalDurationMs += s.durationMs;
    if (s.mode === PlaybackMode.SONG) songDurationMs += s.durationMs;
    else if (s.mode === PlaybackMode.VIDEO) videoDurationMs += s.durationMs;
    else unknownDurationMs += s.durationMs;
  }

  const filtered = modeFilter
    ? inPeriod.filter((s) => s.mode === modeFilter)
    : inPeriod;

  const trackGroups = new Map();
  for (const s of filtered) {
    const group = trackGroups.get(s.canonicalKey);
    if (group) group.push(s);
    else trackGroups.set(s.canonicalKey, [s]);
  }

  const topTracks = [];
  for (const [key, list] of trackGroups.entries()) {
    const latest = list[0];
    let trackTotal = 0;
    let trackSong = 0;
    let trackVideo = 0;
    for (const s of list) {
      trackTotal += s.durationMs;
      if (s.mode === PlaybackMode.SONG) trackSong += s.durationMs;
      else if (s.mode === PlaybackMode.VIDEO) trackVideo += s.durationMs;
    }
    topTracks.push({
      canonicalKey: key,
      title: latest.normalizedTitle,
      artist: latest.normalizedArtist,
      totalDurationMs: trackTotal,
      songDurationMs: trackSong,
      videoDurationMs: trackVideo,
      playCount: list.length
    });
  }

  topTracks.sort((a, b) => {
    if (b.playCount !== a.playCount) return b.playCount - a.playCount;
    return b.totalDurationMs - a.totalDurationMs;
  });

  const artistGroups = new Map();
  for (const s of filtered) {
    const k = s.normalizedArtist.toLowerCase();
    const group = artistGroups.get(k);
    if (group) group.push(s);
    else artistGroups.set(k, [s]);
  }

  const topArtists = [];
  for (const list of artistGroups.values()) {
    let artistTotal = 0;
    let artistSong = 0;
    let artistVideo = 0;
    const uniqueTrackKeys = new Set();
    for (const s of list) {
      artistTotal += s.durationMs;
      if (s.mode === PlaybackMode.SONG) artistSong += s.durationMs;
      else if (s.mode === PlaybackMode.VIDEO) artistVideo += s.durationMs;
      uniqueTrackKeys.add(s.canonicalKey);
    }
    topArtists.push({
      artist: list[0].normalizedArtist,
      totalDurationMs: artistTotal,
      songDurationMs: artistSong,
      videoDurationMs: artistVideo,
      playCount: list.length,
      trackCount: uniqueTrackKeys.size
    });
  }

  topArtists.sort((a, b) => {
    if (b.playCount !== a.playCount) return b.playCount - a.playCount;
    return b.totalDurationMs - a.totalDurationMs;
  });

  return {
    period,
    totalDurationMs,
    songDurationMs,
    videoDurationMs,
    unknownDurationMs,
    totalPlays: filtered.length,
    uniqueTracks: trackGroups.size,
    topTracks: topTracks.slice(0, 50),
    topArtists: topArtists.slice(0, 30),
    recentSessions: filtered.slice(0, 50)
  };
}

export function computeLivePeriodDurationMs(snapshot, liveState, modeFilter, nowEpochMs = Date.now()) {
  let baseMs = snapshot.totalDurationMs;
  if (modeFilter === PlaybackMode.SONG) baseMs = snapshot.songDurationMs;
  else if (modeFilter === PlaybackMode.VIDEO) baseMs = snapshot.videoDurationMs;
  else if (modeFilter === PlaybackMode.UNKNOWN) baseMs = snapshot.unknownDurationMs;

  const matchesFilter = !modeFilter || (liveState && liveState.mode === modeFilter);
  const unsaved =
    matchesFilter && liveState && liveState.isPlaying && liveState.activeSegmentStartEpochMs != null
      ? Math.max(0, nowEpochMs - liveState.activeSegmentStartEpochMs)
      : 0;
  return baseMs + unsaved;
}

export function computeLiveModeDurationMs(savedMs, targetMode, liveState, nowEpochMs = Date.now()) {
  const unsaved =
    liveState &&
    liveState.isPlaying &&
    liveState.mode === targetMode &&
    liveState.activeSegmentStartEpochMs != null
      ? Math.max(0, nowEpochMs - liveState.activeSegmentStartEpochMs)
      : 0;
  return savedMs + unsaved;
}

export function msUntilNextMinute(totalMs) {
  const remainder = totalMs % 60_000;
  return Math.max(250, Math.min(60_000, 60_000 - remainder));
}
