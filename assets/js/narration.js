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
  const supportedType = type.startsWith("audio/");
  const supportedName = /\.(mp3|wav|m4a|aac|ogg|oga|opus|webm|flac)$/.test(name);
  if (!supportedType && !supportedName) {
    throw new Error("Choose an audio file such as MP3, WAV, M4A, OGG, or WebM.");
  }
  return file;
}

export function narrationTooLong(duration) {
  return Number(duration) > LIMITS.narrationSeconds + LIMITS.narrationTolerance;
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
      if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
        throw new Error("Microphone access was blocked. Allow it in your browser or upload an audio file instead.");
      }
      if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
        throw new Error("No microphone was found. Upload an audio file instead.");
      }
      if (error?.name === "NotReadableError") {
        throw new Error("The microphone is busy or unavailable. Close the other app and try again.");
      }
      throw error;
    }

    this.stream = stream;
    this.chunks = [];
    this.cancelled = false;
    this.autoStopping = false;
    this.finished = false;
    this.stopPromise = null;
    this.resolveStop = null;

    const mimeType = pickAudioMime();
    let recorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 128000 }) : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch (error) {
        this.releaseStream();
        throw error;
      }
    }

    this.recorder = recorder;
    this.startedAt = performance.now();
    this.state = "recording";

    recorder.addEventListener("dataavailable", (event) => {
      if (event.data && event.data.size) this.chunks.push(event.data);
    });
    recorder.addEventListener("error", (event) => {
      const error = event.error || new Error("Recording failed.");
      this.fail(error);
    });
    recorder.addEventListener("stop", () => this.finish());

    try {
      recorder.start(200);
    } catch (error) {
      this.cleanup();
      this.state = "idle";
      throw error;
    }

    this.onTick?.(0, this.maxSeconds);
    this.tickTimer = globalThis.setInterval(() => {
      if (this.state !== "recording") return;
      const elapsed = (performance.now() - this.startedAt) / 1000;
      this.onTick?.(Math.min(elapsed, this.maxSeconds), this.maxSeconds);
      if (elapsed >= this.maxSeconds && !this.autoStopping) {
        this.autoStopping = true;
        this.stop().catch((error) => this.fail(error));
      }
    }, 100);
  }

  stop() {
    if (this.state === "idle") return Promise.resolve(null);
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
    try {
      if (recorder.state !== "inactive") recorder.stop();
      else this.finish();
    } catch (error) {
      this.fail(error);
      return this.stopPromise;
    }
    this.releaseStream();
    return this.stopPromise;
  }

  cancel() {
    if (this.state === "idle") return;
    this.cancelled = true;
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
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          continue;
        }
      }
    }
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
    const chunks = this.chunks;
    const elapsed = this.startedAt ? Math.min((performance.now() - this.startedAt) / 1000, this.maxSeconds) : 0;
    const type = recorder?.mimeType || chunks[0]?.type || "audio/webm";
    const cancelled = this.cancelled;
    this.cleanup();
    this.state = "idle";
    this.chunks = [];
    const result = cancelled ? null : { blob: new Blob(chunks, { type }), mimeType: type, durationHint: elapsed };
    const resolve = this.resolveStop;
    this.resolveStop = null;
    this.stopPromise = null;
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
