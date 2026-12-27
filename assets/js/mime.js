export const VIDEO_MIME_CANDIDATES = Object.freeze([
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4"
]);

export const AUDIO_MIME_CANDIDATES = Object.freeze([
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus"
]);

function defaultSupport(type) {
  return typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
    ? MediaRecorder.isTypeSupported(type)
    : false;
}

export function pickVideoMime(isSupported = defaultSupport) {
  for (const mime of VIDEO_MIME_CANDIDATES) {
    try {
      if (isSupported(mime)) return mime;
    } catch {
      continue;
    }
  }
  return null;
}

export function pickAudioMime(isSupported = defaultSupport) {
  for (const mime of AUDIO_MIME_CANDIDATES) {
    try {
      if (isSupported(mime)) return mime;
    } catch {
      continue;
    }
  }
  return null;
}

export function extensionForMime(mime, fallback = "webm") {
  if (!mime) return fallback;
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("webm")) return "webm";
  return fallback;
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}
