import {
  RecapPeriod,
  buildSnapshot,
  computeLiveModeDurationMs,
  computeLivePeriodDurationMs,
  msUntilNextMinute
} from "./shared/aggregator.js";
import { PlaybackMode } from "./shared/normalizer.js";

const SESSIONS_KEY = "truerecap_sessions";
const PERIOD_LABELS = {
  TODAY: "Today",
  WEEK: "7 Days",
  MONTH: "This Month",
  YEAR: "This Year",
  ALL_TIME: "All Time"
};

let selectedPeriod = RecapPeriod.TODAY;
let modeFilter = null;
let selectedTab = "TRACKS";
let sessions = [];
let liveState = {
  isPlaying: false,
  title: "",
  artist: "",
  mode: PlaybackMode.UNKNOWN,
  activeSegmentStartEpochMs: null,
  trackAccumulatedMs: 0
};
let minuteTimerId = null;

if (new URLSearchParams(window.location.search).get("full") === "1") {
  document.body.classList.add("full-page");
  document.getElementById("btn-full").classList.add("hidden");
}

function formatDurationMinutes(ms) {
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m` : `${secs}s`;
}

function formatPlayCount(count) {
  return count === 1 ? "1 play" : `${count} plays`;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function scheduleMinuteTick(snapshot) {
  if (minuteTimerId) {
    clearTimeout(minuteTimerId);
    minuteTimerId = null;
  }
  if (!liveState.isPlaying || liveState.activeSegmentStartEpochMs == null) return;

  const liveTotalMs = computeLivePeriodDurationMs(snapshot, liveState, modeFilter, Date.now());
  const waitMs = msUntilNextMinute(liveTotalMs);
  minuteTimerId = setTimeout(() => {
    render();
  }, waitMs);
}

function render() {
  const now = Date.now();
  const snapshot = buildSnapshot({
    period: selectedPeriod,
    sessions,
    modeFilter,
    nowEpochMs: now
  });

  const liveTotalMs = computeLivePeriodDurationMs(snapshot, liveState, modeFilter, now);
  const liveSongMs = computeLiveModeDurationMs(snapshot.songDurationMs, PlaybackMode.SONG, liveState, now);
  const liveVideoMs = computeLiveModeDurationMs(snapshot.videoDurationMs, PlaybackMode.VIDEO, liveState, now);

  // Header status badge
  const badge = document.getElementById("status-badge");
  const statusText = document.getElementById("status-text");
  if (liveState.isPlaying) {
    badge.className = "status-badge live";
    statusText.textContent = "Live";
  } else {
    badge.className = "status-badge idle";
    statusText.textContent = "Ready";
  }

  // Hero card
  document.getElementById("period-label").textContent = `${PERIOD_LABELS[selectedPeriod]} Listening`;
  document.getElementById("live-hint").classList.toggle("hidden", !liveState.isPlaying);

  const totalMins = Math.floor(liveTotalMs / 60_000);
  const hours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  document.getElementById("total-minutes").textContent = String(totalMins);
  const hoursEl = document.getElementById("hours-subtitle");
  if (hours > 0) {
    hoursEl.textContent = `(${hours}h ${remMins}m)`;
    hoursEl.classList.remove("hidden");
  } else {
    hoursEl.classList.add("hidden");
  }

  const modeTotal = Math.max(1, liveSongMs + liveVideoMs + snapshot.unknownDurationMs);
  document.getElementById("bar-song").style.width = `${(liveSongMs / modeTotal) * 100}%`;
  document.getElementById("bar-video").style.width = `${(liveVideoMs / modeTotal) * 100}%`;
  document.getElementById("bar-unknown").style.width = `${(snapshot.unknownDurationMs / modeTotal) * 100}%`;

  document.getElementById("song-mins").textContent = `${Math.floor(liveSongMs / 60_000)}m`;
  document.getElementById("video-mins").textContent = `${Math.floor(liveVideoMs / 60_000)}m`;
  document.getElementById("total-plays").textContent = String(snapshot.totalPlays);
  document.getElementById("unique-tracks").textContent = String(snapshot.uniqueTracks);

  // Now playing card
  const npCard = document.getElementById("now-playing-card");
  if (liveState.title) {
    npCard.classList.remove("hidden");
    const activeSegmentMs =
      liveState.isPlaying && liveState.activeSegmentStartEpochMs != null
        ? Math.max(0, now - liveState.activeSegmentStartEpochMs)
        : 0;
    const activeMins = Math.floor(((liveState.trackAccumulatedMs || 0) + activeSegmentMs) / 60_000);

    document.getElementById("np-icon").textContent = liveState.isPlaying ? "♫" : "⏸";
    document.getElementById("np-icon").style.color = liveState.isPlaying ? "var(--green)" : "var(--muted)";
    document.getElementById("np-title").textContent = liveState.title;
    document.getElementById("np-artist").textContent = liveState.artist;

    const npMode = document.getElementById("np-mode");
    const modeLower = (liveState.mode || "UNKNOWN").toLowerCase();
    npMode.className = `mode-pill ${modeLower}`;
    npMode.textContent =
      liveState.mode === PlaybackMode.SONG
        ? "Song"
        : liveState.mode === PlaybackMode.VIDEO
        ? "Video"
        : "Other";

    document.getElementById("np-elapsed").textContent = liveState.isPlaying
      ? `${activeMins}m playing`
      : `${activeMins}m paused`;
  } else {
    npCard.classList.add("hidden");
  }

  // List content
  const container = document.getElementById("list-container");
  if (selectedTab === "TRACKS") {
    if (snapshot.topTracks.length === 0) {
      container.innerHTML = emptyStateHtml();
    } else {
      container.innerHTML = snapshot.topTracks
        .map((t, i) => {
          const rankClass = i < 3 ? "rank top3" : "rank";
          const svBadge =
            t.songDurationMs > 0 && t.videoDurationMs > 0 ? `<span class="sv-tag">S+V</span>` : "";
          return `
            <div class="row-card">
              <div class="${rankClass}">#${i + 1}</div>
              <div class="row-main">
                <div class="row-title">${escapeHtml(t.title)}</div>
                <div class="row-sub">
                  <span class="row-sub-text">${escapeHtml(t.artist)} • ${formatDurationMinutes(t.totalDurationMs)}</span>
                  ${svBadge}
                </div>
              </div>
              <div class="row-right">${formatPlayCount(t.playCount)}</div>
            </div>
          `;
        })
        .join("");
    }
  } else if (selectedTab === "ARTISTS") {
    if (snapshot.topArtists.length === 0) {
      container.innerHTML = emptyStateHtml();
    } else {
      container.innerHTML = snapshot.topArtists
        .map((a, i) => {
          const rankClass = i < 3 ? "rank top3" : "rank";
          return `
            <div class="row-card">
              <div class="${rankClass}">#${i + 1}</div>
              <div class="row-main">
                <div class="row-title">${escapeHtml(a.artist)}</div>
                <div class="row-sub">
                  <span class="row-sub-text">${a.trackCount} tracks • ${formatDurationMinutes(a.totalDurationMs)}</span>
                </div>
              </div>
              <div class="row-right">${formatPlayCount(a.playCount)}</div>
            </div>
          `;
        })
        .join("");
    }
  } else {
    if (snapshot.recentSessions.length === 0) {
      container.innerHTML = emptyStateHtml();
    } else {
      container.innerHTML = snapshot.recentSessions
        .map((s) => {
          const modeLower = (s.mode || "UNKNOWN").toLowerCase();
          const icon =
            s.mode === PlaybackMode.SONG ? "♪" : s.mode === PlaybackMode.VIDEO ? "▶" : "•";
          const timeStr = new Date(s.startedAtEpochMs).toLocaleString([], {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit"
          });
          return `
            <div class="row-card">
              <div class="mode-icon ${modeLower}">${icon}</div>
              <div class="row-main">
                <div class="row-title">${escapeHtml(s.normalizedTitle)}</div>
                <div class="row-sub">
                  <span class="row-sub-text">${escapeHtml(s.normalizedArtist)} • ${timeStr}</span>
                </div>
              </div>
              <div class="row-right">${formatDurationMinutes(s.durationMs)}</div>
            </div>
          `;
        })
        .join("");
    }
  }

  scheduleMinuteTick(snapshot);
}

function emptyStateHtml() {
  return `
    <div class="empty-card">
      <h3>No YT Music plays recorded yet</h3>
      <p>Play any song or music video on music.youtube.com—minutes update here automatically when a track ends, pauses, or crosses a minute.</p>
    </div>
  `;
}

async function loadData() {
  const stored = await chrome.storage.local.get(SESSIONS_KEY);
  sessions = Array.isArray(stored[SESSIONS_KEY]) ? stored[SESSIONS_KEY] : [];
  try {
    const resp = await chrome.runtime.sendMessage({ type: "GET_LIVE_STATE" });
    if (resp && resp.liveState) {
      liveState = resp.liveState;
    }
  } catch {
    // Background worker might be starting up
  }
  render();
}

document.getElementById("period-chips").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-period]");
  if (!btn) return;
  selectedPeriod = btn.dataset.period;
  for (const el of document.querySelectorAll("#period-chips .chip")) {
    el.classList.toggle("active", el === btn);
  }
  render();
});

document.getElementById("mode-chips").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-mode]");
  if (!btn) return;
  modeFilter = btn.dataset.mode || null;
  for (const el of document.querySelectorAll("#mode-chips .chip")) {
    el.classList.toggle("active", el === btn);
  }
  render();
});

document.getElementById("recap-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-tab]");
  if (!btn) return;
  selectedTab = btn.dataset.tab;
  for (const el of document.querySelectorAll("#recap-tabs .tab")) {
    el.classList.toggle("active", el === btn);
  }
  render();
});

document.getElementById("btn-full").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("popup.html?full=1") });
});

document.getElementById("btn-export").addEventListener("click", () => {
  const payload = {
    exportedAt: new Date().toISOString(),
    totalPlays: sessions.length,
    totalMinutes: Math.floor(sessions.reduce((acc, s) => acc + s.durationMs, 0) / 60_000),
    sessions
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "truerecap-ytmusic-browser-export.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

document.getElementById("btn-clear").addEventListener("click", async () => {
  if (!confirm("Clear all locally saved YouTube Music history?")) return;
  await chrome.runtime.sendMessage({ type: "CLEAR_ALL_DATA" });
  sessions = [];
  render();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "STATE_UPDATED") {
    if (msg.liveState) liveState = msg.liveState;
    loadData();
  }
});

loadData();
