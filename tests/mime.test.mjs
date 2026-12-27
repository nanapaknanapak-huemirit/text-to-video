import test from "node:test";
import assert from "node:assert/strict";
import {
  VIDEO_MIME_CANDIDATES,
  extensionForMime,
  formatBytes,
  pickAudioMime,
  pickVideoMime
} from "../assets/js/mime.js";

test("pickVideoMime returns null when nothing is supported or detection throws", () => {
  assert.equal(pickVideoMime(() => false), null);
  assert.equal(pickVideoMime(() => { throw new Error("no MediaRecorder"); }), null);
});

test("pickVideoMime prefers vp9 with opus, then falls back in order", () => {
  assert.equal(pickVideoMime(() => true), "video/webm;codecs=vp9,opus");
  const webmOnly = new Set(["video/webm", "video/webm;codecs=vp8,opus"]);
  assert.equal(pickVideoMime((type) => webmOnly.has(type)), "video/webm;codecs=vp8,opus");
  const mp4Only = new Set(["video/mp4;codecs=avc1.42E01E,mp4a.40.2"]);
  assert.equal(pickVideoMime((type) => mp4Only.has(type)), "video/mp4;codecs=avc1.42E01E,mp4a.40.2");
});

test("pickVideoMime keeps trying after a throwing probe", () => {
  const supported = "video/webm;codecs=vp8";
  const result = pickVideoMime((type) => {
    if (type !== supported) throw new Error("unsupported");
    return true;
  });
  assert.equal(result, supported);
});

test("pickVideoMime candidate list is stable and prefers WebM before MP4", () => {
  assert.ok(VIDEO_MIME_CANDIDATES.length >= 6);
  assert.ok(VIDEO_MIME_CANDIDATES.findIndex((type) => type === "video/webm") < VIDEO_MIME_CANDIDATES.findIndex((type) => type === "video/mp4"));
});

test("pickAudioMime supports WebM/Opus, MP4 and Ogg fallbacks", () => {
  assert.equal(pickAudioMime(() => true), "audio/webm;codecs=opus");
  assert.equal(pickAudioMime((type) => type === "audio/mp4"), "audio/mp4");
  assert.equal(pickAudioMime((type) => type === "audio/ogg;codecs=opus"), "audio/ogg;codecs=opus");
  assert.equal(pickAudioMime(() => false), null);
});

test("extensionForMime and formatBytes handle fallbacks", () => {
  assert.equal(extensionForMime("video/webm;codecs=vp9,opus"), "webm");
  assert.equal(extensionForMime("video/mp4;codecs=avc1"), "mp4");
  assert.equal(extensionForMime("something/else"), "webm");
  assert.equal(extensionForMime(null, "mp4"), "mp4");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
});
