import { createRng, hashString, roundTo } from "./rng.js";

const A4 = 440;

export function midiToFreq(midi) {
  return A4 * 2 ** ((midi - 69) / 12);
}

const MOOD_SPECS = {
  warm: {
    bpm: 72,
    chords: [
      { root: 45, notes: [57, 60, 64, 67, 71] },
      { root: 41, notes: [53, 57, 60, 64, 69] },
      { root: 48, notes: [55, 60, 64, 67, 71] },
      { root: 43, notes: [50, 55, 59, 64, 67] }
    ],
    patterns: [
      [1, 3, 4, 2],
      [2, 4, 3, 1],
      [1, 4, 2, 3],
      [3, 2, 4, 1]
    ]
  },
  pulse: {
    bpm: 108,
    chords: [
      { root: 45, notes: [57, 60, 64, 67] },
      { root: 41, notes: [53, 57, 60, 65] },
      { root: 48, notes: [55, 60, 64, 67] },
      { root: 43, notes: [55, 59, 62, 67] }
    ],
    patterns: [
      [0, 2, 1, 3, 2, 4, 3, 1],
      [0, 1, 2, 4, 3, 2, 4, 1],
      [0, 3, 2, 4, 1, 3, 2, 4],
      [0, 2, 4, 3, 1, 2, 4, 3]
    ]
  },
  cinematic: {
    bpm: 58,
    chords: [
      { root: 38, notes: [50, 57, 62, 65, 69] },
      { root: 34, notes: [46, 53, 58, 62, 65] },
      { root: 29, notes: [41, 48, 53, 57, 60] },
      { root: 36, notes: [43, 48, 52, 55, 60] }
    ],
    patterns: []
  }
};

function add(events, duration, event) {
  if (!Number.isFinite(event.time) || event.time >= duration - 0.005) return;
  events.push({
    ...event,
    time: roundTo(event.time, 4),
    dur: roundTo(event.dur, 4),
    gain: roundTo(event.gain ?? 1, 3)
  });
}

export function planMusic(mood, duration, seed = 1) {
  const total = Number(duration);
  const spec = MOOD_SPECS[mood];
  if (!spec || mood === "none" || !Number.isFinite(total) || total <= 0) {
    return { mood: "none", bpm: 0, events: [] };
  }

  const rng = createRng((Number(seed) >>> 0) ^ hashString(mood));
  const beat = 60 / spec.bpm;
  const bar = beat * 4;
  const bars = Math.ceil(total / bar);
  const events = [];

  for (let barIndex = 0; barIndex < bars; barIndex += 1) {
    const t0 = barIndex * bar;
    if (t0 >= total) break;
    const chord = spec.chords[barIndex % spec.chords.length];

    if (mood === "warm") {
      add(events, total, { type: "pad", time: t0, dur: bar * 1.06, notes: chord.notes, gain: 0.9 });
      add(events, total, { type: "bass", time: t0, dur: beat * 2.1, midi: chord.root, gain: 0.85 });
      add(events, total, { type: "bass", time: t0 + beat * 2.5, dur: beat * 1.1, midi: chord.root, gain: 0.55 });
      const pattern = spec.patterns[Math.floor(rng() * spec.patterns.length)];
      const offsets = [0.5, 1.5, 2.5, 3.25];
      offsets.forEach((offset, index) => {
        if (rng() < 0.14) return;
        const note = chord.notes[pattern[index] % chord.notes.length] + 12;
        add(events, total, {
          type: "pluck",
          time: t0 + offset * beat,
          dur: beat * 0.95,
          midi: note,
          gain: 0.8
        });
      });
      if (barIndex % 4 === 3) {
        add(events, total, {
          type: "pluck",
          time: t0 + beat * 3.75,
          dur: beat * 0.5,
          midi: chord.notes[4 % chord.notes.length] + 12,
          gain: 0.5
        });
      }
    } else if (mood === "pulse") {
      add(events, total, { type: "pad", time: t0, dur: bar * 0.96, notes: chord.notes, gain: 0.55 });
      for (let index = 0; index < 4; index += 1) {
        const lift = index === 2 ? 7 : 0;
        add(events, total, {
          type: "bass",
          time: t0 + index * beat,
          dur: beat * 0.46,
          midi: chord.root + lift,
          gain: 0.9
        });
      }
      const pattern = spec.patterns[Math.floor(rng() * spec.patterns.length)];
      for (let index = 0; index < 8; index += 1) {
        const lift = index % 4 === 3 ? 12 : 0;
        add(events, total, {
          type: "pluck",
          time: t0 + index * beat * 0.5,
          dur: beat * 0.42,
          midi: chord.notes[pattern[index] % chord.notes.length] + lift,
          gain: 0.72 + rng() * 0.08
        });
      }
      add(events, total, { type: "kick", time: t0, dur: 0.22, gain: 0.8 });
      add(events, total, { type: "kick", time: t0 + beat * 2, dur: 0.22, gain: 0.72 });
      if (rng() < 0.45) add(events, total, { type: "kick", time: t0 + beat * 2.5, dur: 0.18, gain: 0.5 });
      for (const offset of [0.5, 1.5, 2.5, 3.5]) {
        add(events, total, {
          type: "hat",
          time: t0 + beat * offset,
          dur: 0.055,
          gain: 0.55 + rng() * 0.15
        });
      }
    } else if (mood === "cinematic") {
      add(events, total, { type: "pad", time: t0, dur: bar * 1.08, notes: chord.notes, gain: 0.85 });
      if (barIndex % 2 === 0) {
        add(events, total, {
          type: "pad",
          time: t0,
          dur: bar * 2.05,
          notes: chord.notes.slice(1, 4).map((note) => note + 12),
          gain: 0.28
        });
        add(events, total, { type: "bass", time: t0, dur: bar * 2, midi: chord.root, gain: 0.82 });
        add(events, total, { type: "kick", time: t0, dur: 0.34, gain: 0.8 });
      }
      if (rng() > 0.25) {
        add(events, total, {
          type: "pluck",
          time: t0 + (2.5 + rng() * 0.5) * beat,
          dur: beat * 1.6,
          midi: chord.notes[3] + 12,
          gain: 0.5
        });
      }
    }
  }

  events.sort((left, right) => left.time - right.time);
  return { mood, bpm: spec.bpm, events };
}
