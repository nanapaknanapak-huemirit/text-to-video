import test from "node:test";
import assert from "node:assert/strict";
import { buildTimeline, findSceneAt, formatTime, sceneBaseDuration, sceneDuration } from "../assets/js/timeline.js";
import { autoDurationForText, makeScene } from "../assets/js/script.js";

function projectWith(scenes) {
  return { scenes };
}

test("scene durations use auto text timing, fixed timing and narration extension", () => {
  const short = makeScene("Hello.");
  assert.equal(sceneBaseDuration(short), 2.2);
  assert.equal(sceneDuration(short), 2.2);

  const fixed = makeScene("Hello.", { durationMode: "fixed", duration: 4.2 });
  assert.equal(sceneBaseDuration(fixed), 4.2);

  const narrated = makeScene("A calm line with a little more to say.", {
    durationMode: "fixed",
    duration: 2,
    narration: { name: "Take 1", duration: 4 }
  });
  assert.equal(sceneDuration(narrated), 4.7);

  const roomy = makeScene("One two three four five six seven eight nine ten.", {
    durationMode: "fixed",
    duration: 8,
    narration: { name: "Take 1", duration: 2 }
  });
  assert.equal(sceneDuration(roomy), 8);
});

test("buildTimeline computes cumulative windows and narration starts", () => {
  const scenes = [
    makeScene("Hello.", { id: "a" }),
    makeScene("Fixed scene text.", { id: "b", durationMode: "fixed", duration: 4 }),
    makeScene("Narrated scene with words.", { id: "c", narration: { name: "Take", duration: 5 } })
  ];
  const timeline = buildTimeline(projectWith(scenes));
  assert.equal(timeline.scenes.length, 3);
  assert.equal(timeline.scenes[0].start, 0);
  assert.equal(timeline.scenes[0].end, 2.2);
  assert.equal(timeline.scenes[1].start, 2.2);
  assert.equal(timeline.scenes[1].duration, 4);
  assert.equal(timeline.scenes[1].end, 6.2);
  assert.equal(timeline.scenes[2].start, 6.2);
  assert.equal(timeline.scenes[2].narrationStart, 6.55);
  const expected = Math.max(autoDurationForText(scenes[2].text), 5.7);
  assert.equal(timeline.scenes[2].duration, expected);
  assert.equal(timeline.total, Number((6.2 + expected).toFixed(3)));
  assert.equal(timeline.tooLong, false);
});

test("buildTimeline accepts an empty scene list", () => {
  const timeline = buildTimeline({ scenes: [] });
  assert.equal(timeline.scenes.length, 0);
  assert.equal(timeline.total, 0);
  assert.equal(timeline.tooLong, false);
  assert.equal(findSceneAt(timeline, 3), null);
});

test("tooLong flags films past two minutes and allows exactly two minutes", () => {
  const make = (count) => projectWith(
    Array.from({ length: count }, (_, index) => makeScene(`Scene ${index + 1}.`, { durationMode: "fixed", duration: 12 }))
  );
  assert.equal(buildTimeline(make(10)).total, 120);
  assert.equal(buildTimeline(make(10)).tooLong, false);
  assert.equal(buildTimeline(make(11)).tooLong, true);
});

test("findSceneAt clamps at the edges and respects scene boundaries", () => {
  const scenes = [
    makeScene("One.", { durationMode: "fixed", duration: 2 }),
    makeScene("Two.", { durationMode: "fixed", duration: 3 })
  ];
  const timeline = buildTimeline(projectWith(scenes));
  assert.equal(findSceneAt(timeline, -5).index, 0);
  assert.equal(findSceneAt(timeline, 0).index, 0);
  assert.equal(findSceneAt(timeline, 1.999).index, 0);
  assert.equal(findSceneAt(timeline, 2).index, 1);
  assert.equal(findSceneAt(timeline, 4.999).index, 1);
  assert.equal(findSceneAt(timeline, 999).index, 1);
});

test("formatTime renders minutes and zero-padded seconds", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(7.9), "0:07");
  assert.equal(formatTime(65.2), "1:05");
  assert.equal(formatTime(600), "10:00");
  assert.equal(formatTime(-2), "0:00");
  assert.equal(formatTime("bad"), "0:00");
});
