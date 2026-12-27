import test from "node:test";
import assert from "node:assert/strict";
import { midiToFreq, planMusic } from "../assets/js/music.js";

test("midiToFreq maps A4 and octaves correctly", () => {
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
  assert.ok(Math.abs(midiToFreq(81) - 880) < 1e-9);
  assert.ok(Math.abs(midiToFreq(57) - 220) < 1e-9);
});

test("planMusic returns no events for none, unknown or invalid durations", () => {
  assert.deepEqual(planMusic("none", 20, 1).events, []);
  assert.deepEqual(planMusic("unknown", 20, 1).events, []);
  assert.deepEqual(planMusic("warm", 0, 1).events, []);
  assert.deepEqual(planMusic("warm", -3, 1).events, []);
  assert.equal(planMusic("warm", Number.NaN, 1).mood, "none");
});

test("planMusic is deterministic for a given mood, duration and seed", () => {
  const first = planMusic("pulse", 12, 42);
  const second = planMusic("pulse", 12, 42);
  assert.deepEqual(first, second);
  assert.equal(first.bpm, 108);
});

test("different seeds produce variation while keeping the arrangement complete", () => {
  const first = planMusic("warm", 26, 1);
  const second = planMusic("warm", 26, 2);
  assert.notDeepEqual(first, second);
  assert.ok(first.events.length > 20);
  assert.ok(second.events.length > 20);
});

test("warm music schedules pads, basses and plucks within the film duration", () => {
  const duration = 11.5;
  const plan = planMusic("warm", duration, 7);
  const types = new Set(plan.events.map((event) => event.type));
  assert.ok(types.has("pad"));
  assert.ok(types.has("bass"));
  assert.ok(types.has("pluck"));
  for (const event of plan.events) {
    assert.ok(event.time >= 0 && event.time < duration);
    assert.ok(event.dur > 0);
    assert.ok(event.gain > 0 && event.gain <= 1.1);
  }
  for (let index = 1; index < plan.events.length; index += 1) {
    assert.ok(plan.events[index].time >= plan.events[index - 1].time);
  }
  const pad = plan.events.find((event) => event.type === "pad");
  assert.ok(pad.notes.length >= 4);
  for (const note of pad.notes) {
    const frequency = midiToFreq(note);
    assert.ok(frequency > 50 && frequency < 2000);
  }
});

test("pulse adds kick, hat, bass, pluck and pad events", () => {
  const plan = planMusic("pulse", 8, 3);
  const types = new Set(plan.events.map((event) => event.type));
  for (const expected of ["pad", "bass", "pluck", "kick", "hat"]) assert.ok(types.has(expected), expected);
  assert.ok(plan.events.filter((event) => event.type === "hat").length >= 8);
  assert.ok(plan.events.filter((event) => event.type === "kick").length >= 2);
});

test("cinematic is sparser than pulse and includes low roots and high swells", () => {
  const cinematic = planMusic("cinematic", 30, 9);
  const pulse = planMusic("pulse", 30, 9);
  assert.ok(cinematic.events.length < pulse.events.length);
  assert.ok(cinematic.events.some((event) => event.type === "kick"));
  assert.ok(cinematic.events.some((event) => event.type === "pad" && event.notes[0] > 60));
  assert.ok(cinematic.events.every((event) => !event.midi || event.midi >= 29));
});
