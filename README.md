# TrueRecap for YouTube Music (Browser Extension)

Lightweight, 100% offline **Manifest V3** browser extension for `music.youtube.com` that tracks **true listening minutes** and **most-played songs** across both **Song Mode** and **Video Mode**.

## Features
- **Song Mode + Video Mode:** Reads YT Music's Song/Video toggle, thumbnail aspect ratio, and metadata, unifying `Song` and `Artist - Song (Official Video)` under one canonical track while tracking separate Song vs. Video minutes.
- **Zero polling:** Content script listens strictly to native `<video>` and `ytmusic-player-bar` events; `background.js` persists in-flight state in `chrome.storage.session` so MV3 worker suspension never loses active minutes.
- **Accurate play counts & mid-song close tracking:**
  - Pausing and resuming within the same YT Music tab session merges into the existing entry (`1 play`, full summed minutes).
  - Closing and reopening `music.youtube.com`, switching songs, or looping creates a new entry.
  - Closing the tab mid-song flushes partial minutes (`>= 5s`) automatically via `pagehide` + `chrome.tabs.onRemoved`.
- **Top Tracks & Artists ranked by play count** (with `S+V` badge for tracks played in both modes) + minute-boundary live counter while the dashboard is open.
- **100% offline:** Data stays in `chrome.storage.local` with one-click JSON export.

## Install (Chrome / Edge / Brave)
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this `yt-music-extension` folder.
4. Open [YouTube Music](https://music.youtube.com) and play anything in Song or Video mode!

## Run Tests
```bash
npm test
```
