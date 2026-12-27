export const SAMPLE_SCRIPTS = Object.freeze([
  Object.freeze({
    id: "manifesto",
    title: "A sentence is enough",
    theme: "aurora",
    music: "warm",
    ratio: "9:16",
    text: `Every film starts with a sentence.

Not a camera. Not a crew. Just a thought you dare to write down.

*Say it plainly.*

Then shape it into scenes, give it motion, and add a little sound.

Kinetext is a *film-making-friendly platform* that turns text into video.`
  }),
  Object.freeze({
    id: "launch",
    title: "Launch day",
    theme: "neon",
    music: "pulse",
    ratio: "9:16",
    text: `Your next idea does not need a film crew.

It needs *one clear line* and somewhere to begin.

Type it in. We turn it into scenes, motion, and sound.

No cameras. No timelines. No waiting.

*Press play.*`
  }),
  Object.freeze({
    id: "midnight",
    title: "Midnight city",
    theme: "sunset",
    music: "cinematic",
    ratio: "9:16",
    text: `At midnight the city edits itself.

Streetlights become *scene changes*.

Every window holds a frame.

Say the thing you have been carrying.

Let it *move*.`
  }),
  Object.freeze({
    id: "quiet",
    title: "The quiet take",
    theme: "noir",
    music: "cinematic",
    ratio: "16:9",
    text: `Nobody remembers the camera.

They remember the *feeling*.

So say the true thing.

Keep it short.

Let it land.`
  })
]);

export function getSample(id) {
  return SAMPLE_SCRIPTS.find((sample) => sample.id === id) || null;
}
