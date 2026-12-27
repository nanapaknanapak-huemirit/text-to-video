import { planMusic, midiToFreq } from "./music.js";
import { clamp } from "./rng.js";

const LEAD_IN = 0.08;
const MUSIC_SCALE = 0.9;

function disconnectNodes(nodes) {
  for (const node of nodes) {
    try {
      node.disconnect();
    } catch {
      continue;
    }
  }
}

function registerGroup(run, sources, nodes) {
  const group = {
    sources,
    nodes,
    active: sources.length,
    cleaned: false,
    cleanup() {
      if (group.cleaned) return;
      group.cleaned = true;
      run.groups.delete(group);
      disconnectNodes(nodes);
    }
  };
  run.groups.add(group);
  for (const source of sources) {
    source.addEventListener(
      "ended",
      () => {
        group.active -= 1;
        if (group.active <= 0) group.cleanup();
      },
      { once: true }
    );
  }
  return group;
}

function clearRun(run) {
  if (!run || run.stopped) return;
  run.stopped = true;
  for (const group of [...run.groups]) {
    for (const source of group.sources) {
      try {
        source.stop();
      } catch {
        continue;
      }
    }
    group.cleanup();
  }
  run.groups.clear();
}

function scheduleEnvelope(param, when, peak, attack, total, release) {
  const safeTotal = Math.max(0.08, total);
  const safeAttack = Math.min(attack, safeTotal * 0.45);
  const safeRelease = Math.min(release, safeTotal * 0.55);
  const holdEnd = Math.max(when + safeAttack, when + safeTotal - safeRelease);
  const endAt = holdEnd + safeRelease;
  param.setValueAtTime(0.0001, when);
  param.linearRampToValueAtTime(Math.max(peak, 0.0001), when + safeAttack);
  param.setValueAtTime(Math.max(peak, 0.0001), holdEnd);
  param.exponentialRampToValueAtTime(0.0001, endAt);
  return endAt;
}

function schedulePad(ctx, destination, event, when, total, run, fromOffset) {
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(820, when);
  filter.frequency.linearRampToValueAtTime(1750, when + Math.min(2, total * 0.6));
  filter.Q.value = 0.5;

  const gain = ctx.createGain();
  gain.gain.value = 0;
  filter.connect(gain);
  gain.connect(destination);

  const attack = fromOffset > 0.02 ? 0.18 : 0.55;
  const endAt = scheduleEnvelope(gain.gain, when, event.gain ?? 1, attack, total, 0.85);

  const nodes = [filter, gain];
  const sources = [];
  for (const midi of event.notes || []) {
    const frequency = midiToFreq(midi);
    const triangle = ctx.createOscillator();
    triangle.type = "triangle";
    triangle.frequency.value = frequency;
    triangle.detune.value = -5;
    const triangleGain = ctx.createGain();
    triangleGain.gain.value = 0.018;
    triangle.connect(triangleGain);
    triangleGain.connect(filter);

    const sine = ctx.createOscillator();
    sine.type = "sine";
    sine.frequency.value = frequency;
    sine.detune.value = 7;
    const sineGain = ctx.createGain();
    sineGain.gain.value = 0.014;
    sine.connect(sineGain);
    sineGain.connect(filter);

    triangle.start(when);
    sine.start(when);
    triangle.stop(endAt + 0.04);
    sine.stop(endAt + 0.04);
    nodes.push(triangle, triangleGain, sine, sineGain);
    sources.push(triangle, sine);
  }
  if (sources.length) registerGroup(run, sources, nodes);
  else disconnectNodes(nodes);
}

function scheduleBass(ctx, destination, event, when, total, run, fromOffset) {
  const oscillator = ctx.createOscillator();
  oscillator.type = "triangle";
  oscillator.frequency.value = midiToFreq(event.midi);
  const sub = ctx.createOscillator();
  sub.type = "sine";
  sub.frequency.value = midiToFreq(event.midi);
  sub.detune.value = -6;

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 360;
  filter.Q.value = 0.7;

  const gain = ctx.createGain();
  gain.gain.value = 0;
  oscillator.connect(filter);
  sub.connect(filter);
  filter.connect(gain);
  gain.connect(destination);

  const attack = fromOffset > 0.02 ? 0.03 : 0.014;
  const peak = 0.11 * (event.gain ?? 1);
  const endAt = scheduleEnvelope(gain.gain, when, peak, attack, total, 0.16);

  oscillator.start(when);
  sub.start(when);
  oscillator.stop(endAt + 0.04);
  sub.stop(endAt + 0.04);
  registerGroup(run, [oscillator, sub], [oscillator, sub, filter, gain]);
}

function schedulePluck(ctx, destination, event, when, total, run) {
  const oscillator = ctx.createOscillator();
  oscillator.type = "triangle";
  oscillator.frequency.value = midiToFreq(event.midi);
  const harmonic = ctx.createOscillator();
  harmonic.type = "sine";
  harmonic.frequency.value = midiToFreq(event.midi + 12);
  const harmonicGain = ctx.createGain();
  harmonicGain.gain.value = 0.18;

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(3600, when);
  filter.frequency.exponentialRampToValueAtTime(1200, when + Math.max(0.05, total));
  filter.Q.value = 0.8;

  const gain = ctx.createGain();
  const peak = 0.085 * (event.gain ?? 1);
  const duration = Math.max(0.08, Math.min(total, 1.4));
  const endAt = when + duration;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(peak, when + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, endAt);

  oscillator.connect(filter);
  harmonic.connect(harmonicGain);
  harmonicGain.connect(filter);
  filter.connect(gain);
  gain.connect(destination);

  oscillator.start(when);
  harmonic.start(when);
  oscillator.stop(endAt + 0.04);
  harmonic.stop(endAt + 0.04);
  registerGroup(run, [oscillator, harmonic], [oscillator, harmonic, harmonicGain, filter, gain]);
}

function scheduleKick(ctx, destination, event, when, total, run) {
  const oscillator = ctx.createOscillator();
  oscillator.type = "sine";
  const duration = Math.max(0.12, Math.min(total, 0.34));
  oscillator.frequency.setValueAtTime(138, when);
  oscillator.frequency.exponentialRampToValueAtTime(44, when + duration * 0.7);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(0.3 * (event.gain ?? 1), when + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  oscillator.connect(gain);
  gain.connect(destination);
  oscillator.start(when);
  oscillator.stop(when + duration + 0.03);
  registerGroup(run, [oscillator], [oscillator, gain]);
}

function scheduleHat(ctx, destination, event, when, total, run, noiseBuffer) {
  if (!noiseBuffer) return;
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 6800;
  const gain = ctx.createGain();
  const duration = Math.max(0.035, Math.min(total, 0.075));
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(0.036 * (event.gain ?? 1), when + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  source.start(when);
  source.stop(when + duration + 0.02);
  registerGroup(run, [source], [source, filter, gain]);
}

function scheduleMusicEvent(ctx, destination, event, when, total, run, fromOffset, noiseBuffer) {
  if (event.type === "kick" || event.type === "hat") {
    if (fromOffset > 0.02) return;
    if (event.type === "kick") scheduleKick(ctx, destination, event, when, total, run);
    else scheduleHat(ctx, destination, event, when, total, run, noiseBuffer);
    return;
  }
  if (event.type === "pluck") {
    if (fromOffset > 0.04) return;
    schedulePluck(ctx, destination, event, when, total, run);
    return;
  }
  if (event.type === "bass") {
    if (total < 0.08) return;
    scheduleBass(ctx, destination, event, when, total, run, fromOffset);
    return;
  }
  if (event.type === "pad") {
    if (total < 0.12) return;
    schedulePad(ctx, destination, event, when, total, run, fromOffset);
  }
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
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctor) throw new Error("This browser does not support Web Audio.");
    const ctx = new Ctor({ latencyHint: "interactive" });
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 1;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -18;
    this.compressor.knee.value = 20;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.2;

    this.musicBus = ctx.createGain();
    this.voiceBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.voiceBus.connect(this.master);
    this.master.connect(this.compressor);
    this.compressor.connect(ctx.destination);

    if (ctx.createMediaStreamDestination) {
      try {
        this.exportDestination = ctx.createMediaStreamDestination();
        this.compressor.connect(this.exportDestination);
      } catch {
        this.exportDestination = null;
      }
    }

    const length = Math.floor(ctx.sampleRate * 0.35);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x1234567;
    for (let index = 0; index < length; index += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[index] = (seed / 4294967296) * 2 - 1;
    }
    this.noiseBuffer = buffer;
    this.applyVolumes();
    return ctx;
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
    return this.ctx?.currentTime || 0;
  }

  get exportStream() {
    return this.exportDestination?.stream || null;
  }

  setVolumes({ music, voice } = {}) {
    if (Number.isFinite(Number(music))) this.volumes.music = clamp(Number(music), 0, 1);
    if (Number.isFinite(Number(voice))) this.volumes.voice = clamp(Number(voice), 0, 1);
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx || !this.musicBus || !this.voiceBus) return;
    const now = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(this.volumes.music * MUSIC_SCALE, now, 0.025);
    this.voiceBus.gain.setTargetAtTime(this.volumes.voice, now, 0.025);
  }

  stopFilm() {
    clearRun(this.run);
    this.run = null;
  }

  stopClip() {
    const clip = this.clip;
    this.clip = null;
    if (!clip) return;
    try {
      clip.source.stop();
    } catch {
      disconnectNodes([clip.source, clip.gain]);
      return;
    }
    disconnectNodes([clip.source, clip.gain]);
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

    const plan = planMusic(project.music?.mood, total, project.seed);
    for (const event of plan.events) {
      const eventEnd = event.time + event.dur;
      if (eventEnd <= startAt + 0.001) continue;
      const playFrom = Math.max(event.time, startAt);
      const playUntil = Math.min(eventEnd, total);
      const length = playUntil - playFrom;
      if (length <= 0.02) continue;
      const when = origin + (playFrom - startAt);
      const fromOffset = Math.max(0, startAt - event.time);
      scheduleMusicEvent(ctx, this.musicBus, event, when, length, run, fromOffset, this.noiseBuffer);
    }

    for (const entry of timeline.scenes || []) {
      if (!entry.narrationDuration) continue;
      const buffer = buffers.get(entry.scene.id);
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
      gain.gain.value = 0.92;
      source.connect(gain);
      gain.connect(this.voiceBus);
      const when = origin + (playFrom - startAt);
      const offset = Math.max(0, playFrom - clipStart);
      try {
        source.start(when, offset, length);
      } catch {
        disconnectNodes([source, gain]);
        continue;
      }
      registerGroup(run, [source], [source, gain]);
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
    gain.gain.value = 0.94;
    source.connect(gain);
    gain.connect(this.voiceBus);
    const clip = { source, gain, onEnded };
    this.clip = clip;
    source.addEventListener(
      "ended",
      () => {
        if (this.clip === clip) this.clip = null;
        disconnectNodes([source, gain]);
        try {
          onEnded?.();
        } catch {
          return;
        }
      },
      { once: true }
    );
    source.start();
    return clip;
  }

  async decode(arrayBuffer) {
    const ctx = await this.ensure();
    const copy = arrayBuffer instanceof ArrayBuffer ? arrayBuffer.slice(0) : arrayBuffer;
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (buffer) => {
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
        const maybe = ctx.decodeAudioData(copy, done, fail);
        if (maybe && typeof maybe.then === "function") maybe.then(done).catch(fail);
      } catch (error) {
        fail(error);
      }
    });
  }
}
