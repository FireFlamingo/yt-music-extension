export const PlaybackMode = Object.freeze({
  SONG: "SONG",
  VIDEO: "VIDEO",
  UNKNOWN: "UNKNOWN"
});

const TOPIC_SUFFIX_REGEX = /\s*-\s*Topic$/i;
const VIDEO_NOISE_REGEX = /\s*[\(\[](?:official\s*(?:music\s*)?video|official\s*(?:lyric\s*)?audio|official\s*visualizer|lyric\s*video|lyrics?|audio|video|visualizer|full\s*(?:song|video)|4k(?:\s*remaster(?:ed)?)?|hd|hq|m\/?v)[\)\]]\s*$/i;
const VIDEO_INDICATOR_REGEX = /[\(\[](?:official\s*(?:music\s*)?video|music\s*video|lyric\s*video|visualizer|m\/?v|full\s*video)[\)\]]/i;
const MULTI_SPACE_REGEX = /\s+/g;

export function detectMode({
  explicitMode = PlaybackMode.UNKNOWN,
  artworkWidth = 0,
  artworkHeight = 0,
  rawTitle = "",
  rawArtist = "",
  rawAlbum = ""
}) {
  if (explicitMode === PlaybackMode.SONG || explicitMode === PlaybackMode.VIDEO) {
    return explicitMode;
  }
  if (artworkWidth > 0 && artworkHeight > 0) {
    const ratio = artworkWidth / artworkHeight;
    if (ratio >= 1.35) return PlaybackMode.VIDEO;
    if (ratio <= 1.2) return PlaybackMode.SONG;
  }
  if (VIDEO_INDICATOR_REGEX.test(rawTitle)) {
    return PlaybackMode.VIDEO;
  }
  if (TOPIC_SUFFIX_REGEX.test(rawArtist)) {
    return PlaybackMode.SONG;
  }
  if (rawAlbum.trim() && !rawTitle.includes(" - ")) {
    return PlaybackMode.SONG;
  }
  return PlaybackMode.UNKNOWN;
}

export function normalizeTrack(rawTitle = "", rawArtist = "", rawAlbum = "") {
  let cleanArtist = String(rawArtist)
    .replace(TOPIC_SUFFIX_REGEX, "")
    .replace(MULTI_SPACE_REGEX, " ")
    .trim();

  let cleanTitle = String(rawTitle)
    .replace(MULTI_SPACE_REGEX, " ")
    .trim();

  let previous;
  do {
    previous = cleanTitle;
    cleanTitle = cleanTitle.replace(VIDEO_NOISE_REGEX, "").trim();
  } while (cleanTitle !== previous && cleanTitle.length > 0);

  if (cleanArtist) {
    const prefix = `${cleanArtist} - `;
    if (cleanTitle.toLowerCase().startsWith(prefix.toLowerCase())) {
      const stripped = cleanTitle.slice(prefix.length).trim();
      if (stripped) {
        cleanTitle = stripped;
      }
    }
  } else if (cleanTitle.includes(" - ")) {
    const idx = cleanTitle.indexOf(" - ");
    const left = cleanTitle.slice(0, idx).trim();
    const right = cleanTitle.slice(idx + 3).trim();
    if (left && right) {
      cleanArtist = left;
      cleanTitle = right;
    }
  }

  cleanTitle = cleanTitle.replace(VIDEO_NOISE_REGEX, "").trim();

  if (!cleanTitle) cleanTitle = String(rawTitle).trim() || "Unknown Track";
  if (!cleanArtist) cleanArtist = "Unknown Artist";

  const canonicalKey = `${cleanTitle.toLowerCase()}|${cleanArtist.toLowerCase()}`;

  return {
    canonicalKey,
    normalizedTitle: cleanTitle,
    normalizedArtist: cleanArtist,
    rawTitle: String(rawTitle).trim(),
    rawArtist: String(rawArtist).trim(),
    rawAlbum: String(rawAlbum).trim()
  };
}
