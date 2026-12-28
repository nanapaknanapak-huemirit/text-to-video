export const APP_NAME = "Kinetext";
export const APP_TAGLINE = "A film-making-friendly platform that turns text into video";
export const STORAGE_KEY = "kinetext:v1";
export const DB_NAME = "kinetext-audio";
export const DB_STORE = "narration";
export const FRAME_RATE = 30;
export const DEFAULT_RATIO = "9:16";
export const DEFAULT_THEME = "aurora";
export const DEFAULT_MUSIC = "warm";
export const DEFAULT_SEED = 7;
export const DEFAULT_MUSIC_VOLUME = 0.42;
export const NARRATION_LEAD = 0.35;
export const NARRATION_TAIL = 0.35;

export const LIMITS = Object.freeze({
  scriptChars: 4000,
  sceneTextChars: 600,
  scenes: 40,
  fixedDurationMin: 1,
  fixedDurationMax: 20,
  narrationSeconds: 30,
  narrationTolerance: 0.2,
  totalSeconds: 120,
  uploadBytes: 24 * 1024 * 1024,
  autoSceneChars: 150,
  autoSceneWords: 22,
  autoChunkWords: 16,
  autoChunkChars: 120,
  lyricsChars: 4000,
  songLines: 40,
  songGenres: 4
});

export const RATIOS = Object.freeze({
  "9:16": Object.freeze({
    id: "9:16",
    label: "Reel",
    orientation: "portrait",
    width: 1080,
    height: 1920,
    previewWidth: 540,
    previewHeight: 960
  }),
  "16:9": Object.freeze({
    id: "16:9",
    label: "Cinema",
    orientation: "landscape",
    width: 1920,
    height: 1080,
    previewWidth: 960,
    previewHeight: 540
  }),
  "1:1": Object.freeze({
    id: "1:1",
    label: "Square",
    orientation: "square",
    width: 1080,
    height: 1080,
    previewWidth: 540,
    previewHeight: 540
  })
});

export const ANIMATIONS = Object.freeze([
  Object.freeze({ id: "auto", label: "Theme default" }),
  Object.freeze({ id: "rise", label: "Rise" }),
  Object.freeze({ id: "mask", label: "Mask reveal" }),
  Object.freeze({ id: "slide", label: "Slide in" }),
  Object.freeze({ id: "pop", label: "Pop" }),
  Object.freeze({ id: "type", label: "Type on" })
]);

export const ANIMATION_IDS = Object.freeze(ANIMATIONS.map((item) => item.id));

export const MUSIC_MOODS = Object.freeze([
  Object.freeze({ id: "none", label: "No music", blurb: "Voice and type only." }),
  Object.freeze({ id: "warm", label: "Warm tape", blurb: "Slow chords and soft plucks." }),
  Object.freeze({ id: "pulse", label: "Soft pulse", blurb: "A light beat for reels and launches." }),
  Object.freeze({ id: "cinematic", label: "Cinematic drift", blurb: "Low drones and sparse swells." })
]);

export const MUSIC_IDS = Object.freeze(MUSIC_MOODS.map((item) => item.id));
