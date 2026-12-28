import test from "node:test";
import assert from "node:assert/strict";
import {
  SONG_GENRES,
  analyzeSong,
  blendLabel,
  composeSong,
  formatSongSummary,
  normalizeGenres,
  normalizeLyrics,
  normalizeSong,
  parseLyrics,
  planSong,
  songBpm,
  suggestTheme
} from "../assets/js/song.js";
import { buildTimeline } from "../assets/js/timeline.js";
import { normalizeProject, serializeProject } from "../assets/js/state.js";
import { LIMITS } from "../assets/js/constants.js";

function sequence(prefix = "song-scene") {
  let next = 0;
  return () => `${prefix}-${(next += 1)}`;
}

test("normalizeGenres defaults, deduplicates and caps the blend", () => {
  assert.deepEqual(normalizeGenres(null), ["pop"]);
  assert.deepEqual(normalizeGenres(["unknown", "Rock", "rock", "folk", "pop", "electronic", "cinematic"]), [
    "rock",
    "folk",
    "pop",
    "electronic"
  ]);
  assert.deepEqual(normalizeGenres([]), ["pop"]);
  assert.equal(SONG_GENRES.length, 6);
});

test("normalizeSong rounds-trips safe song state", () => {
  assert.deepEqual(normalizeSong(null), { enabled: false, lyrics: "", genres: ["pop"] });
  const song = normalizeSong({ enabled: 1, lyrics: "  line one  \r\n\r\n\r\nline two  ", genres: ["folk", "rock"] });
  assert.equal(song.enabled, true);
  assert.equal(song.lyrics, "line one\n\nline two");
  assert.deepEqual(song.genres, ["folk", "rock"]);
  assert.equal(normalizeLyrics("x".repeat(5000)).length, LIMITS.lyricsChars);
});

test("blend metadata reflects selected genres", () => {
  assert.equal(songBpm(["pop", "electronic"]), 118);
  assert.equal(songBpm(["cinematic"]), 80);
  assert.equal(suggestTheme(["folk", "rock"]), "paper");
  assert.equal(suggestTheme(["electronic", "pop"]), "neon");
  assert.equal(blendLabel(["rock", "electronic"]), "Rock + Electronic");
});

test("parseLyrics turns section headers and plain lines into sections", () => {
  const structured = parseLyrics("[Verse]\nFirst line\nSecond line\n\n[Pre-Chorus]\nLift me up\n\n[Chorus]\nSing it loud\n\n[Bridge]\nQuiet now");
  assert.equal(structured.lineCount, 5);
  assert.deepEqual(
    structured.sections.map((section) => [section.type, section.label, section.lines.length]),
    [
      ["verse", "Verse", 2],
      ["prechorus", "Pre-Chorus", 1],
      ["chorus", "Chorus", 1],
      ["bridge", "Bridge", 1]
    ]
  );

  const plain = parseLyrics("One\nTwo\nThree\nFour\nFive\nSix\nSeven\nEight");
  assert.deepEqual(plain.sections.map((section) => section.label), ["Verse 1", "Chorus"]);
  assert.equal(plain.lineCount, 8);

  const capped = parseLyrics(Array.from({ length: 45 }, (_, index) => `Line ${index + 1}`).join("\n"));
  assert.equal(capped.lineCount, LIMITS.songLines);
  assert.equal(capped.truncated, 5);
  assert.equal(capped.sections.reduce((total, section) => total + section.lines.length, 0), LIMITS.songLines);
});

test("composeSong builds a timed, themed lyric video with genre-driven motion", () => {
  const lyrics = "[Intro]\nHello there\n\n[Verse]\nA quiet little street at night\nEvery window burning bright\n\n[Chorus]\nTurn it up and let it glow\nEverybody lose control";
  const result = composeSong({ lyrics, genres: ["electronic", "pop"], seed: 7, idFactory: sequence() });
  assert.equal(result.bpm, 118);
  assert.equal(result.theme, "neon");
  assert.equal(result.lineCount, 5);
  assert.equal(result.scenes.length, 5);
  assert.equal(result.total, 14.2);
  assert.deepEqual(result.scenes.map((scene) => scene.section), ["Intro", "Verse", "Verse", "Chorus", "Chorus"]);
  assert.deepEqual(result.scenes.map((scene) => scene.animation), ["type", "auto", "auto", "pop", "pop"]);
  assert.ok(result.scenes.every((scene) => scene.durationMode === "fixed" && scene.duration >= 1 && scene.duration <= 20));
  assert.equal(new Set(result.scenes.map((scene) => scene.id)).size, result.scenes.length);
  assert.equal(result.script, result.scenes.map((scene) => scene.text).join("\n\n"));

  const analysis = analyzeSong({ lyrics, genres: ["electronic", "pop"] }, 7);
  assert.equal(analysis.lineCount, 5);
  assert.equal(analysis.sectionCount, 3);
  assert.equal(analysis.total, result.total);
  assert.match(formatSongSummary(analysis), /Electronic \+ Pop blend · 118 BPM · 3 sections · 5 lines · 0:15/);
});

test("composeSong keeps long songs within the 2:00 film limit", () => {
  const lyrics = Array.from({ length: 40 }, (_, index) => `Line ${index + 1} has a handful of words`).join("\n");
  const result = composeSong({ lyrics, genres: ["cinematic"], seed: 1, idFactory: sequence() });
  assert.equal(result.lineCount, 40);
  assert.ok(result.total <= LIMITS.totalSeconds);
  assert.ok(result.scenes.every((scene) => scene.duration >= LIMITS.fixedDurationMin));

  const overlong = analyzeSong({ lyrics: Array.from({ length: 48 }, (_, index) => `Line ${index + 1}`).join("\n"), genres: ["pop"] }, 1);
  assert.equal(overlong.lineCount, LIMITS.songLines);
  assert.equal(overlong.truncated, 48 - LIMITS.songLines);
  assert.ok(overlong.warnings.length >= 1);
});

test("normalizeProject persists song state and section metadata", () => {
  const composed = composeSong({ lyrics: "[Chorus]\nShine on", genres: ["rock", "folk"], seed: 12, idFactory: sequence() });
  const project = normalizeProject({
    version: 1,
    title: "Blend",
    script: composed.script,
    scenes: composed.scenes,
    theme: composed.theme,
    song: { enabled: true, lyrics: "[Chorus]\nShine on", genres: ["rock", "folk"] }
  });
  assert.equal(project.song.enabled, true);
  assert.deepEqual(project.song.genres, ["rock", "folk"]);
  assert.equal(project.scenes[0].section, "Chorus");
  assert.equal(project.theme, "noir");
  assert.deepEqual(normalizeProject(JSON.parse(serializeProject(project))), project);
});

test("planSong is silent until song mode is enabled", () => {
  const result = composeSong({ lyrics: "Hello world", genres: ["pop"], seed: 5, idFactory: sequence() });
  const timeline = buildTimeline({ scenes: result.scenes });
  const off = planSong({ seed: 5, song: { enabled: false, lyrics: "Hello world", genres: ["pop"] } }, timeline);
  assert.equal(off.mood, "none");
  assert.deepEqual(off.events, []);
});

test("planSong is deterministic and schedules vocals plus band events inside the timeline", () => {
  const lyrics = "[Verse]\nNeon on the window\n[Chorus]\nTurn the whole street up";
  const result = composeSong({ lyrics, genres: ["pop", "electronic"], seed: 9, idFactory: sequence() });
  const timeline = buildTimeline({ scenes: result.scenes });
  const project = { seed: 9, title: "Glow", song: { enabled: true, lyrics, genres: ["pop", "electronic"] } };
  const first = planSong(project, timeline);
  const second = planSong(project, timeline);
  assert.deepEqual(first, second);
  assert.equal(first.mood, "song");
  assert.equal(first.bpm, 118);
  assert.deepEqual(first.genres, ["pop", "electronic"]);
  assert.equal(first.blend.length, 2);
  assert.equal(first.vocalStyle.wave, "sawtooth");
  const types = new Set(first.events.map((event) => event.type));
  for (const type of ["vocal", "kick", "bass", "pluck", "pad", "stab"]) assert.ok(types.has(type), type);
  assert.ok(first.events.every((event) => event.time >= 0 && event.time < timeline.total));
  assert.ok(first.events.every((event) => event.dur > 0.04));
  for (let index = 1; index < first.events.length; index += 1) {
    assert.ok(first.events[index].time >= first.events[index - 1].time);
  }
  const vocals = first.events.filter((event) => event.type === "vocal");
  assert.ok(vocals.length >= 8);
  assert.ok(vocals.every((event) => ["a", "e", "i", "o", "u"].includes(event.vowel)));
  assert.ok(vocals.every((event) => event.midi >= 55 && event.midi <= 88));
});

test("blending genres adds each genre's rhythmic signature to the same song", () => {
  const lyrics = "Hello world";
  const timelineFor = (genres) => {
    const result = composeSong({ lyrics, genres, seed: 4, idFactory: sequence() });
    return buildTimeline({ scenes: result.scenes });
  };
  const projectFor = (genres) => ({ seed: 4, title: "Blend", song: { enabled: true, lyrics, genres } });
  const pop = planSong(projectFor(["pop"]), timelineFor(["pop"]));
  const blend = planSong(projectFor(["pop", "electronic"]), timelineFor(["pop", "electronic"]));
  const popKicks = pop.events.filter((event) => event.type === "kick").length;
  const blendKicks = blend.events.filter((event) => event.type === "kick").length;
  const popPlucks = pop.events.filter((event) => event.type === "pluck").length;
  const blendPlucks = blend.events.filter((event) => event.type === "pluck").length;
  assert.ok(blendKicks > popKicks, `${blendKicks} should exceed ${popKicks}`);
  assert.ok(blendPlucks > popPlucks, `${blendPlucks} should exceed ${popPlucks}`);
  assert.equal(blend.bpm, 118);
  assert.ok(blend.events.some((event) => event.type === "kick" && event.time > 0.9));

  const rockFolk = planSong(projectFor(["rock", "folk"]), timelineFor(["rock", "folk"]));
  const rockFolkTypes = new Set(rockFolk.events.map((event) => event.type));
  assert.ok(rockFolkTypes.has("snare"));
  assert.ok(rockFolkTypes.has("hat"));
  assert.ok(rockFolkTypes.has("stab") || rockFolkTypes.has("pad"));
});
