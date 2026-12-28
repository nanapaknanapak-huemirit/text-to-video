import { LIMITS } from "./constants.js";
import { clamp, createRng, hashString, roundTo } from "./rng.js";
import { countWords, makeScene, normalizeSceneText, stripEmphasis } from "./script.js";

const SECTION_ENERGY = Object.freeze({
  intro: 0.45,
  verse: 0.78,
  prechorus: 0.9,
  chorus: 1,
  bridge: 0.65,
  outro: 0.55
});

const SECTION_ANIMATIONS = Object.freeze({
  intro: "type",
  verse: "auto",
  prechorus: "slide",
  chorus: "pop",
  bridge: "mask",
  outro: "mask"
});

const SECTION_LABELS = Object.freeze({
  intro: "Intro",
  verse: "Verse",
  prechorus: "Pre-Chorus",
  chorus: "Chorus",
  bridge: "Bridge",
  outro: "Outro"
});

export const SONG_GENRES = Object.freeze([
  Object.freeze({
    id: "pop",
    name: "Pop",
    blurb: "Bright hooks and a clean backbeat.",
    bpm: 112,
    theme: "sunset",
    kick: Object.freeze([0, 8]),
    clap: Object.freeze([4, 12]),
    snare: Object.freeze([]),
    hat: Object.freeze([2, 6, 10, 14]),
    bass: Object.freeze([Object.freeze({ step: 0, len: 6 }), Object.freeze({ step: 8, len: 6 })]),
    harmony: Object.freeze({ type: "pad", steps: Object.freeze([0]), gain: 0.62, style: "triad" }),
    arp: Object.freeze({ steps: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]), gain: 0.85, octave: 12, tone: "triangle", dur: 0.9 }),
    vocal: Object.freeze({ wave: "sawtooth", legato: 0.86, brightness: 0.65, vibrato: 0.22 })
  }),
  Object.freeze({
    id: "hiphop",
    name: "Hip-hop",
    blurb: "Boom-bap swing and a deep low end.",
    bpm: 90,
    theme: "noir",
    kick: Object.freeze([0, 7, 10]),
    clap: Object.freeze([]),
    snare: Object.freeze([4, 12]),
    hat: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]),
    bass: Object.freeze([Object.freeze({ step: 0, len: 6 }), Object.freeze({ step: 10, len: 5 })]),
    harmony: Object.freeze({ type: "pad", steps: Object.freeze([0]), gain: 0.58, style: "seventh" }),
    arp: null,
    vocal: Object.freeze({ wave: "triangle", legato: 0.66, brightness: 0.55, vibrato: 0.12 })
  }),
  Object.freeze({
    id: "electronic",
    name: "Electronic",
    blurb: "Four-on-the-floor pulse and glowing synths.",
    bpm: 124,
    theme: "neon",
    kick: Object.freeze([0, 4, 8, 12]),
    clap: Object.freeze([4, 12]),
    snare: Object.freeze([]),
    hat: Object.freeze([2, 6, 10, 14]),
    bass: Object.freeze([
      Object.freeze({ step: 0, len: 2 }),
      Object.freeze({ step: 2, len: 2 }),
      Object.freeze({ step: 4, len: 2 }),
      Object.freeze({ step: 6, len: 2 }),
      Object.freeze({ step: 8, len: 2 }),
      Object.freeze({ step: 10, len: 2 }),
      Object.freeze({ step: 12, len: 2 }),
      Object.freeze({ step: 14, len: 2 })
    ]),
    harmony: Object.freeze({ type: "stab", steps: Object.freeze([0, 6, 8, 14]), gain: 0.8, style: "add9" }),
    arp: Object.freeze({ steps: Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]), gain: 0.62, octave: 12, tone: "sawtooth", dur: 0.55 }),
    vocal: Object.freeze({ wave: "sawtooth", legato: 0.7, brightness: 0.9, vibrato: 0.08 })
  }),
  Object.freeze({
    id: "rock",
    name: "Rock",
    blurb: "Driving drums and power-chord lift.",
    bpm: 126,
    theme: "noir",
    kick: Object.freeze([0, 8, 10]),
    clap: Object.freeze([]),
    snare: Object.freeze([4, 12]),
    hat: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]),
    bass: Object.freeze([
      Object.freeze({ step: 0, len: 2 }),
      Object.freeze({ step: 2, len: 2 }),
      Object.freeze({ step: 4, len: 2 }),
      Object.freeze({ step: 6, len: 2 }),
      Object.freeze({ step: 8, len: 2 }),
      Object.freeze({ step: 10, len: 2 }),
      Object.freeze({ step: 12, len: 2 }),
      Object.freeze({ step: 14, len: 2 })
    ]),
    harmony: Object.freeze({ type: "stab", steps: Object.freeze([0, 4, 8, 12]), gain: 0.95, style: "power" }),
    arp: null,
    vocal: Object.freeze({ wave: "sawtooth", legato: 0.82, brightness: 0.8, vibrato: 0.18 })
  }),
  Object.freeze({
    id: "folk",
    name: "Folk",
    blurb: "Warm acoustic plucks and a gentle stomp.",
    bpm: 98,
    theme: "paper",
    kick: Object.freeze([0, 8]),
    clap: Object.freeze([]),
    snare: Object.freeze([]),
    hat: Object.freeze([2, 6, 10, 14]),
    bass: Object.freeze([Object.freeze({ step: 0, len: 7 }), Object.freeze({ step: 8, len: 7 })]),
    harmony: Object.freeze({ type: "pad", steps: Object.freeze([0]), gain: 0.45, style: "open" }),
    arp: Object.freeze({ steps: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]), gain: 0.95, octave: 0, tone: "triangle", dur: 1.05 }),
    vocal: Object.freeze({ wave: "triangle", legato: 0.9, brightness: 0.35, vibrato: 0.3 })
  }),
  Object.freeze({
    id: "cinematic",
    name: "Cinematic",
    blurb: "Slow swells and widescreen space.",
    bpm: 80,
    theme: "aurora",
    kick: Object.freeze([0]),
    clap: Object.freeze([]),
    snare: Object.freeze([]),
    hat: Object.freeze([]),
    bass: Object.freeze([Object.freeze({ step: 0, len: 14 })]),
    harmony: Object.freeze({ type: "pad", steps: Object.freeze([0]), gain: 0.95, style: "sus" }),
    arp: Object.freeze({ steps: Object.freeze([0, 8]), gain: 0.7, octave: 12, tone: "triangle", dur: 1.6 }),
    vocal: Object.freeze({ wave: "sine", legato: 0.96, brightness: 0.3, vibrato: 0.45 })
  })
]);

export const SONG_GENRE_IDS = Object.freeze(SONG_GENRES.map((genre) => genre.id));
const GENRE_MAP = new Map(SONG_GENRES.map((genre) => [genre.id, genre]));

const PROGRESSION = Object.freeze([
  Object.freeze({ offset: 0, minor: true }),
  Object.freeze({ offset: 8, minor: false }),
  Object.freeze({ offset: 3, minor: false }),
  Object.freeze({ offset: 10, minor: false })
]);

const VOCAL_SCALE = Object.freeze([0, 2, 3, 5, 7, 8, 10, 12, 14, 15]);

const VOWEL_FREQUENCIES = Object.freeze({
  a: Object.freeze([800, 1150]),
  e: Object.freeze([400, 1700]),
  i: Object.freeze([300, 2200]),
  o: Object.freeze([450, 800]),
  u: Object.freeze([325, 700])
});

const DRUM_GAINS = Object.freeze({ kick: 1.05, clap: 0.82, snare: 0.88, hat: 0.58 });

export function normalizeGenres(value) {
  const source = Array.isArray(value) ? value : [];
  const genres = [];
  for (const item of source) {
    const id = String(item ?? "").trim().toLowerCase();
    if (!GENRE_MAP.has(id) || genres.includes(id)) continue;
    genres.push(id);
    if (genres.length >= LIMITS.songGenres) break;
  }
  if (!genres.length) genres.push("pop");
  return genres;
}

export function normalizeLyrics(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, LIMITS.lyricsChars);
}

export function normalizeSong(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    enabled: Boolean(source.enabled),
    lyrics: normalizeLyrics(source.lyrics),
    genres: normalizeGenres(source.genres)
  };
}

export function genreName(id) {
  return GENRE_MAP.get(id)?.name || GENRE_MAP.get("pop").name;
}

export function genreNames(genres) {
  return normalizeGenres(genres).map(genreName);
}

export function blendLabel(genres) {
  return genreNames(genres).join(" + ");
}

export function suggestTheme(genres) {
  const first = normalizeGenres(genres)[0];
  return GENRE_MAP.get(first)?.theme || "sunset";
}

export function songBpm(genres) {
  const normalized = normalizeGenres(genres);
  const total = normalized.reduce((sum, id) => sum + (GENRE_MAP.get(id)?.bpm || 112), 0);
  return Math.round(total / normalized.length);
}

function parseSectionHeader(line) {
  const match = /^\[([^\]]{1,32})\]$/.exec(String(line ?? "").trim());
  if (!match) return null;
  const raw = match[1].trim().replace(/[_\-]+/g, " ").replace(/\s+/g, " ");
  const compact = raw.toLowerCase().replace(/[\s-]+/g, "");
  let type = null;
  if (compact === "intro") type = "intro";
  else if (compact.startsWith("prechorus")) type = "prechorus";
  else if (compact.startsWith("chorus") || compact === "hook") type = "chorus";
  else if (compact.startsWith("verse")) type = "verse";
  else if (compact === "bridge") type = "bridge";
  else if (compact === "outro") type = "outro";
  if (!type) return null;
  const number = raw.match(/(\d+)\s*$/);
  const base = compact === "hook" ? "Hook" : SECTION_LABELS[type];
  return { type, label: number ? `${base} ${number[1]}` : base };
}

function autoSections(lines) {
  const sections = [];
  for (let index = 0; index < lines.length; index += 4) {
    const chunkIndex = Math.floor(index / 4);
    const chorus = chunkIndex % 2 === 1;
    sections.push({
      type: chorus ? "chorus" : "verse",
      label: chorus ? "Chorus" : `Verse ${Math.floor(chunkIndex / 2) + 1}`,
      lines: lines.slice(index, index + 4)
    });
  }
  return sections;
}

export function parseLyrics(text) {
  const raw = normalizeLyrics(text);
  if (!raw) return { sections: [], lineCount: 0, truncated: 0 };
  const lines = raw.split("\n").map((line) => line.trim()).filter(Boolean);
  const hasHeaders = lines.some((line) => parseSectionHeader(line));
  let truncated = 0;
  let lineCount = 0;

  if (!hasHeaders) {
    const cleaned = [];
    for (const line of lines) {
      const clean = normalizeSceneText(line);
      if (!clean) continue;
      if (cleaned.length >= LIMITS.songLines) {
        truncated += 1;
        continue;
      }
      cleaned.push(clean);
      lineCount += 1;
    }
    return { sections: autoSections(cleaned), lineCount, truncated };
  }

  const sections = [];
  const preamble = [];
  let current = null;
  for (const line of lines) {
    const header = parseSectionHeader(line);
    if (header) {
      current = { type: header.type, label: header.label, lines: [] };
      sections.push(current);
      continue;
    }
    const clean = normalizeSceneText(line);
    if (!clean) continue;
    if (!current) {
      if (lineCount >= LIMITS.songLines) truncated += 1;
      else {
        preamble.push(clean);
        lineCount += 1;
      }
      continue;
    }
    if (lineCount >= LIMITS.songLines) {
      truncated += 1;
      continue;
    }
    current.lines.push(clean);
    lineCount += 1;
  }

  const result = [];
  if (preamble.length) result.push(...autoSections(preamble));
  for (const section of sections) {
    if (section.lines.length) result.push(section);
  }
  return { sections: result, lineCount, truncated };
}

export function sectionType(label) {
  const value = String(label ?? "").toLowerCase();
  if (value.includes("pre") && value.includes("chorus")) return "prechorus";
  if (value.includes("chorus") || value.includes("hook")) return "chorus";
  if (value.includes("intro")) return "intro";
  if (value.includes("outro")) return "outro";
  if (value.includes("bridge")) return "bridge";
  return "verse";
}

function lineDuration(bars, barSeconds) {
  const seconds = bars * barSeconds;
  return roundTo(clamp(seconds, LIMITS.fixedDurationMin, LIMITS.fixedDurationMax), 1);
}

function layoutSections(sections, bpm) {
  const barSeconds = 240 / bpm;
  const entries = [];
  for (const section of sections) {
    for (const line of section.lines) {
      const text = normalizeSceneText(line);
      if (!text) continue;
      const words = countWords(text);
      const bars = words <= 4 ? 1 : words <= 9 ? 2 : 3;
      entries.push({
        text,
        label: section.label,
        type: section.type,
        bars,
        duration: lineDuration(bars, barSeconds)
      });
    }
  }

  const sum = () => entries.reduce((total, entry) => total + entry.duration, 0);
  let total = sum();
  while (total > LIMITS.totalSeconds + 0.0001) {
    let highest = 1;
    for (const entry of entries) if (entry.bars > highest) highest = entry.bars;
    if (highest <= 1) break;
    const target = entries.find((entry) => entry.bars === highest);
    target.bars -= 1;
    target.duration = lineDuration(target.bars, barSeconds);
    total = sum();
  }
  let dropped = 0;
  while (total > LIMITS.totalSeconds + 0.0001 && entries.length) {
    entries.pop();
    dropped += 1;
    total = sum();
  }
  return { entries, total, dropped, barSeconds };
}

export function analyzeSong(songInput, seed = 1) {
  const song = normalizeSong(songInput);
  const seedNumber = Number(seed);
  const safeSeed = Number.isFinite(seedNumber) ? Math.max(1, Math.trunc(seedNumber)) : 1;
  const bpm = songBpm(song.genres);
  const keyRoot = 44 + (safeSeed % 9);
  const parsed = parseLyrics(song.lyrics);
  const layout = layoutSections(parsed.sections, bpm);
  const warnings = [];
  if (parsed.truncated > 0) {
    warnings.push(`${parsed.truncated} lyric line${parsed.truncated === 1 ? "" : "s"} trimmed at the ${LIMITS.songLines}-line limit.`);
  }
  if (layout.dropped > 0) {
    warnings.push(`${layout.dropped} lyric line${layout.dropped === 1 ? "" : "s"} left out to stay under 2:00.`);
  }
  const sectionCount = layout.entries.reduce((set, entry) => set.add(entry.label), new Set()).size;
  return {
    song,
    genres: song.genres,
    bpm,
    keyRoot,
    theme: suggestTheme(song.genres),
    sections: parsed.sections,
    entries: layout.entries,
    total: roundTo(layout.total, 1),
    lineCount: layout.entries.length,
    sectionCount,
    truncated: parsed.truncated,
    dropped: layout.dropped,
    warnings
  };
}

export function composeSong({ lyrics, genres, seed = 1, idFactory } = {}) {
  const analysis = analyzeSong({ lyrics, genres }, seed);
  const scenes = analysis.entries.map((entry, index) =>
    makeScene(entry.text, {
      ...(typeof idFactory === "function" ? { id: idFactory(index) } : {}),
      durationMode: "fixed",
      duration: entry.duration,
      animation: SECTION_ANIMATIONS[entry.type] || "auto",
      section: entry.label
    })
  );
  return {
    scenes,
    script: scenes.map((scene) => scene.text).join("\n\n").slice(0, LIMITS.scriptChars),
    theme: analysis.theme,
    bpm: analysis.bpm,
    keyRoot: analysis.keyRoot,
    genres: analysis.genres,
    total: analysis.total,
    lineCount: analysis.lineCount,
    sectionCount: analysis.sectionCount,
    warnings: analysis.warnings
  };
}

function pickWeighted(active, rng) {
  const value = rng();
  let cursor = 0;
  for (const item of active) {
    cursor += item.weight;
    if (value < cursor) return item;
  }
  return active[active.length - 1];
}

function pickFrom(active, rng) {
  let total = 0;
  for (const item of active) total += item.weight;
  let target = rng() * total;
  for (const item of active) {
    target -= item.weight;
    if (target <= 0) return item;
  }
  return active[active.length - 1];
}

function vocalStyleFor(active) {
  let legato = 0;
  let brightness = 0;
  let vibrato = 0;
  for (const item of active) {
    legato += item.spec.vocal.legato * item.weight;
    brightness += item.spec.vocal.brightness * item.weight;
    vibrato += item.spec.vocal.vibrato * item.weight;
  }
  return {
    wave: active[0].spec.vocal.wave,
    legato: roundTo(legato, 2),
    brightness: roundTo(brightness, 2),
    vibrato: roundTo(vibrato, 2)
  };
}

function chordNotesFor(keyRoot, degree, style) {
  const base = keyRoot + degree.offset;
  const third = degree.minor ? 3 : 4;
  let intervals;
  if (style === "power") intervals = [0, 7, 12];
  else if (style === "seventh") intervals = [0, third, 7, 10];
  else if (style === "add9") intervals = [0, third, 7, 14];
  else if (style === "sus") intervals = [0, 5, 7, 12];
  else if (style === "open") intervals = [0, 7, 12, third + 12];
  else intervals = [0, third, 7, 12];
  return intervals.map((interval) => base + interval);
}

function vowelFor(text) {
  const clean = stripEmphasis(text).toLowerCase();
  const match = /[aeiouy]/.exec(clean);
  if (!match) return "a";
  return match[0] === "y" ? "i" : match[0];
}

function lyricWords(text) {
  const clean = stripEmphasis(text);
  if (!clean) return [];
  return clean
    .split(/\s+/u)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean)
    .slice(0, 8);
}

function add(events, total, event) {
  if (!Number.isFinite(event.time) || !Number.isFinite(event.dur) || event.time >= total - 0.01) return;
  const dur = Math.min(event.dur, Math.max(0.05, total - event.time));
  if (dur <= 0.04) return;
  events.push({
    ...event,
    time: roundTo(event.time, 4),
    dur: roundTo(dur, 4),
    gain: roundTo(event.gain ?? 1, 3)
  });
}

export function planSong(project, timeline) {
  const song = normalizeSong(project?.song);
  const total = Number(timeline?.total);
  if (!song.enabled || !Number.isFinite(total) || total <= 0 || !timeline?.scenes?.length) {
    return { mood: "none", bpm: 0, keyRoot: 0, genres: song.genres, blend: [], events: [] };
  }
  const genres = normalizeGenres(song.genres);
  const bpm = songBpm(genres);
  const beat = 60 / bpm;
  const barSeconds = beat * 4;
  const weight = 1 / genres.length;
  const active = genres.map((id) => ({ id, spec: GENRE_MAP.get(id), weight }));
  const style = vocalStyleFor(active);
  const seedNumber = Number(project?.seed);
  const safeSeed = Number.isFinite(seedNumber) ? Math.max(1, Math.round(seedNumber)) : 1;
  const keyRoot = 44 + (safeSeed % 9);
  const rng = createRng((safeSeed * 7919 + hashString(genres.join("+"))) >>> 0);
  const events = [];
  const sectionGroups = new Set();
  let globalBar = 0;

  for (const entry of timeline.scenes) {
    const scene = entry.scene || {};
    const label = String(scene.section || "").trim();
    const type = sectionType(label);
    const energy = SECTION_ENERGY[type] ?? SECTION_ENERGY.verse;
    const start = Number(entry.start) || 0;
    const duration = Number(entry.duration) || 0;
    if (duration <= 0.04) continue;
    if (label) sectionGroups.add(label);

    let localBar = 0;
    for (let barStart = 0; barStart < duration - 0.04; barStart += barSeconds) {
      const barTime = start + barStart;
      const barLength = Math.min(barSeconds, duration - barStart);
      const degree = PROGRESSION[globalBar % PROGRESSION.length];
      const harmonyGenre = pickFrom(active, rng);
      const harmony = harmonyGenre.spec.harmony;
      const chord = chordNotesFor(keyRoot, degree, harmony.style);
      const harmonyGain = harmony.gain * energy * (0.66 + 0.34 * harmonyGenre.weight);

      if (harmony.type === "pad") {
        add(events, total, {
          type: "pad",
          time: barTime,
          dur: Math.min(barLength * 1.02, duration - barStart),
          notes: chord,
          gain: harmonyGain
        });
      } else {
        for (const step of harmony.steps) {
          const stepTime = barTime + step * beat * 0.25;
          if (stepTime >= start + duration - 0.02) continue;
          if (stepTime - barTime > barLength) continue;
          add(events, total, {
            type: "stab",
            time: stepTime,
            dur: Math.min(beat * 0.8, start + duration - stepTime),
            notes: chord,
            gain: harmonyGain * 1.05
          });
        }
      }

      for (let step = 0; step < 16; step += 1) {
        const stepOffset = step * beat * 0.25;
        if (stepOffset >= barLength - 0.02) break;
        const stepTime = barTime + stepOffset;

        for (const instrument of ["kick", "clap", "snare", "hat"]) {
          const hits = active.filter((item) => item.spec[instrument].includes(step));
          if (!hits.length) continue;
          const chosen = pickFrom(hits, rng);
          const share = chosen.weight;
          const dur = instrument === "hat" ? 0.055 : instrument === "kick" ? 0.22 : 0.16;
          add(events, total, {
            type: instrument,
            time: stepTime,
            dur: Math.min(dur, barLength - stepOffset),
            gain: DRUM_GAINS[instrument] * energy * (0.68 + 0.32 * share)
          });
        }

        const bassHits = active.filter((item) => item.spec.bass.some((note) => note.step === step));
        if (bassHits.length) {
          const chosen = pickFrom(bassHits, rng);
          const note = chosen.spec.bass.find((item) => item.step === step);
          const length = Math.min(note.len * beat * 0.25 * 0.94, barLength - stepOffset);
          add(events, total, {
            type: "bass",
            time: stepTime,
            dur: Math.max(0.08, length),
            midi: clamp(keyRoot + degree.offset - 12, 28, 55),
            gain: 1.25 * energy * (0.7 + 0.3 * chosen.weight)
          });
        }

        const arpHits = active.filter((item) => item.spec.arp && item.spec.arp.steps.includes(step));
        if (arpHits.length) {
          const chosen = pickFrom(arpHits, rng);
          const arp = chosen.spec.arp;
          const arpIndex = arp.steps.indexOf(step);
          const note = chord[arpIndex % chord.length] + (arp.octave || 0);
          const length = Math.min(beat * arp.dur, barLength - stepOffset);
          add(events, total, {
            type: "pluck",
            time: stepTime,
            dur: Math.max(0.08, length),
            midi: clamp(note, 48, 96),
            tone: arp.tone,
            gain: arp.gain * energy * (0.7 + 0.3 * chosen.weight)
          });
        }
      }
      globalBar += 1;
      localBar += 1;
      if (localBar > 64) break;
    }

    const words = lyricWords(scene.text);
    if (!words.length) continue;
    const noteCount = words.length;
    const slot = duration / noteCount;
    const baseDegree = type === "chorus" ? 5 : type === "bridge" ? 2 : type === "outro" ? 1 : 3;
    let previous = baseDegree;
    for (let index = 0; index < noteCount; index += 1) {
      const step = Math.floor(rng() * 5) - 2;
      let degreeIndex = clamp(previous + step, 1, type === "chorus" ? 9 : 7);
      if (index === 0) degreeIndex = baseDegree;
      if (index > 0 && rng() < 0.24) degreeIndex = clamp(degreeIndex + (rng() < 0.5 ? -2 : 2), 1, type === "chorus" ? 9 : 7);
      previous = degreeIndex;
      const noteTime = start + index * slot + Math.min(0.035, slot * 0.06);
      const available = start + duration - noteTime - 0.015;
      if (available <= 0.08) continue;
      const noteLength = Math.min(slot * style.legato * 0.94, available);
      const word = words[index];
      add(events, total, {
        type: "vocal",
        time: noteTime,
        dur: Math.max(0.1, noteLength),
        midi: clamp(keyRoot + 12 + VOCAL_SCALE[degreeIndex], 55, 88),
        vowel: vowelFor(word),
        tone: style.wave,
        brightness: style.brightness,
        vibrato: style.vibrato,
        gain: (type === "chorus" ? 1.04 : 0.94) * (0.9 + 0.1 * energy)
      });
    }
  }

  events.sort((left, right) => left.time - right.time || left.type.localeCompare(right.type));
  return {
    mood: "song",
    bpm,
    keyRoot,
    genres,
    blend: active.map((item) => ({ id: item.id, name: item.spec.name, weight: roundTo(item.weight, 3) })),
    vocalStyle: style,
    events
  };
}

export function formatSongSummary(analysis) {
  if (!analysis || !analysis.lineCount) {
    return "Add lyrics to preview the blend. Sections are optional — [Verse], [Chorus] and [Bridge] shape the arrangement.";
  }
  const genreText = blendLabel(analysis.genres);
  const sections = `${analysis.sectionCount} section${analysis.sectionCount === 1 ? "" : "s"}`;
  const lines = `${analysis.lineCount} line${analysis.lineCount === 1 ? "" : "s"}`;
  const whole = Math.ceil(analysis.total - 1e-6);
  const minutes = Math.floor(whole / 60);
  const seconds = whole % 60;
  const clock = `${minutes}:${String(seconds).padStart(2, "0")}`;
  const base = `${genreText} blend · ${analysis.bpm} BPM · ${sections} · ${lines} · ${clock}`;
  return analysis.warnings.length ? `${base} · ${analysis.warnings[0]}` : base;
}

export { SECTION_ENERGY, SECTION_ANIMATIONS, SECTION_LABELS, VOWEL_FREQUENCIES };
