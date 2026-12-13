import test from "node:test";
import assert from "node:assert/strict";

import { PlaybackMode, detectMode, normalizeTrack } from "../shared/normalizer.js";
import {
  RecapPeriod,
  buildSnapshot,
  computeLivePeriodDurationMs,
  msUntilNextMinute
} from "../shared/aggregator.js";
import {
  applyPlaybackUpdate,
  applySessionEnded,
  createInitialTabTrackerState
} from "../shared/tracker.js";

function createInMemoryRecorder() {
  const entries = [];
  let nextId = 1;
  return {
    entries,
    async recordNew(session) {
      const id = nextId++;
      entries.push({ ...session, id });
      return id;
    },
    async appendContinuation(sessionId, additionalDurationMs, endedAtEpochMs, mode) {
      const idx = entries.findIndex((e) => e.id === sessionId);
      if (idx >= 0) {
        const existing = entries[idx];
        entries[idx] = {
          ...existing,
          durationMs: existing.durationMs + additionalDurationMs,
          endedAtEpochMs,
          mode: mode && mode !== PlaybackMode.UNKNOWN ? mode : existing.mode
        };
      }
    }
  };
}

test("normalizes and unifies Song Mode and Video Mode tracks", () => {
  const song = normalizeTrack("Blinding Lights", "The Weeknd - Topic", "After Hours");
  const video = normalizeTrack(
    "The Weeknd - Blinding Lights (Official Video) [4K]",
    "The Weeknd",
    ""
  );

  assert.equal(song.canonicalKey, video.canonicalKey);
  assert.equal(video.normalizedTitle, "Blinding Lights");
  assert.equal(video.normalizedArtist, "The Weeknd");

  const acoustic = normalizeTrack("Blinding Lights (Acoustic)", "The Weeknd");
  assert.notEqual(song.canonicalKey, acoustic.canonicalKey);
});

test("detectMode uses explicit toggle, aspect ratio, and metadata fallbacks", () => {
  assert.equal(detectMode({ explicitMode: PlaybackMode.VIDEO, rawTitle: "Song" }), PlaybackMode.VIDEO);
  assert.equal(detectMode({ artworkWidth: 1280, artworkHeight: 720, rawTitle: "Song" }), PlaybackMode.VIDEO);
  assert.equal(detectMode({ artworkWidth: 544, artworkHeight: 544, rawTitle: "Song" }), PlaybackMode.SONG);
  assert.equal(detectMode({ rawTitle: "Song (Official Music Video)" }), PlaybackMode.VIDEO);
  assert.equal(detectMode({ rawTitle: "Song", rawArtist: "Artist - Topic" }), PlaybackMode.SONG);
});

test("same-session pause and resume merges into one entry while closing tab/reopening creates a new entry", async () => {
  const recorder = createInMemoryRecorder();
  let state = createInitialTabTrackerState();
  const track = { rawTitle: "Night Changes", rawArtist: "One Direction", explicitMode: PlaybackMode.SONG };

  state = await applyPlaybackUpdate(state, { track, playing: true, nowEpochMs: 0, playbackPositionMs: 0 }, recorder);
  state = await applyPlaybackUpdate(state, { track, playing: false, nowEpochMs: 60_000, playbackPositionMs: 60_000 }, recorder);
  state = await applyPlaybackUpdate(state, { track, playing: true, nowEpochMs: 90_000, playbackPositionMs: 60_000 }, recorder);
  state = await applyPlaybackUpdate(state, { track, playing: false, nowEpochMs: 150_000, playbackPositionMs: 120_000 }, recorder);

  assert.equal(recorder.entries.length, 1);
  assert.equal(recorder.entries[0].durationMs, 120_000);

  // Close tab mid-session / reopen YT Music later
  state = await applySessionEnded(state, { nowEpochMs: 155_000 }, recorder);
  state = await applyPlaybackUpdate(state, { track, playing: true, nowEpochMs: 200_000, playbackPositionMs: 120_000 }, recorder);
  state = await applyPlaybackUpdate(state, { track, playing: false, nowEpochMs: 250_000, playbackPositionMs: 170_000 }, recorder);

  assert.equal(recorder.entries.length, 2);
  assert.equal(recorder.entries[1].durationMs, 50_000);
});

test("mid-song tab close flushes partial minutes and ignores <5s skips", async () => {
  const recorder = createInMemoryRecorder();
  let state = createInitialTabTrackerState();
  const track = { rawTitle: "Starboy", rawArtist: "The Weeknd", explicitMode: PlaybackMode.VIDEO };

  state = await applyPlaybackUpdate(state, { track, playing: true, nowEpochMs: 10_000 }, recorder);
  state = await applySessionEnded(state, { nowEpochMs: 100_000 }, recorder);

  assert.equal(recorder.entries.length, 1);
  assert.equal(recorder.entries[0].durationMs, 90_000);
  assert.equal(recorder.entries[0].mode, PlaybackMode.VIDEO);

  // < 5s skip ignored
  state = await applyPlaybackUpdate(state, { track, playing: true, nowEpochMs: 200_000 }, recorder);
  state = await applySessionEnded(state, { nowEpochMs: 203_000 }, recorder);
  assert.equal(recorder.entries.length, 1);
});

test("loop restart creates a new play entry", async () => {
  const recorder = createInMemoryRecorder();
  let state = createInitialTabTrackerState();
  const track = { rawTitle: "Kesariya", rawArtist: "Arijit Singh", explicitMode: PlaybackMode.SONG };

  state = await applyPlaybackUpdate(state, { track, playing: true, nowEpochMs: 0, playbackPositionMs: 0 }, recorder);
  state = await applyPlaybackUpdate(state, { track, playing: true, nowEpochMs: 180_000, playbackPositionMs: 180_000 }, recorder);
  state = await applyPlaybackUpdate(state, { track, playing: true, nowEpochMs: 210_000, playbackPositionMs: 1_000 }, recorder);
  await applySessionEnded(state, { nowEpochMs: 270_000 }, recorder);

  assert.equal(recorder.entries.length, 2);
  assert.equal(recorder.entries[0].durationMs, 210_000);
  assert.equal(recorder.entries[1].durationMs, 60_000);
});

test("top tracks rank by play count descending even if another song has more minutes", () => {
  const sessions = [
    { id: 1, canonicalKey: "long|b", normalizedTitle: "Long Epic", normalizedArtist: "B", mode: PlaybackMode.SONG, startedAtEpochMs: 100, durationMs: 600_000 },
    { id: 2, canonicalKey: "short|a", normalizedTitle: "Short Hit", normalizedArtist: "A", mode: PlaybackMode.SONG, startedAtEpochMs: 200, durationMs: 120_000 },
    { id: 3, canonicalKey: "short|a", normalizedTitle: "Short Hit", normalizedArtist: "A", mode: PlaybackMode.VIDEO, startedAtEpochMs: 300, durationMs: 120_000 },
    { id: 4, canonicalKey: "short|a", normalizedTitle: "Short Hit", normalizedArtist: "A", mode: PlaybackMode.SONG, startedAtEpochMs: 400, durationMs: 120_000 }
  ];

  const snap = buildSnapshot({ period: RecapPeriod.ALL_TIME, sessions });
  assert.equal(snap.topTracks[0].title, "Short Hit");
  assert.equal(snap.topTracks[0].playCount, 3);
  assert.equal(snap.topTracks[1].title, "Long Epic");
  assert.equal(snap.topTracks[1].playCount, 1);

  const liveTotal = computeLivePeriodDurationMs(
    snap,
    { isPlaying: true, mode: PlaybackMode.VIDEO, activeSegmentStartEpochMs: 1_000 },
    PlaybackMode.VIDEO,
    61_000
  );
  assert.equal(liveTotal, 180_000);
  assert.equal(msUntilNextMinute(45_000), 15_000);
});
