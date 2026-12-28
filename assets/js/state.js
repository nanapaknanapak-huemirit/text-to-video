import {
  DEFAULT_MUSIC,
  DEFAULT_MUSIC_VOLUME,
  DEFAULT_RATIO,
  DEFAULT_SEED,
  DEFAULT_THEME,
  LIMITS,
  MUSIC_IDS,
  RATIOS
} from "./constants.js";
import { THEME_IDS } from "./themes.js";
import { normalizeSong } from "./song.js";
import { SAMPLE_SCRIPTS } from "./samples.js";
import {
  makeScene,
  normalizeSceneText,
  normalizeScriptText,
  parseScript
} from "./script.js";
import { clamp, roundTo } from "./rng.js";

function normalizeUnit(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? clamp(number, 0, 1) : fallback;
}

function defaultRawProject() {
  const sample = SAMPLE_SCRIPTS[0];
  return {
    version: 1,
    title: sample.title,
    script: sample.text,
    ratio: "9:16",
    theme: "aurora",
    seed: DEFAULT_SEED,
    scenes: parseScript(sample.text),
    music: { mood: "warm", volume: DEFAULT_MUSIC_VOLUME },
    voiceVolume: 1,
    song: normalizeSong(null)
  };
}

export function normalizeProject(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return normalizeProject(defaultRawProject());
  const script = normalizeScriptText(raw.script ?? "").slice(0, LIMITS.scriptChars);
  const ratio = Object.hasOwn(RATIOS, raw.ratio) ? raw.ratio : DEFAULT_RATIO;
  const theme = THEME_IDS.includes(raw.theme) ? raw.theme : DEFAULT_THEME;
  const seedNumber = Number(raw.seed);
  const seed = Number.isFinite(seedNumber) ? Math.round(clamp(seedNumber, 1, 999999)) : DEFAULT_SEED;
  const title = String(raw.title ?? "").trim().slice(0, 70);
  const musicRaw = raw.music && typeof raw.music === "object" ? raw.music : {};
  const mood = MUSIC_IDS.includes(musicRaw.mood) ? musicRaw.mood : DEFAULT_MUSIC;
  const musicVolume = normalizeUnit(musicRaw.volume, DEFAULT_MUSIC_VOLUME);
  const voiceVolume = normalizeUnit(raw.voiceVolume, 1);

  let scenes;
  if (Array.isArray(raw.scenes)) {
    const seen = new Set();
    scenes = raw.scenes.slice(0, LIMITS.scenes).map((item) => {
      const source = typeof item === "string" ? { text: item } : item && typeof item === "object" ? item : {};
      let id = typeof source.id === "string" && source.id.trim() ? source.id.trim().slice(0, 64) : null;
      if (!id || seen.has(id)) id = null;
      const scene = makeScene(source.text ?? "", {
        ...(id ? { id } : {}),
        durationMode: source.durationMode,
        duration: source.duration,
        animation: source.animation,
        narration: source.narration,
        section: source.section
      });
      while (seen.has(scene.id)) scene.id = `${scene.id}-${seen.size + 1}`;
      seen.add(scene.id);
      return scene;
    });
  } else {
    scenes = parseScript(script);
  }

  return {
    version: 1,
    title,
    script,
    ratio,
    theme,
    seed,
    scenes,
    music: { mood, volume: roundTo(musicVolume, 3) },
    voiceVolume: roundTo(voiceVolume, 3),
    song: normalizeSong(raw.song)
  };
}

export function createDefaultProject() {
  return normalizeProject(defaultRawProject());
}

export function serializeProject(project) {
  return JSON.stringify(normalizeProject(project));
}

export function slugify(title) {
  const slug = String(title ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "film";
}

export function updateSceneText(project, sceneId, text) {
  const scene = project.scenes.find((item) => item.id === sceneId);
  if (!scene) return null;
  scene.text = normalizeSceneText(text);
  return scene;
}

export function countNarratedScenes(project) {
  return project.scenes.filter((scene) => scene.narration).length;
}
