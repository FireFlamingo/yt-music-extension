(() => {
  const DEBOUNCE_MS = 180;
  let attachedVideo = null;
  let playerObserver = null;
  let rootObserver = null;
  let emitTimer = null;
  let lastPayloadSignature = "";

  function readExplicitMode() {
    const toggle = document.querySelector("ytmusic-av-toggle");
    if (toggle) {
      const buttons = toggle.querySelectorAll("button, tp-yt-paper-button, [role='button'], .song-button, .video-button");
      for (const btn of buttons) {
        const isActive =
          btn.getAttribute("aria-pressed") === "true" ||
          btn.getAttribute("aria-selected") === "true" ||
          btn.hasAttribute("checked") ||
          btn.classList.contains("iron-selected") ||
          btn.classList.contains("selected");
        if (isActive) {
          const text = (btn.textContent || btn.getAttribute("aria-label") || "").trim().toLowerCase();
          if (text.includes("video")) return "VIDEO";
          if (text.includes("song")) return "SONG";
        }
      }
      if (toggle.hasAttribute("video-mode")) return "VIDEO";
    }

    const player = document.querySelector("ytmusic-player");
    if (player) {
      const modeAttr = (player.getAttribute("playback-mode") || "").toUpperCase();
      if (modeAttr.includes("VIDEO")) return "VIDEO";
      if (modeAttr.includes("AUDIO") || modeAttr.includes("OMV_PREFERRED") === false) {
        if (player.hasAttribute("video-mode")) return "VIDEO";
      }
    }
    return "UNKNOWN";
  }

  function readTrackSnapshot() {
    const bar = document.querySelector("ytmusic-player-bar");
    const msMeta = navigator.mediaSession && navigator.mediaSession.metadata;

    const titleEl = bar ? bar.querySelector(".title") : null;
    const rawTitle = (titleEl?.textContent || msMeta?.title || "").trim();
    if (!rawTitle) return null;

    let rawArtist = "";
    let rawAlbum = "";

    const bylineEl = bar ? bar.querySelector(".byline") : null;
    if (bylineEl) {
      const bylineText = (bylineEl.textContent || "").trim();
      const parts = bylineText
        .split("•")
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length >= 1) rawArtist = parts[0];
      if (parts.length >= 2 && !/^\d{4}$/.test(parts[1]) && !/views|plays/i.test(parts[1])) {
        rawAlbum = parts[1];
      }
    }

    if (!rawArtist && msMeta?.artist) rawArtist = msMeta.artist;
    if (!rawAlbum && msMeta?.album) rawAlbum = msMeta.album;

    const thumbEl = bar ? bar.querySelector("img.image") : null;
    const artworkWidth = thumbEl?.naturalWidth || 0;
    const artworkHeight = thumbEl?.naturalHeight || 0;

    return {
      rawTitle,
      rawArtist,
      rawAlbum,
      explicitMode: readExplicitMode(),
      artworkWidth,
      artworkHeight
    };
  }

  function sendPlaybackUpdate(force = false) {
    if (!attachedVideo) return;
    const track = readTrackSnapshot();
    const isPlaying =
      !attachedVideo.paused &&
      !attachedVideo.ended &&
      attachedVideo.readyState >= 2;
    const positionMs = Number.isFinite(attachedVideo.currentTime)
      ? Math.round(attachedVideo.currentTime * 1000)
      : -1;

    if (!track) {
      if (!isPlaying && lastPayloadSignature !== "EMPTY") {
        lastPayloadSignature = "EMPTY";
        chrome.runtime.sendMessage({ type: "SESSION_ENDED" }).catch(() => {});
      }
      return;
    }

    const signature = JSON.stringify([
      track.rawTitle,
      track.rawArtist,
      track.rawAlbum,
      track.explicitMode,
      track.artworkWidth,
      track.artworkHeight,
      isPlaying
    ]);

    if (!force && signature === lastPayloadSignature) return;
    lastPayloadSignature = signature;

    chrome.runtime
      .sendMessage({
        type: "PLAYBACK_UPDATE",
        track,
        playing: isPlaying,
        playbackPositionMs: positionMs
      })
      .catch(() => {});
  }

  function scheduleUpdate(force = false) {
    if (emitTimer) clearTimeout(emitTimer);
    emitTimer = setTimeout(() => {
      emitTimer = null;
      sendPlaybackUpdate(force);
    }, DEBOUNCE_MS);
  }

  function attachVideo(video) {
    if (!video || video === attachedVideo) return;
    attachedVideo = video;

    const events = ["play", "playing", "pause", "waiting", "ended", "seeked", "loadedmetadata"];
    for (const ev of events) {
      video.addEventListener(ev, () => sendPlaybackUpdate(ev === "seeked"), { passive: true });
    }

    sendPlaybackUpdate(true);
  }

  function attachPlayerBarObserver() {
    if (playerObserver) return;
    const bar = document.querySelector("ytmusic-player-bar");
    const toggle = document.querySelector("ytmusic-av-toggle");
    if (!bar && !toggle) return;

    playerObserver = new MutationObserver(() => {
      scheduleUpdate(false);
    });

    if (bar) {
      playerObserver.observe(bar, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["src", "title", "aria-label"]
      });
    }
    if (toggle) {
      playerObserver.observe(toggle, {
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-pressed", "aria-selected", "checked", "class", "video-mode"]
      });
    }
  }

  function scanAndAttach() {
    const video =
      document.querySelector("video.html5-main-video") || document.querySelector("video");
    if (video) attachVideo(video);
    attachPlayerBarObserver();

    if (attachedVideo && playerObserver && rootObserver) {
      rootObserver.disconnect();
      rootObserver = null;
    }
  }

  rootObserver = new MutationObserver(() => {
    scanAndAttach();
  });
  rootObserver.observe(document.documentElement, { childList: true, subtree: true });
  scanAndAttach();

  const handleClose = () => {
    chrome.runtime.sendMessage({ type: "SESSION_ENDED" }).catch(() => {});
  };
  window.addEventListener("pagehide", handleClose);
  window.addEventListener("beforeunload", handleClose);
})();
