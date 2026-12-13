import { PlaybackMode, detectMode, normalizeTrack } from "./normalizer.js";

export const DEFAULT_MIN_SESSION_MS = 5_000;
export const DEFAULT_MAX_SEGMENT_MS = 4 * 60 * 60 * 1000;

export function createInitialTabTrackerState() {
  return {
    currentTrack: null,
    isPlaying: false,
    segmentStartEpochMs: null,
    trackAccumulatedMs: 0,
    lastPlaybackPositionMs: -1,
    activeSessionRecordId: null
  };
}

export function buildLiveStateFromTracker(state) {
  if (!state || !state.currentTrack) {
    return {
      isPlaying: false,
      title: "",
      artist: "",
      album: "",
      mode: PlaybackMode.UNKNOWN,
      activeSegmentStartEpochMs: null,
      trackAccumulatedMs: 0
    };
  }
  const norm = normalizeTrack(
    state.currentTrack.rawTitle,
    state.currentTrack.rawArtist,
    state.currentTrack.rawAlbum
  );
  return {
    isPlaying: Boolean(state.isPlaying),
    title: norm.normalizedTitle,
    artist: norm.normalizedArtist,
    album: state.currentTrack.rawAlbum || "",
    mode: state.currentTrack.mode || PlaybackMode.UNKNOWN,
    activeSegmentStartEpochMs: state.isPlaying ? state.segmentStartEpochMs : null,
    trackAccumulatedMs: state.trackAccumulatedMs || 0
  };
}

export async function applyPlaybackUpdate(
  state,
  {
    track,
    playing,
    nowEpochMs = Date.now(),
    playbackPositionMs = -1,
    minSessionDurationMs = DEFAULT_MIN_SESSION_MS,
    maxSegmentDurationMs = DEFAULT_MAX_SEGMENT_MS
  },
  recorder
) {
  const next = { ...(state || createInitialTabTrackerState()) };

  if (!track || !track.rawTitle || !track.rawTitle.trim()) {
    return applySessionEnded(
      next,
      { nowEpochMs, minSessionDurationMs, maxSegmentDurationMs },
      recorder
    );
  }

  const resolvedIncomingMode = detectMode({
    explicitMode: track.explicitMode || track.mode || PlaybackMode.UNKNOWN,
    artworkWidth: track.artworkWidth || 0,
    artworkHeight: track.artworkHeight || 0,
    rawTitle: track.rawTitle,
    rawArtist: track.rawArtist || "",
    rawAlbum: track.rawAlbum || ""
  });

  const incomingNorm = normalizeTrack(track.rawTitle, track.rawArtist || "", track.rawAlbum || "");
  const previousTrack = next.currentTrack;
  const previousNorm = previousTrack
    ? normalizeTrack(previousTrack.rawTitle, previousTrack.rawArtist || "", previousTrack.rawAlbum || "")
    : null;

  if (!previousNorm || previousNorm.canonicalKey !== incomingNorm.canonicalKey) {
    await flushActiveSegment(
      next,
      { nowEpochMs, minSessionDurationMs, maxSegmentDurationMs },
      recorder
    );
    next.currentTrack = {
      rawTitle: track.rawTitle,
      rawArtist: track.rawArtist || "",
      rawAlbum: track.rawAlbum || "",
      mode: resolvedIncomingMode
    };
    next.trackAccumulatedMs = 0;
    next.activeSessionRecordId = null;
    next.lastPlaybackPositionMs = playbackPositionMs;
    next.isPlaying = Boolean(playing);
    next.segmentStartEpochMs = playing ? nowEpochMs : null;
    return next;
  }

  const finalMode =
    resolvedIncomingMode !== PlaybackMode.UNKNOWN
      ? resolvedIncomingMode
      : previousTrack.mode || PlaybackMode.UNKNOWN;

  next.currentTrack = {
    rawTitle: track.rawTitle,
    rawArtist: track.rawArtist || "",
    rawAlbum: track.rawAlbum || "",
    mode: finalMode
  };

  const loopedToStart =
    next.isPlaying &&
    playing &&
    next.lastPlaybackPositionMs >= 20_000 &&
    playbackPositionMs >= 0 &&
    playbackPositionMs <= 5_000;

  if (loopedToStart) {
    await flushActiveSegment(
      next,
      { nowEpochMs, minSessionDurationMs, maxSegmentDurationMs },
      recorder
    );
    next.trackAccumulatedMs = 0;
    next.activeSessionRecordId = null;
    next.segmentStartEpochMs = nowEpochMs;
  } else if (next.isPlaying && !playing) {
    await flushActiveSegment(
      next,
      { nowEpochMs, minSessionDurationMs, maxSegmentDurationMs },
      recorder
    );
    next.isPlaying = false;
    next.segmentStartEpochMs = null;
  } else if (!next.isPlaying && playing) {
    next.isPlaying = true;
    next.segmentStartEpochMs = nowEpochMs;
  }

  if (playbackPositionMs >= 0) {
    next.lastPlaybackPositionMs = playbackPositionMs;
  }

  return next;
}

export async function applySessionEnded(
  state,
  {
    nowEpochMs = Date.now(),
    minSessionDurationMs = DEFAULT_MIN_SESSION_MS,
    maxSegmentDurationMs = DEFAULT_MAX_SEGMENT_MS
  },
  recorder
) {
  const next = { ...(state || createInitialTabTrackerState()) };
  await flushActiveSegment(
    next,
    { nowEpochMs, minSessionDurationMs, maxSegmentDurationMs },
    recorder
  );
  next.currentTrack = null;
  next.isPlaying = false;
  next.segmentStartEpochMs = null;
  next.trackAccumulatedMs = 0;
  next.activeSessionRecordId = null;
  next.lastPlaybackPositionMs = -1;
  return next;
}

async function flushActiveSegment(
  state,
  { nowEpochMs, minSessionDurationMs, maxSegmentDurationMs },
  recorder
) {
  if (!state.currentTrack || !state.isPlaying || state.segmentStartEpochMs == null) {
    return;
  }

  const rawElapsed = Math.max(0, nowEpochMs - state.segmentStartEpochMs);
  const clampedDuration = Math.min(rawElapsed, maxSegmentDurationMs);

  if (clampedDuration >= minSessionDurationMs) {
    const norm = normalizeTrack(
      state.currentTrack.rawTitle,
      state.currentTrack.rawArtist || "",
      state.currentTrack.rawAlbum || ""
    );
    const endedAt = Math.max(state.segmentStartEpochMs, nowEpochMs);
    state.trackAccumulatedMs = (state.trackAccumulatedMs || 0) + clampedDuration;

    if (state.activeSessionRecordId != null) {
      await recorder.appendContinuation(
        state.activeSessionRecordId,
        clampedDuration,
        endedAt,
        state.currentTrack.mode || PlaybackMode.UNKNOWN
      );
    } else {
      const createdId = await recorder.recordNew({
        canonicalKey: norm.canonicalKey,
        normalizedTitle: norm.normalizedTitle,
        normalizedArtist: norm.normalizedArtist,
        rawTitle: norm.rawTitle,
        rawArtist: norm.rawArtist,
        rawAlbum: norm.rawAlbum,
        mode: state.currentTrack.mode || PlaybackMode.UNKNOWN,
        startedAtEpochMs: state.segmentStartEpochMs,
        endedAtEpochMs: endedAt,
        durationMs: clampedDuration
      });
      state.activeSessionRecordId = createdId;
    }
  }

  state.segmentStartEpochMs = null;
}
