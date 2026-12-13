import { PlaybackMode } from "./shared/normalizer.js";
import {
  applyPlaybackUpdate,
  applySessionEnded,
  buildLiveStateFromTracker,
  createInitialTabTrackerState
} from "./shared/tracker.js";

const SESSIONS_KEY = "truerecap_sessions";
const NEXT_ID_KEY = "truerecap_next_id";
const TAB_STATES_KEY = "truerecap_tab_states";
const YT_MUSIC_ORIGIN = "https://music.youtube.com";

let mutationChain = Promise.resolve();

function enqueue(fn) {
  const run = mutationChain.then(fn, fn);
  mutationChain = run.catch(() => {});
  return run;
}

function getSessionArea() {
  return chrome.storage.session || chrome.storage.local;
}

async function loadTabStates() {
  const area = getSessionArea();
  const data = await area.get(TAB_STATES_KEY);
  return data[TAB_STATES_KEY] || {};
}

async function saveTabStates(states) {
  const area = getSessionArea();
  await area.set({ [TAB_STATES_KEY]: states });
}

async function getSessionsAndNextId() {
  const data = await chrome.storage.local.get([SESSIONS_KEY, NEXT_ID_KEY]);
  return {
    sessions: Array.isArray(data[SESSIONS_KEY]) ? data[SESSIONS_KEY] : [],
    nextId: Number.isFinite(data[NEXT_ID_KEY]) ? data[NEXT_ID_KEY] : 1
  };
}

const storageRecorder = {
  async recordNew(session) {
    const { sessions, nextId } = await getSessionsAndNextId();
    const record = { ...session, id: nextId };
    sessions.push(record);
    await chrome.storage.local.set({
      [SESSIONS_KEY]: sessions,
      [NEXT_ID_KEY]: nextId + 1
    });
    return nextId;
  },

  async appendContinuation(sessionId, additionalDurationMs, endedAtEpochMs, mode) {
    const { sessions } = await getSessionsAndNextId();
    const idx = sessions.findIndex((s) => s.id === sessionId);
    if (idx === -1) return;
    const existing = sessions[idx];
    sessions[idx] = {
      ...existing,
      durationMs: existing.durationMs + additionalDurationMs,
      endedAtEpochMs,
      mode: mode && mode !== PlaybackMode.UNKNOWN ? mode : existing.mode
    };
    await chrome.storage.local.set({ [SESSIONS_KEY]: sessions });
  }
};

function notifyDashboardUpdated(tabStates) {
  const live = pickActiveLiveState(tabStates);
  chrome.runtime.sendMessage({ type: "STATE_UPDATED", liveState: live }).catch(() => {
    // Popup/dashboard is closed — nothing to notify.
  });
}

function pickActiveLiveState(tabStates) {
  const entries = Object.values(tabStates || {});
  const playingEntry = entries.find((s) => s && s.isPlaying && s.currentTrack);
  if (playingEntry) return buildLiveStateFromTracker(playingEntry);

  const pausedEntry = entries.find((s) => s && s.currentTrack);
  if (pausedEntry) return buildLiveStateFromTracker(pausedEntry);

  return buildLiveStateFromTracker(null);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === "PLAYBACK_UPDATE") {
    const tabId = sender.tab && sender.tab.id != null ? String(sender.tab.id) : "default";
    enqueue(async () => {
      const tabStates = await loadTabStates();
      const prev = tabStates[tabId] || createInitialTabTrackerState();
      tabStates[tabId] = await applyPlaybackUpdate(
        prev,
        {
          track: message.track,
          playing: Boolean(message.playing),
          nowEpochMs: Date.now(),
          playbackPositionMs:
            typeof message.playbackPositionMs === "number" ? message.playbackPositionMs : -1
        },
        storageRecorder
      );
      await saveTabStates(tabStates);
      notifyDashboardUpdated(tabStates);
    });
    return false;
  }

  if (message.type === "SESSION_ENDED") {
    const tabId = sender.tab && sender.tab.id != null ? String(sender.tab.id) : "default";
    enqueue(async () => {
      const tabStates = await loadTabStates();
      if (!tabStates[tabId]) return;
      await applySessionEnded(tabStates[tabId], { nowEpochMs: Date.now() }, storageRecorder);
      delete tabStates[tabId];
      await saveTabStates(tabStates);
      notifyDashboardUpdated(tabStates);
    });
    return false;
  }

  if (message.type === "GET_LIVE_STATE") {
    enqueue(async () => {
      const tabStates = await loadTabStates();
      sendResponse({ liveState: pickActiveLiveState(tabStates) });
    });
    return true;
  }

  if (message.type === "CLEAR_ALL_DATA") {
    enqueue(async () => {
      await chrome.storage.local.set({ [SESSIONS_KEY]: [], [NEXT_ID_KEY]: 1 });
      const tabStates = await loadTabStates();
      notifyDashboardUpdated(tabStates);
      sendResponse({ ok: true });
    });
    return true;
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  const key = String(tabId);
  enqueue(async () => {
    const tabStates = await loadTabStates();
    if (!tabStates[key]) return;
    await applySessionEnded(tabStates[key], { nowEpochMs: Date.now() }, storageRecorder);
    delete tabStates[key];
    await saveTabStates(tabStates);
    notifyDashboardUpdated(tabStates);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.url) return;
  if (changeInfo.url.startsWith(YT_MUSIC_ORIGIN)) return;
  const key = String(tabId);
  enqueue(async () => {
    const tabStates = await loadTabStates();
    if (!tabStates[key]) return;
    await applySessionEnded(tabStates[key], { nowEpochMs: Date.now() }, storageRecorder);
    delete tabStates[key];
    await saveTabStates(tabStates);
    notifyDashboardUpdated(tabStates);
  });
});
