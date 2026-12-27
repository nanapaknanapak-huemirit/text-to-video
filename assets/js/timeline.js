import { LIMITS, NARRATION_LEAD, NARRATION_TAIL } from "./constants.js";
import { autoDurationForText } from "./script.js";
import { clamp, roundTo } from "./rng.js";

export function sceneBaseDuration(scene) {
  if (scene.durationMode === "fixed") {
    return clamp(Number(scene.duration) || LIMITS.fixedDurationMin, LIMITS.fixedDurationMin, LIMITS.fixedDurationMax);
  }
  return autoDurationForText(scene.text);
}

export function narrationDuration(scene) {
  const duration = Number(scene.narration?.duration);
  return Number.isFinite(duration) && duration > 0 ? duration : 0;
}

export function sceneDuration(scene) {
  const base = sceneBaseDuration(scene);
  const narration = narrationDuration(scene);
  return roundTo(narration > 0 ? Math.max(base, narration + NARRATION_LEAD + NARRATION_TAIL) : base, 3);
}

export function buildTimeline(project) {
  const scenes = [];
  let cursor = 0;
  for (const [index, scene] of (project.scenes || []).entries()) {
    const baseDuration = roundTo(sceneBaseDuration(scene), 3);
    const duration = roundTo(sceneDuration(scene), 3);
    const start = roundTo(cursor, 3);
    const end = roundTo(start + duration, 3);
    const narration = narrationDuration(scene);
    scenes.push({
      index,
      scene,
      start,
      end,
      duration,
      baseDuration,
      autoDuration: autoDurationForText(scene.text),
      narrationDuration: narration,
      narrationStart: narration > 0 ? roundTo(start + NARRATION_LEAD, 3) : null
    });
    cursor = end;
  }
  const total = roundTo(cursor, 3);
  return { scenes, total, tooLong: total > LIMITS.totalSeconds };
}

export function findSceneAt(timeline, time) {
  const scenes = timeline.scenes;
  if (!scenes.length) return null;
  const limit = Math.max(0, timeline.total - 0.0001);
  const t = clamp(time, 0, limit);
  for (const entry of scenes) {
    if (t < entry.end) return entry;
  }
  return scenes[scenes.length - 1];
}

export function formatTime(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const whole = Math.floor(safe + 1e-6);
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}
