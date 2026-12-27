import { LIMITS } from "./constants.js";
import { pickAudioMime } from "./mime.js";

export const NARRATION_UPLOAD_ACCEPT = "audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.webm,.flac";

export function canRecordNarration() {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined"
  );
}

export function validateNarrationFile(file) {
  if (!file) throw new Error("Choose an audio file to add.");
  if (file.size > LIMITS.uploadBytes) {
    const megabytes = Math.round(LIMITS.uploadBytes / (1024 * 1024));
    throw new Error(`Audio files must be ${megabytes} MB or smaller.`);
  }
  const type = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();
  const audioType = type.startsWith("audio/");
  const audioName = /\.(mp3|wav|m4a|aac|ogg|oga|opus|webm|flac)$/.test(name);
  if (!audioType && !audioName) {
    throw new Error("Choose an audio file such as MP3, WAV, M4A, OGG, or WebM.");
  }
  return file;
}

export function narrationTooLong(duration) {
  return Number(duration) > LIMITS.narrationSeconds + LIMITS.narrationTolerance;
}

function microphoneError(error) {
  if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
    return new Error("Microphone access was blocked. Allow it in your browser or upload an audio file instead.");
  }
  if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
    return new Error("No microphone was found. Upload an audio file instead.");
  }
  if (error?.name === "NotReadableError") {
    return new Error("The microphone is busy or unavailable. Close the other app and try again.");
  }
  return error;
}

export class NarrationRecorder {
  constructor({ maxSeconds = LIMITS.narrationSeconds, onTick, onFinished, onError } = {}) {
    this.maxSeconds = maxSeconds;
    this.onTick = onTick;
    this.onFinished = onFinished;
    this.onError = onError;
    this.state = "idle";
    this.recorder = null;
    this.stream = null;
    this.chunks = [];
    this.startedAt = 0;
    this.tickTimer = 0;
    this.stopPromise = null;
    this.resolveStop = null;
    this.cancelled = false;
    this.autoStopping = false;
    this.finished = false;
    this.requestId = 0;
  }

  get active() {
    return this.state === "recording" || this.state === "stopping";
  }

  elapsed() {
    if (!this.active || !this.startedAt) return 0;
    return Math.min((performance.now() - this.startedAt) / 1000, this.maxSeconds);
  }

  async start() {
    if (this.state !== "idle") throw new Error("A recording is already in progress.");
    if (!canRecordNarration()) {
      throw new Error("Recording is not available in this browser. Upload an audio file instead.");
    }
    const requestId = ++this.requestId;
    this.state = "requesting";
    this.cancelled = false;
    this.finished = false;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (error) {
      if (this.requestId === requestId) this.state = "idle";
      throw microphoneError(error);
    }
    if (this.state !== "requesting" || this.requestId !== requestId || this.cancelled) {
      stopTracks(stream);
      return;
    }

    this.stream = stream;
    this.chunks = [];
    this.startedAt = performance.now();
    const mimeType = pickAudioMime();
    let recorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 128000 })
        : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch (error) {
        this.cleanup();
        this.state = "idle";
        throw error;
      }
    }

    this.recorder = recorder;
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data && event.data.size) this.chunks.push(event.data);
    });
    recorder.addEventListener("error", (event) => {
      this.fail(event.error || new Error("Recording failed."));
    });
    recorder.addEventListener("stop", () => this.finish());

    try {
      recorder.start(200);
    } catch (error) {
      this.cleanup();
      this.state = "idle";
      throw error;
    }

    this.state = "recording";
    this.onTick?.(0, this.maxSeconds);
    this.tickTimer = globalThis.setInterval(() => this.tick(), 100);
  }

  tick() {
    if (this.state !== "recording") return;
    const seconds = (performance.now() - this.startedAt) / 1000;
    this.onTick?.(Math.min(seconds, this.maxSeconds), this.maxSeconds);
    if (seconds >= this.maxSeconds && !this.autoStopping) {
      this.autoStopping = true;
      this.stop().catch((error) => this.fail(error));
    }
  }

  stop() {
    if (this.state === "idle" || this.state === "requesting") return Promise.resolve(null);
    if (this.stopPromise) return this.stopPromise;
    this.state = "stopping";
    globalThis.clearInterval(this.tickTimer);
    this.tickTimer = 0;
    this.stopPromise = new Promise((resolve) => {
      this.resolveStop = resolve;
    });
    const recorder = this.recorder;
    if (!recorder) {
      this.finish();
      return this.stopPromise;
    }
    this.releaseStream();
    try {
      if (recorder.state !== "inactive") recorder.stop();
      else this.finish();
    } catch (error) {
      this.fail(error);
    }
    return this.stopPromise;
  }

  cancel() {
    if (this.state === "idle" || this.finished) return;
    this.cancelled = true;
    if (this.state === "requesting") {
      this.requestId += 1;
      this.state = "idle";
      this.chunks = [];
      return;
    }
    this.state = "stopping";
    globalThis.clearInterval(this.tickTimer);
    this.tickTimer = 0;
    if (!this.stopPromise) {
      this.stopPromise = new Promise((resolve) => {
        this.resolveStop = resolve;
      });
    }
    const recorder = this.recorder;
    this.releaseStream();
    if (!recorder || recorder.state === "inactive") {
      this.finish();
      return;
    }
    try {
      recorder.stop();
    } catch {
      this.finish();
    }
  }

  releaseStream() {
    stopTracks(this.stream);
    this.stream = null;
  }

  cleanup() {
    globalThis.clearInterval(this.tickTimer);
    this.tickTimer = 0;
    this.releaseStream();
    this.recorder = null;
    this.startedAt = 0;
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    const recorder = this.recorder;
    const chunks = this.chunks.slice();
    const elapsed = this.startedAt ? Math.min((performance.now() - this.startedAt) / 1000, this.maxSeconds) : 0;
    const type = recorder?.mimeType || chunks[0]?.type || "audio/webm";
    const result = this.cancelled
      ? null
      : { blob: new Blob(chunks, { type }), mimeType: type, durationHint: elapsed };
    const resolve = this.resolveStop;
    this.resolveStop = null;
    this.stopPromise = null;
    this.cleanup();
    this.state = "idle";
    this.chunks = [];
    resolve?.(result);
    this.onFinished?.(result);
  }

  fail(error) {
    if (this.finished) return;
    this.finished = true;
    const resolve = this.resolveStop;
    this.resolveStop = null;
    this.stopPromise = null;
    this.cleanup();
    this.state = "idle";
    this.chunks = [];
    resolve?.(null);
    this.onError?.(error);
  }
}

function stopTracks(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      continue;
    }
  }
}
