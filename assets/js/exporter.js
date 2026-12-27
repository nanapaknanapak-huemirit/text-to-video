import { FRAME_RATE, RATIOS } from "./constants.js";
import { extensionForMime, pickVideoMime } from "./mime.js";
import { createFilmRenderer, loadFonts } from "./render.js";

export class ExportCancelledError extends Error {
  constructor(message = "Export cancelled.") {
    super(message);
    this.name = "ExportCancelledError";
  }
}

export function videoExportSupported() {
  return (
    typeof MediaRecorder !== "undefined" &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function" &&
    Boolean(pickVideoMime())
  );
}

function stopVideoTracks(streams) {
  for (const stream of streams) {
    if (!stream) continue;
    for (const track of stream.getVideoTracks()) {
      try {
        track.stop();
      } catch {
        continue;
      }
    }
  }
}

function createRecorder(stream, mime, bitrate) {
  try {
    return new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: bitrate,
      audioBitsPerSecond: 128_000
    });
  } catch {
    return new MediaRecorder(stream, { mimeType: mime });
  }
}

export async function exportFilm({ project, timeline, audio, buffers = new Map(), signal, onProgress, onStatus }) {
  if (signal?.aborted) throw new ExportCancelledError("Export cancelled.");
  if (!videoExportSupported()) {
    throw new Error("Video export is not supported in this browser. Try a recent Chrome, Edge, or Firefox.");
  }
  if (!timeline || timeline.total <= 0 || !timeline.scenes.length) {
    throw new Error("Add at least one scene before exporting.");
  }
  if (document.visibilityState === "hidden") {
    throw new ExportCancelledError("Keep this tab visible while exporting, then try again.");
  }

  const mime = pickVideoMime();
  const spec = RATIOS[project.ratio] || RATIOS["9:16"];
  await loadFonts();
  if (signal?.aborted) throw new ExportCancelledError("Export cancelled.");

  const canvas = document.createElement("canvas");
  canvas.width = spec.width;
  canvas.height = spec.height;
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.append(canvas);

  let renderer = null;
  let canvasStream = null;
  let mediaStream = null;
  let videoTrack = null;
  let recorder = null;
  let audioReady = false;
  const audioTracks = [];

  const releaseSetup = () => {
    stopVideoTracks([mediaStream, canvasStream]);
    videoTrack = null;
    canvasStream = null;
    mediaStream = null;
    canvas.remove();
  };

  try {
    renderer = createFilmRenderer(canvas);
    renderer.draw(project, timeline, 0);
    renderer.invalidateLayouts();

    try {
      await audio.unlock();
      audio.setVolumes({ music: project.music?.volume, voice: project.voiceVolume });
      const stream = audio.exportStream;
      if (stream && typeof stream.getAudioTracks === "function") {
        audioTracks.push(...stream.getAudioTracks());
      }
      audioReady = true;
    } catch {
      audioReady = false;
      audioTracks.length = 0;
    }

    if (signal?.aborted) throw new ExportCancelledError("Export cancelled.");

    canvasStream = canvas.captureStream(FRAME_RATE);
    videoTrack = canvasStream.getVideoTracks()[0] || null;
    if (!videoTrack) throw new Error("Could not capture the video export canvas.");
    const liveTracks = [videoTrack, ...audioTracks];
    mediaStream = new MediaStream(liveTracks);
    const bitrate = spec.width * spec.height >= 1920 * 1080 ? 10_000_000 : 8_000_000;
    recorder = createRecorder(mediaStream, mime, bitrate);
  } catch (error) {
    if (audioReady) {
      try {
        audio.stopAll();
      } catch {
        audioReady = false;
      }
    }
    releaseSetup();
    throw error;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let cancelled = false;
    let cancelMessage = "";
    let rafId = 0;
    let run = null;
    const chunks = [];
    const total = timeline.total;

    const onData = (event) => {
      if (event.data && event.data.size) chunks.push(event.data);
    };

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      signal?.removeEventListener("abort", onAbort);
      recorder.removeEventListener("dataavailable", onData);
      recorder.removeEventListener("error", onError);
      recorder.removeEventListener("stop", onStop);
      try {
        audio.stopAll();
      } catch {
        audioReady = false;
      }
      releaseSetup();
    };

    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {}
      }
      cleanup();
      reject(error);
    };

    const succeed = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const finishCancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new ExportCancelledError(cancelMessage || "Export cancelled."));
    };

    const cancelExport = (message) => {
      if (settled || cancelled) return;
      cancelled = true;
      cancelMessage = message;
      try {
        audio.stopAll();
      } catch {
        audioReady = false;
      }
      if (!recorder || recorder.state === "inactive") {
        finishCancel();
        return;
      }
      try {
        recorder.stop();
      } catch {
        finishCancel();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        cancelExport("Export cancelled because the tab was hidden. Keep this tab visible and try again.");
      }
    };

    const onPageHide = () => {
      cancelExport("Export cancelled because the page was left.");
    };

    const onAbort = () => {
      cancelExport("Export cancelled.");
    };

    const onError = (event) => {
      fail(event.error || new Error("The video recorder stopped unexpectedly."));
    };

    const onStop = () => {
      if (cancelled) {
        finishCancel();
        return;
      }
      if (settled) return;
      const type = recorder.mimeType || mime;
      const blob = new Blob(chunks, { type });
      if (!blob.size) {
        fail(new Error("The recorder produced an empty file. Try a shorter film or another browser."));
        return;
      }
      onProgress?.({ time: total, total, progress: 1 });
      succeed({
        blob,
        mime: type,
        extension: extensionForMime(type),
        duration: total,
        width: spec.width,
        height: spec.height
      });
    };

    recorder.addEventListener("dataavailable", onData);
    recorder.addEventListener("error", onError);
    recorder.addEventListener("stop", onStop);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    signal?.addEventListener("abort", onAbort, { once: true });

    if (signal?.aborted) {
      finishCancel();
      return;
    }

    try {
      recorder.start(250);
    } catch (error) {
      fail(error);
      return;
    }

    const wallStartedAt = performance.now() / 1000;
    const wallOrigin = wallStartedAt + 0.08;
    if (audioReady) {
      try {
        run = audio.playFilm({ project, timeline, buffers, fromTime: 0 });
      } catch {
        run = null;
      }
      if (run && audio.ctx && audio.ctx.state !== "running") {
        try {
          audio.stopAll();
        } catch {
          audioReady = false;
        }
        run = null;
      }
    }

    const elapsedNow = () => {
      if (run && (!audio.ctx || audio.ctx.state === "running")) {
        return Math.max(0, audio.now() - run.origin);
      }
      return Math.max(0, performance.now() / 1000 - wallOrigin);
    };

    onStatus?.("Recording in real time. Keep this tab visible.");

    const frame = () => {
      if (settled || cancelled) return;
      try {
        const elapsed = elapsedNow();
        const time = Math.min(elapsed, total);
        renderer.draw(project, timeline, time);
        onProgress?.({ time, total, progress: Math.min(1, elapsed / total) });
        if (elapsed >= total + 0.03) {
          onStatus?.("Finishing video…");
          if (recorder.state !== "inactive") recorder.stop();
          return;
        }
        rafId = requestAnimationFrame(frame);
      } catch (error) {
        fail(error);
      }
    };
    rafId = requestAnimationFrame(frame);
  });
}
