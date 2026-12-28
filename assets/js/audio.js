import { planMusic, midiToFreq } from "./music.js";
import { planSong, VOWEL_FREQUENCIES } from "./song.js";
import { clamp } from "./rng.js";

const LEAD_IN = 0.08;
const MUSIC_SCALE = 0.9;
const NOISE_DURATION = 0.35;
const VOICE_CLIP_GAIN = 0.92;
const AUDITION_GAIN = 0.94;

function silentDisconnect(...nodes) {
  for (const node of nodes) {
    try {
      node.disconnect();
    } catch {
      continue;
    }
  }
}

function silentStop(source) {
  try {
    source.stop();
  } catch {
    return;
  }
}

function trackSources(run, sources, nodes) {
  const group = {
    sources,
    nodes,
    remaining: sources.length,
    disposed: false,
    dispose() {
      if (group.disposed) return;
      group.disposed = true;
      run.groups.delete(group);
      silentDisconnect(...nodes);
    }
  };
  if (!sources.length) {
    silentDisconnect(...nodes);
    return group;
  }
  run.groups.add(group);
  for (const source of sources) {
    source.addEventListener(
      "ended",
      () => {
        group.remaining -= 1;
        if (group.remaining <= 0) group.dispose();
      },
      { once: true }
    );
  }
  return group;
}

function stopRun(run) {
  if (!run || run.stopped) return;
  run.stopped = true;
  for (const group of [...run.groups]) {
    for (const source of group.sources) silentStop(source);
    group.dispose();
  }
  run.groups.clear();
}

function applyEnvelope(param, when, peak, attack, length, release) {
  const total = Math.max(0.08, length);
  const attackTime = Math.min(attack, total * 0.45);
  const releaseTime = Math.min(release, total * 0.55);
  const level = Math.max(peak, 0.0001);
  const holdStart = when + attackTime;
  const holdEnd = Math.max(holdStart, when + total - releaseTime);
  const end = holdEnd + releaseTime;
  param.setValueAtTime(0.0001, when);
  param.linearRampToValueAtTime(level, holdStart);
  param.setValueAtTime(level, holdEnd);
  param.exponentialRampToValueAtTime(0.0001, end);
  return end;
}

function schedulePad(ctx, output, event, when, length, run, offset) {
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(820, when);
  filter.frequency.linearRampToValueAtTime(1750, when + Math.min(2, length * 0.6));
  filter.Q.value = 0.5;

  const gain = ctx.createGain();
  const attack = offset > 0.02 ? 0.18 : 0.55;
  const end = applyEnvelope(gain.gain, when, event.gain ?? 1, attack, length, 0.85);
  filter.connect(gain);
  gain.connect(output);

  const sources = [];
  const nodes = [filter, gain];
  for (const midi of event.notes || []) {
    const fundamental = midiToFreq(midi);
    const triangle = ctx.createOscillator();
    triangle.type = "triangle";
    triangle.frequency.value = fundamental;
    triangle.detune.value = -5;
    const triangleGain = ctx.createGain();
    triangleGain.gain.value = 0.018;
    triangle.connect(triangleGain);
    triangleGain.connect(filter);

    const overtone = ctx.createOscillator();
    overtone.type = "sine";
    overtone.frequency.value = fundamental;
    overtone.detune.value = 7;
    const overtoneGain = ctx.createGain();
    overtoneGain.gain.value = 0.014;
    overtone.connect(overtoneGain);
    overtoneGain.connect(filter);

    triangle.start(when);
    overtone.start(when);
    triangle.stop(end + 0.04);
    overtone.stop(end + 0.04);
    sources.push(triangle, overtone);
    nodes.push(triangle, triangleGain, overtone, overtoneGain);
  }
  trackSources(run, sources, nodes);
}

function scheduleBass(ctx, output, event, when, length, run, offset) {
  const low = ctx.createOscillator();
  low.type = "triangle";
  low.frequency.value = midiToFreq(event.midi);
  const sub = ctx.createOscillator();
  sub.type = "sine";
  sub.frequency.value = midiToFreq(event.midi);
  sub.detune.value = -6;

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 360;
  filter.Q.value = 0.7;

  const gain = ctx.createGain();
  low.connect(filter);
  sub.connect(filter);
  filter.connect(gain);
  gain.connect(output);

  const attack = offset > 0.02 ? 0.03 : 0.014;
  const end = applyEnvelope(gain.gain, when, 0.11 * (event.gain ?? 1), attack, length, 0.16);
  low.start(when);
  sub.start(when);
  low.stop(end + 0.04);
  sub.stop(end + 0.04);
  trackSources(run, [low, sub], [low, sub, filter, gain]);
}

function schedulePluck(ctx, output, event, when, length, run) {
  const tone = ctx.createOscillator();
  tone.type = event.tone === "sawtooth" ? "sawtooth" : "triangle";
  tone.frequency.value = midiToFreq(event.midi);
  const shimmer = ctx.createOscillator();
  shimmer.type = "sine";
  shimmer.frequency.value = midiToFreq(event.midi + 12);
  const shimmerGain = ctx.createGain();
  shimmerGain.gain.value = 0.18;

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(3600, when);
  filter.frequency.exponentialRampToValueAtTime(1200, when + Math.max(0.05, length));
  filter.Q.value = 0.8;

  const gain = ctx.createGain();
  const duration = Math.max(0.08, Math.min(length, 1.4));
  const end = when + duration;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime((event.tone === "sawtooth" ? 0.055 : 0.085) * (event.gain ?? 1), when + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  tone.connect(filter);
  shimmer.connect(shimmerGain);
  shimmerGain.connect(filter);
  filter.connect(gain);
  gain.connect(output);

  tone.start(when);
  shimmer.start(when);
  tone.stop(end + 0.04);
  shimmer.stop(end + 0.04);
  trackSources(run, [tone, shimmer], [tone, shimmer, shimmerGain, filter, gain]);
}

function scheduleKick(ctx, output, event, when, length, run) {
  const thump = ctx.createOscillator();
  thump.type = "sine";
  const duration = Math.max(0.12, Math.min(length, 0.34));
  thump.frequency.setValueAtTime(138, when);
  thump.frequency.exponentialRampToValueAtTime(44, when + duration * 0.7);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(0.3 * (event.gain ?? 1), when + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  thump.connect(gain);
  gain.connect(output);
  thump.start(when);
  thump.stop(when + duration + 0.03);
  trackSources(run, [thump], [thump, gain]);
}

function scheduleHat(ctx, output, event, when, length, run, noise) {
  if (!noise) return;
  const hiss = ctx.createBufferSource();
  hiss.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 6800;
  const gain = ctx.createGain();
  const duration = Math.max(0.035, Math.min(length, 0.075));
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(0.036 * (event.gain ?? 1), when + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  hiss.connect(filter);
  filter.connect(gain);
  gain.connect(output);
  hiss.start(when);
  hiss.stop(when + duration + 0.02);
  trackSources(run, [hiss], [hiss, filter, gain]);
}

function scheduleSnare(ctx, output, event, when, length, run, noise) {
  const duration = Math.max(0.08, Math.min(length, 0.22));
  const level = event.gain ?? 1;
  const body = ctx.createOscillator();
  body.type = "triangle";
  body.frequency.setValueAtTime(190, when);
  body.frequency.exponentialRampToValueAtTime(118, when + duration);
  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(0.0001, when);
  bodyGain.gain.linearRampToValueAtTime(0.055 * level, when + 0.003);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, when + duration * 0.72);
  body.connect(bodyGain);
  bodyGain.connect(output);
  const nodes = [body, bodyGain];
  const sources = [body];
  if (noise) {
    const hiss = ctx.createBufferSource();
    hiss.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1850;
    filter.Q.value = 0.85;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(0.095 * level, when + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    hiss.connect(filter);
    filter.connect(gain);
    gain.connect(output);
    hiss.start(when);
    hiss.stop(when + duration + 0.02);
    sources.push(hiss);
    nodes.push(hiss, filter, gain);
  }
  body.start(when);
  body.stop(when + duration + 0.03);
  trackSources(run, sources, nodes);
}

function scheduleClap(ctx, output, event, when, length, run, noise) {
  if (!noise) return;
  const duration = Math.max(0.09, Math.min(length, 0.18));
  const peak = 0.07 * (event.gain ?? 1);
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 1350;
  filter.Q.value = 0.9;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  for (let burst = 0; burst < 3; burst += 1) {
    const at = when + burst * 0.018;
    gain.gain.setValueAtTime(peak * (0.55 + burst * 0.2), at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.026);
  }
  gain.gain.setValueAtTime(peak, when + 0.058);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(output);
  source.start(when);
  source.stop(when + duration + 0.02);
  trackSources(run, [source], [source, filter, gain]);
}

function scheduleStab(ctx, output, event, when, length, run) {
  const duration = Math.max(0.08, Math.min(length, 1.6));
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  const opening = (event.notes?.length || 0) > 3 ? 3300 : 2500;
  filter.frequency.setValueAtTime(opening, when);
  filter.frequency.exponentialRampToValueAtTime(820, when + duration);
  filter.Q.value = 0.8;
  const gain = ctx.createGain();
  const end = applyEnvelope(gain.gain, when, event.gain ?? 1, 0.012, duration, 0.12);
  filter.connect(gain);
  gain.connect(output);
  const sources = [];
  const nodes = [filter, gain];
  let index = 0;
  for (const midi of event.notes || []) {
    const tone = ctx.createOscillator();
    tone.type = "sawtooth";
    tone.frequency.value = midiToFreq(midi);
    tone.detune.value = index % 2 === 0 ? -4 : 4;
    const toneGain = ctx.createGain();
    toneGain.gain.value = 0.012;
    tone.connect(toneGain);
    toneGain.connect(filter);
    tone.start(when);
    tone.stop(end + 0.04);
    sources.push(tone);
    nodes.push(tone, toneGain);
    index += 1;
  }
  trackSources(run, sources, nodes);
}

function scheduleVocal(ctx, output, event, when, length, run) {
  const duration = Math.max(0.1, Math.min(length, 3.2));
  const frequency = midiToFreq(event.midi);
  const tone = ctx.createOscillator();
  tone.type = event.tone === "sine" ? "sine" : event.tone === "triangle" ? "triangle" : "sawtooth";
  tone.frequency.setValueAtTime(frequency * 0.985, when);
  tone.frequency.linearRampToValueAtTime(frequency, when + Math.min(0.16, duration * 0.45));

  const formants = VOWEL_FREQUENCIES[event.vowel] || VOWEL_FREQUENCIES.a;
  const bright = 0.84 + 0.32 * clamp(Number(event.brightness) || 0.5, 0, 1);
  const first = ctx.createBiquadFilter();
  first.type = "bandpass";
  first.frequency.value = formants[0] * bright;
  first.Q.value = 4.5;
  const second = ctx.createBiquadFilter();
  second.type = "bandpass";
  second.frequency.value = formants[1] * bright;
  second.Q.value = 6.5;
  const firstGain = ctx.createGain();
  firstGain.gain.value = 0.07;
  const secondGain = ctx.createGain();
  secondGain.gain.value = 0.045;
  const gain = ctx.createGain();
  const end = applyEnvelope(gain.gain, when, 0.92 * (event.gain ?? 1), 0.03, duration, 0.095);

  tone.connect(first);
  tone.connect(second);
  first.connect(firstGain);
  second.connect(secondGain);
  firstGain.connect(gain);
  secondGain.connect(gain);
  gain.connect(output);

  const lfo = ctx.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = 5.15;
  const vibrato = ctx.createGain();
  vibrato.gain.value = frequency * clamp(Number(event.vibrato) || 0, 0, 1) * 0.035;
  lfo.connect(vibrato);
  vibrato.connect(tone.frequency);

  tone.start(when);
  lfo.start(when);
  tone.stop(end + 0.04);
  lfo.stop(end + 0.04);
  trackSources(
    run,
    [tone, lfo],
    [tone, lfo, first, second, firstGain, secondGain, vibrato, gain]
  );
}

function scheduleEvent(ctx, output, event, when, length, run, offset, noise) {
  switch (event.type) {
    case "kick":
      if (offset <= 0.02) scheduleKick(ctx, output, event, when, length, run);
      return;
    case "hat":
      if (offset <= 0.02) scheduleHat(ctx, output, event, when, length, run, noise);
      return;
    case "pluck":
      if (offset <= 0.04) schedulePluck(ctx, output, event, when, length, run);
      return;
    case "bass":
      if (length >= 0.08) scheduleBass(ctx, output, event, when, length, run, offset);
      return;
    case "pad":
      if (length >= 0.12) schedulePad(ctx, output, event, when, length, run, offset);
      return;
    case "snare":
      if (offset <= 0.04) scheduleSnare(ctx, output, event, when, length, run, noise);
      return;
    case "clap":
      if (offset <= 0.04) scheduleClap(ctx, output, event, when, length, run, noise);
      return;
    case "stab":
      if (offset <= 0.06 && length >= 0.08) scheduleStab(ctx, output, event, when, length, run);
      return;
    case "vocal":
      if (offset <= 0.08 && length >= 0.1) scheduleVocal(ctx, output, event, when, length, run);
      return;
    default:
      return;
  }
}

function makeNoise(ctx) {
  const frames = Math.floor(ctx.sampleRate * NOISE_DURATION);
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  let state = 0x1234567;
  for (let index = 0; index < frames; index += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    channel[index] = (state / 4294967296) * 2 - 1;
  }
  return buffer;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.compressor = null;
    this.musicBus = null;
    this.voiceBus = null;
    this.exportDestination = null;
    this.noiseBuffer = null;
    this.run = null;
    this.clip = null;
    this.volumes = { music: 0.42, voice: 1 };
  }

  async ensure() {
    if (this.ctx) return this.ctx;
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) throw new Error("This browser does not support Web Audio.");
    let ctx;
    try {
      ctx = new Context({ latencyHint: "interactive" });
      const master = ctx.createGain();
      master.gain.value = 1;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 20;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.2;
      const musicBus = ctx.createGain();
      const voiceBus = ctx.createGain();
      musicBus.connect(master);
      voiceBus.connect(master);
      master.connect(compressor);
      compressor.connect(ctx.destination);
      let exportDestination = null;
      if (typeof ctx.createMediaStreamDestination === "function") {
        try {
          exportDestination = ctx.createMediaStreamDestination();
          compressor.connect(exportDestination);
        } catch {
          exportDestination = null;
        }
      }
      this.ctx = ctx;
      this.master = master;
      this.compressor = compressor;
      this.musicBus = musicBus;
      this.voiceBus = voiceBus;
      this.exportDestination = exportDestination;
      this.noiseBuffer = makeNoise(ctx);
      this.applyVolumes();
      return ctx;
    } catch (error) {
      if (ctx && typeof ctx.close === "function") ctx.close().catch(() => {});
      this.ctx = null;
      this.master = null;
      this.compressor = null;
      this.musicBus = null;
      this.voiceBus = null;
      this.exportDestination = null;
      this.noiseBuffer = null;
      throw error;
    }
  }

  async unlock() {
    const ctx = await this.ensure();
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        return ctx;
      }
    }
    return ctx;
  }

  now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  get exportStream() {
    return this.exportDestination ? this.exportDestination.stream : null;
  }

  setVolumes({ music, voice } = {}) {
    if (music !== undefined && Number.isFinite(Number(music))) {
      this.volumes.music = clamp(Number(music), 0, 1);
    }
    if (voice !== undefined && Number.isFinite(Number(voice))) {
      this.volumes.voice = clamp(Number(voice), 0, 1);
    }
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx || !this.musicBus || !this.voiceBus) return;
    const now = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(this.volumes.music * MUSIC_SCALE, now, 0.025);
    this.voiceBus.gain.setTargetAtTime(this.volumes.voice, now, 0.025);
  }

  stopFilm() {
    stopRun(this.run);
    this.run = null;
  }

  stopClip() {
    const clip = this.clip;
    if (!clip) return;
    this.clip = null;
    silentStop(clip.source);
    silentDisconnect(clip.source, clip.gain);
  }

  stopAll() {
    this.stopFilm();
    this.stopClip();
  }

  playFilm({ project, timeline, buffers = new Map(), fromTime = 0 }) {
    this.stopFilm();
    const ctx = this.ctx;
    if (!ctx) throw new Error("Audio is not ready yet.");
    this.setVolumes({ music: project.music?.volume, voice: project.voiceVolume });

    const total = Math.max(0, Number(timeline?.total) || 0);
    const startAt = clamp(Number(fromTime) || 0, 0, Math.max(0, total - 0.001));
    const origin = ctx.currentTime + LEAD_IN;
    const run = { origin, startAt, total, groups: new Set(), stopped: false };
    this.run = run;
    if (total <= 0) return run;

    const music = project.song?.enabled
      ? planSong(project, timeline)
      : planMusic(project.music?.mood, total, project.seed);
    for (const event of music.events) {
      const eventEnd = event.time + event.dur;
      if (eventEnd <= startAt + 0.001) continue;
      const playFrom = Math.max(event.time, startAt);
      const playUntil = Math.min(eventEnd, total);
      const length = playUntil - playFrom;
      if (length <= 0.02) continue;
      const when = origin + (playFrom - startAt);
      const bus = event.type === "vocal" ? this.voiceBus : this.musicBus;
      scheduleEvent(ctx, bus, event, when, length, run, Math.max(0, startAt - event.time), this.noiseBuffer);
    }

    for (const entry of timeline.scenes || []) {
      const scene = entry.scene;
      if (!scene || !entry.narrationDuration) continue;
      const buffer = buffers.get(scene.id);
      if (!buffer) continue;
      const clipStart = entry.narrationStart;
      const clipEnd = clipStart + Math.min(entry.narrationDuration, buffer.duration);
      if (clipEnd <= startAt + 0.001) continue;
      const playFrom = Math.max(clipStart, startAt);
      const playUntil = Math.min(clipEnd, total);
      const length = playUntil - playFrom;
      if (length <= 0.02) continue;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = VOICE_CLIP_GAIN;
      source.connect(gain);
      gain.connect(this.voiceBus);
      try {
        source.start(origin + (playFrom - startAt), Math.max(0, playFrom - clipStart), length);
      } catch {
        silentDisconnect(source, gain);
        continue;
      }
      trackSources(run, [source], [source, gain]);
    }

    return run;
  }

  async playClip(buffer, { onEnded } = {}) {
    const ctx = await this.unlock();
    this.stopClip();
    this.applyVolumes();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = AUDITION_GAIN;
    source.connect(gain);
    gain.connect(this.voiceBus);
    const clip = { source, gain, onEnded };
    this.clip = clip;
    source.addEventListener(
      "ended",
      () => {
        if (this.clip === clip) this.clip = null;
        silentDisconnect(source, gain);
        try {
          onEnded?.();
        } catch {
          return;
        }
      },
      { once: true }
    );
    try {
      source.start();
    } catch (error) {
      if (this.clip === clip) this.clip = null;
      silentDisconnect(source, gain);
      throw error;
    }
    return clip;
  }

  async decode(arrayBuffer) {
    const ctx = await this.ensure();
    const copy = arrayBuffer instanceof ArrayBuffer ? arrayBuffer.slice(0) : arrayBuffer;
    return new Promise((resolve, reject) => {
      let settled = false;
      const succeed = (buffer) => {
        if (settled) return;
        settled = true;
        resolve(buffer);
      };
      const fail = (error) => {
        if (settled) return;
        settled = true;
        reject(error || new Error("Could not decode audio."));
      };
      try {
        const pending = ctx.decodeAudioData(copy, succeed, fail);
        if (pending && typeof pending.then === "function") pending.then(succeed).catch(fail);
      } catch (error) {
        fail(error);
      }
    });
  }
}
