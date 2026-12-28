import {
  ANIMATIONS,
  ANIMATION_IDS,
  DEFAULT_MUSIC_VOLUME,
  FRAME_RATE,
  LIMITS,
  MUSIC_MOODS,
  MUSIC_IDS,
  RATIOS
} from "./constants.js";
import { THEMES, getTheme } from "./themes.js";
import { SAMPLE_SCRIPTS, getSample } from "./samples.js";
import {
  makeScene,
  normalizeNarrationMeta,
  normalizeSceneText,
  normalizeScriptText,
  parseScript
} from "./script.js";
import { buildTimeline, findSceneAt, formatTime, sceneBaseDuration, sceneDuration } from "./timeline.js";
import { normalizeProject, createDefaultProject, slugify, countNarratedScenes } from "./state.js";
import { createFilmRenderer, loadFonts } from "./render.js";
import { AudioEngine } from "./audio.js";
import {
  NARRATION_UPLOAD_ACCEPT,
  NarrationRecorder,
  canRecordNarration,
  narrationTooLong,
  validateNarrationFile
} from "./narration.js";
import { exportFilm, videoExportSupported } from "./exporter.js";
import { formatBytes } from "./mime.js";
import {
  clearNarrationBlobs,
  clearSavedProject,
  deleteNarrationBlob,
  listNarrationIds,
  loadNarrationBlob,
  loadProject,
  pruneNarrationBlobs,
  saveNarrationBlob,
  saveProject
} from "./storage.js";
import { clamp } from "./rng.js";
import { SONG_GENRES, analyzeSong, blendLabel, composeSong, formatSongSummary, normalizeSong, songBpm } from "./song.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const TABS = ["script", "song", "scenes", "look", "sound"];
const IDS = [
  "preview-canvas",
  "stage",
  "studio-app",
  "studio-film-title",
  "preview-width-badge",
  "preview-scene",
  "canvas-play",
  "preview-empty",
  "preview-play",
  "preview-time",
  "preview-prev",
  "preview-next",
  "preview-loop",
  "preview-range",
  "scene-markers",
  "export-button",
  "export-cancel",
  "export-note",
  "export-progress",
  "export-bar-fill",
  "export-status",
  "export-result",
  "download-again",
  "save-status",
  "reset-project",
  "editor-panel",
  "tab-script",
  "tab-song",
  "tab-scenes",
  "tab-look",
  "tab-sound",
  "panel-script",
  "panel-song",
  "panel-scenes",
  "panel-look",
  "panel-sound",
  "script-title",
  "script-input",
  "script-count",
  "script-dirty",
  "build-storyboard",
  "clear-script",
  "sample-list",
  "song-lyrics",
  "song-lyrics-count",
  "song-genre-grid",
  "song-blend-summary",
  "song-summary",
  "build-song",
  "disable-song",
  "timing-summary",
  "timing-warning",
  "add-scene",
  "scenes-empty",
  "scenes-empty-action",
  "scenes-list",
  "theme-grid",
  "ratio-grid",
  "look-resolution",
  "seed-input",
  "shuffle-seed",
  "music-grid",
  "music-volume",
  "music-volume-label",
  "voice-volume",
  "voice-volume-label",
  "audio-summary",
  "go-scenes-audio",
  "narration-upload",
  "toast-region"
];

function camelName(value) {
  return value.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "html") node.innerHTML = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key === "style" && typeof value === "object") Object.assign(node.style, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else if (key === "for" || key.includes("-") || key.startsWith("aria") || key === "role") {
      node.setAttribute(key, value === true ? "" : String(value));
    } else if (key in node) node[key] = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function svgIcon(name, className = "icon") {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(SVG_NAMESPACE, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function errorMessage(error, fallback = "Something went wrong.") {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error.message === "string" && error.message.trim()) return error.message.trim();
  return fallback;
}

function mergeSceneEdits(previous, fresh) {
  const pools = new Map();
  const claimed = new Set();
  for (const oldScene of previous) {
    if (!pools.has(oldScene.text)) pools.set(oldScene.text, []);
    pools.get(oldScene.text).push(oldScene);
  }
  return fresh.map((candidate) => {
    const matches = pools.get(candidate.text) || [];
    const match = matches.find((item) => !claimed.has(item));
    if (!match) return candidate;
    claimed.add(match);
    return { ...match, text: candidate.text };
  });
}

function sampleAsProject(sample) {
  return normalizeProject({
    title: sample.title,
    script: sample.text,
    ratio: sample.ratio,
    theme: sample.theme,
    seed: Math.floor(Math.random() * 999999) + 1,
    scenes: parseScript(sample.text),
    music: { mood: sample.music, volume: DEFAULT_MUSIC_VOLUME },
    voiceVolume: 1
  });
}

class Studio {
  constructor() {
    this.dom = {};
    this.project = normalizeProject(createDefaultProject());
    this.timeline = buildTimeline(this.project);
    this.renderer = null;
    this.audio = new AudioEngine();
    this.buffers = new Map();
    this.selectedSceneId = null;
    this.previewTime = 0;
    this.playing = false;
    this.loop = false;
    this.activeTab = "script";
    this.scriptDirty = false;
    this.storyboardTouched = false;
    this.saveTimer = 0;
    this.lastActiveSceneId = null;
    this.lastTransportSync = 0;
    this.playback = null;
    this.playToken = 0;
    this.rafId = 0;
    this.recorder = null;
    this.recordingSceneId = null;
    this.recordingPending = false;
    this.clipSceneId = null;
    this.clipRequest = 0;
    this.uploadSceneId = null;
    this.exportState = {
      supported: false,
      busy: false,
      controller: null,
      lastUrl: "",
      lastName: "",
      showProgress: false
    };
  }

  async init() {
    this.cacheDom();
    this.exportState.supported = videoExportSupported();
    this.project = loadProject();
    this.timeline = buildTimeline(this.project);
    this.selectedSceneId = this.project.scenes[0]?.id || null;
    this.previewTime = this.timeline.scenes[0] ? this.previewTimeFor(this.timeline.scenes[0]) : 0;
    this.dom.narrationUpload.accept = NARRATION_UPLOAD_ACCEPT;
    this.buildOptionGrids();
    this.bindEvents();
    try {
      await loadFonts();
    } catch {
      this.renderer = null;
    }
    this.renderer = createFilmRenderer(this.dom.previewCanvas);
    this.applyProject();
    await this.reconcileNarrationStorage();
    this.registerServiceWorker();
  }

  cacheDom() {
    for (const id of IDS) this.dom[camelName(id)] = document.getElementById(id);
    this.dom.panels = {
      script: this.dom.panelScript,
      song: this.dom.panelSong,
      scenes: this.dom.panelScenes,
      look: this.dom.panelLook,
      sound: this.dom.panelSound
    };
    this.dom.tabs = {
      script: this.dom.tabScript,
      song: this.dom.tabSong,
      scenes: this.dom.tabScenes,
      look: this.dom.tabLook,
      sound: this.dom.tabSound
    };
  }

  buildOptionGrids() {
    this.dom.themeGrid.replaceChildren();
    for (const theme of THEMES) {
      const swatches = element("span", { class: "theme-swatches", "aria-hidden": "true" });
      for (const color of theme.swatch) {
        const chip = element("i", { class: "swatch" });
        chip.style.backgroundColor = color;
        swatches.append(chip);
      }
      this.dom.themeGrid.append(
        element(
          "button",
          { type: "button", class: "choice-card theme-card", dataset: { theme: theme.id }, "aria-pressed": "false" },
          swatches,
          element("span", { class: "choice-copy" }, element("strong", { text: theme.name }), element("span", { text: theme.blurb }))
        )
      );
    }

    this.dom.ratioGrid.replaceChildren();
    for (const spec of Object.values(RATIOS)) {
      this.dom.ratioGrid.append(
        element(
          "button",
          { type: "button", class: "choice-card ratio-card", dataset: { ratio: spec.id }, "aria-pressed": "false" },
          element("span", { class: "ratio-shape", dataset: { orientation: spec.orientation }, "aria-hidden": "true" }),
          element(
            "span",
            { class: "choice-copy" },
            element("strong", { text: spec.label }),
            element("span", { text: `${spec.id} · ${spec.width} × ${spec.height}` })
          )
        )
      );
    }

    this.dom.musicGrid.replaceChildren();
    for (const mood of MUSIC_MOODS) {
      this.dom.musicGrid.append(
        element(
          "button",
          { type: "button", class: "choice-card music-card", dataset: { mood: mood.id }, "aria-pressed": "false" },
          element("span", { class: "music-mark", "aria-hidden": "true" }, svgIcon(mood.id === "none" ? "mute" : "music")),
          element("span", { class: "choice-copy" }, element("strong", { text: mood.label }), element("span", { text: mood.blurb }))
        )
      );
    }

    this.dom.songGenreGrid.replaceChildren();
    for (const genre of SONG_GENRES) {
      this.dom.songGenreGrid.append(
        element(
          "button",
          { type: "button", class: "choice-card genre-card", dataset: { genre: genre.id }, "aria-pressed": "false" },
          element(
            "span",
            { class: "choice-copy" },
            element("strong", { text: `${genre.name} · ${genre.bpm} BPM` }),
            element("span", { text: genre.blurb })
          )
        )
      );
    }

    this.dom.sampleList.replaceChildren();
    for (const sample of SAMPLE_SCRIPTS) {
      this.dom.sampleList.append(
        element(
          "button",
          { type: "button", class: "sample-chip", dataset: { sample: sample.id } },
          svgIcon("film"),
          element(
            "span",
            { class: "sample-chip-copy" },
            element("strong", { text: sample.title }),
            element("span", { text: `${getTheme(sample.theme).name} · ${sample.ratio}` })
          )
        )
      );
    }
  }

  getScene(sceneId) {
    return this.project.scenes.find((scene) => scene.id === sceneId) || null;
  }

  sceneEntry(sceneId) {
    return this.timeline.scenes.find((entry) => entry.scene.id === sceneId) || null;
  }

  clampTime(value) {
    const max = Math.max(0, this.timeline.total - 0.0001);
    return clamp(Number(value) || 0, 0, max);
  }

  previewTimeFor(entry) {
    const offset = Math.min(2, Math.max(0.35, entry.duration * 0.5));
    return Math.min(entry.start + offset, Math.max(entry.start, entry.end - 0.26));
  }

  entryAt(time) {
    if (!this.timeline.scenes.length) return null;
    return findSceneAt(this.timeline, clamp(Number(time) || 0, 0, Math.max(0, this.timeline.total - 0.0001)));
  }

  clampDuration(value, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return this.clampDuration(fallback, LIMITS.fixedDurationMin);
    return Math.round(clamp(number, LIMITS.fixedDurationMin, LIMITS.fixedDurationMax) * 10) / 10;
  }

  setSaveStatus(message, status) {
    this.dom.saveStatus.textContent = message;
    this.dom.saveStatus.dataset.state = status;
  }

  scheduleSave(delay = 350) {
    globalThis.clearTimeout(this.saveTimer);
    this.setSaveStatus("Saving…", "saving");
    this.saveTimer = globalThis.setTimeout(() => this.saveNow(), delay);
  }

  saveNow() {
    globalThis.clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    const saved = saveProject(this.project);
    this.setSaveStatus(saved ? "Saved locally" : "Local saving unavailable", saved ? "saved" : "warning");
    return saved;
  }

  toast(message, tone = "info") {
    const region = this.dom.toastRegion;
    if (!region) return;
    while (region.children.length >= 3) region.firstElementChild?.remove();
    const node = element(
      "div",
      { class: `toast toast-${tone}`, role: tone === "error" ? "alert" : "status" },
      message
    );
    region.append(node);
    const timeout = tone === "error" ? 6200 : 4200;
    globalThis.setTimeout(() => {
      node.classList.add("is-leaving");
      globalThis.setTimeout(() => node.remove(), 240);
    }, timeout);
  }

  setTab(tab, { focus = false, force = false } = {}) {
    if (!TABS.includes(tab)) return;
    if (!force && this.exportState.busy) return;
    if (!force && this.recordingSceneId && tab !== "scenes") {
      this.toast("Stop recording before leaving Scenes.", "warn");
      return;
    }
    this.activeTab = tab;
    for (const key of TABS) {
      const selected = key === tab;
      const button = this.dom.tabs[key];
      const panel = this.dom.panels[key];
      button.classList.toggle("is-active", selected);
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
    }
    if (focus) this.dom.tabs[tab].focus();
  }

  syncScriptMeta() {
    const raw = this.project.script;
    const locked = this.exportState.busy || Boolean(this.recordingSceneId);
    this.dom.scriptCount.textContent = `${raw.length} / ${LIMITS.scriptChars}`;
    this.dom.scriptDirty.hidden = !this.scriptDirty;
    this.dom.buildStoryboard.disabled = !normalizeScriptText(raw) || locked;
    this.dom.clearScript.disabled = (!raw && this.project.scenes.length === 0) || locked;
  }

  syncLockedControls() {
    const locked = this.exportState.busy || Boolean(this.recordingSceneId);
    const recording = Boolean(this.recordingSceneId);
    this.dom.buildStoryboard.disabled = !normalizeScriptText(this.project.script) || locked;
    this.dom.clearScript.disabled = (!this.project.script && this.project.scenes.length === 0) || locked;
    this.dom.addScene.disabled = this.project.scenes.length >= LIMITS.scenes || locked;
    this.dom.scenesEmptyAction.disabled = locked;
    this.dom.goScenesAudio.disabled = locked;
    this.dom.narrationUpload.disabled = locked;
    this.dom.seedInput.disabled = this.exportState.busy;
    this.dom.shuffleSeed.disabled = locked;
    this.dom.resetProject.disabled = locked;
    this.dom.scriptInput.disabled = recording || this.exportState.busy;
    this.dom.scriptTitle.disabled = recording || this.exportState.busy;
    for (const key of TABS) {
      this.dom.tabs[key].disabled = this.exportState.busy || (recording && key !== "scenes");
    }
    if (recording) this.setTab("scenes", { force: true });
    this.syncSongUi();
  }

  syncSongUi() {
    const raw = String(this.project.song?.lyrics ?? "");
    const locked = this.exportState.busy || Boolean(this.recordingSceneId);
    this.dom.songLyricsCount.textContent = `${raw.length} / ${LIMITS.lyricsChars}`;
    this.dom.songLyrics.disabled = locked;
    this.dom.buildSong.disabled = !raw.trim() || locked;
    this.dom.disableSong.hidden = !this.project.song?.enabled;
    this.dom.disableSong.disabled = locked;
    for (const button of this.dom.songGenreGrid.querySelectorAll("[data-genre]")) {
      const active = this.project.song.genres.includes(button.dataset.genre);
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
      button.disabled = locked;
    }
    this.dom.songBlendSummary.textContent = blendLabel(this.project.song.genres);
    const analysis = analyzeSong({ lyrics: raw, genres: this.project.song.genres }, this.project.seed);
    this.dom.songSummary.textContent = formatSongSummary(analysis);
    this.dom.songSummary.classList.toggle("is-warning", analysis.warnings.length > 0);
    this.updateAudioSummary();
  }

  syncThemeSelection() {
    for (const button of this.dom.themeGrid.querySelectorAll("[data-theme]")) {
      const active = button.dataset.theme === this.project.theme;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  syncRatioSelection() {
    for (const button of this.dom.ratioGrid.querySelectorAll("[data-ratio]")) {
      const active = button.dataset.ratio === this.project.ratio;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  syncMusicSelection() {
    for (const button of this.dom.musicGrid.querySelectorAll("[data-mood]")) {
      const active = button.dataset.mood === this.project.music.mood;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  syncVolumeLabels() {
    const music = Math.round(this.project.music.volume * 100);
    const voice = Math.round(this.project.voiceVolume * 100);
    this.dom.musicVolume.value = String(music);
    this.dom.voiceVolume.value = String(voice);
    this.dom.musicVolumeLabel.textContent = `${music}%`;
    this.dom.voiceVolumeLabel.textContent = `${voice}%`;
    this.dom.musicVolume.disabled = this.project.music.mood === "none";
  }

  applyRatio(ratio) {
    const spec = RATIOS[ratio] || RATIOS["9:16"];
    this.dom.previewCanvas.width = spec.previewWidth;
    this.dom.previewCanvas.height = spec.previewHeight;
    this.dom.stage.dataset.orientation = spec.orientation;
    this.dom.lookResolution.textContent = `${spec.width} × ${spec.height} · ${ratio}`;
    this.dom.previewWidthBadge.textContent = `${spec.width} × ${spec.height}`;
    this.renderer?.invalidateLayouts();
  }

  updateAudioSummary() {
    if (this.project.song?.enabled) {
      this.dom.audioSummary.textContent = `Song mode on · ${blendLabel(this.project.song.genres)} blend · ${songBpm(this.project.song.genres)} BPM. The film music bed is paused; the song mix plays with synthesized vocals.`;
      return;
    }
    const mood = MUSIC_MOODS.find((item) => item.id === this.project.music.mood) || MUSIC_MOODS[0];
    const voiced = countNarratedScenes(this.project);
    const total = this.project.scenes.length;
    this.dom.audioSummary.textContent = `${mood.label} · ${voiced} of ${total} scene${total === 1 ? "" : "s"} with narration.`;
  }

  updateTiming() {
    const count = this.project.scenes.length;
    const total = this.timeline.total;
    const clock = formatTime(Math.ceil(total - 1e-6));
    this.dom.timingSummary.textContent = count
      ? `${count} scene${count === 1 ? "" : "s"} · ${clock}`
      : "No scenes yet";
    this.dom.timingSummary.classList.toggle("is-warning", this.timeline.tooLong);
    this.dom.timingWarning.hidden = !this.timeline.tooLong;
    this.dom.timingWarning.textContent = `This cut runs ${clock}, beyond the 2:00 export limit. Shorten a few scenes to export.`;
  }

  syncExportControls() {
    const count = this.project.scenes.length;
    const hasText = this.project.scenes.some((scene) => scene.text.trim().length > 0);
    const tooLong = this.timeline.total > LIMITS.totalSeconds;
    const busy = this.exportState.busy;
    let reason = "";
    if (!this.exportState.supported) {
      reason = "Video export is not supported in this browser. Open Kinetext in a recent Chrome, Edge, or Firefox.";
    } else if (this.recordingSceneId) {
      reason = "Finish recording narration before exporting.";
    } else if (!count || !hasText) {
      reason = "Add a scene with some text to enable export.";
    } else if (tooLong) {
      reason = `Trim the film to 2:00 or less to export (currently ${formatTime(Math.ceil(this.timeline.total - 1e-6))}).`;
    }
    this.dom.exportButton.disabled = busy || Boolean(reason);
    this.dom.exportButton.classList.toggle("is-busy", busy);
    this.dom.exportButton.setAttribute("aria-busy", String(busy));
    const label = this.dom.exportButton.querySelector("[data-export-label]");
    if (label) label.textContent = busy ? "Exporting…" : "Export video";
    this.dom.exportCancel.hidden = !busy;
    this.dom.exportProgress.hidden = !this.exportState.showProgress;
    this.dom.exportResult.hidden = !this.exportState.lastUrl || busy;
    const spec = RATIOS[this.project.ratio] || RATIOS["9:16"];
    if (busy) {
      this.dom.exportNote.dataset.state = "busy";
      this.dom.exportNote.textContent = `Recording in real time at ${spec.width} × ${spec.height}. Keep this tab visible and in front; switching away cancels the export.`;
    } else if (reason) {
      this.dom.exportNote.dataset.state = "warning";
      this.dom.exportNote.textContent = reason;
    } else {
      this.dom.exportNote.dataset.state = "ready";
      this.dom.exportNote.textContent = `Records in real time at ${spec.width} × ${spec.height}, ${FRAME_RATE} fps with music and narration mixed in. Keep this tab visible and in front — switching tabs or minimizing cancels the export.`;
    }
  }

  syncTransport() {
    const total = this.timeline.total;
    const totalLabel = total > 0 ? formatTime(Math.ceil(total - 1e-6)) : "0:00";
    const clamped = clamp(Number(this.previewTime) || 0, 0, Math.max(0, total));
    const percent = total > 0 ? clamp(clamped / total, 0, 1) * 100 : 0;
    const recording = Boolean(this.recordingSceneId);
    const locked = total <= 0 || this.exportState.busy || recording;
    this.dom.previewTime.textContent = `${formatTime(clamped)} / ${totalLabel}`;
    this.dom.previewRange.max = String(total);
    this.dom.previewRange.value = String(clamped);
    this.dom.previewRange.disabled = locked;
    this.dom.previewRange.style.setProperty("--progress", `${percent}%`);
    this.dom.previewPlay.disabled = locked;
    this.dom.previewPlay.dataset.playing = String(this.playing);
    const playLabel = this.playing ? "Pause preview" : "Play preview";
    this.dom.previewPlay.setAttribute("aria-label", playLabel);
    this.dom.previewPlay.title = playLabel;
    this.dom.canvasPlay.hidden = this.playing || locked;
    this.dom.canvasPlay.disabled = locked;
    this.dom.previewPrev.disabled = locked;
    this.dom.previewNext.disabled = locked;
    this.dom.previewLoop.setAttribute("aria-pressed", String(this.loop));
    this.dom.previewLoop.classList.toggle("is-active", this.loop);
    this.dom.previewLoop.disabled = this.exportState.busy || total <= 0;
    this.dom.previewEmpty.hidden = this.timeline.scenes.length > 0;
    const entry = this.entryAt(this.previewTime);
    this.dom.previewScene.textContent = entry
      ? `Scene ${entry.index + 1} of ${this.timeline.scenes.length}`
      : "No scenes";
    this.dom.studioFilmTitle.textContent = this.project.title.trim() || "Untitled film";
    this.syncActiveScene(entry?.scene.id || null);
    this.syncExportControls();
  }

  drawPreview(time = this.previewTime) {
    if (!this.renderer) return;
    this.renderer.draw(this.project, this.timeline, time);
  }

  renderMarkers() {
    this.dom.sceneMarkers.replaceChildren();
    const total = this.timeline.total;
    if (!total || !this.timeline.scenes.length) return;
    for (const entry of this.timeline.scenes) {
      const marker = element("button", {
        type: "button",
        class: "scene-marker",
        dataset: { sceneId: entry.scene.id },
        tabindex: "-1",
        "aria-label": `Jump to scene ${entry.index + 1}`,
        title: `Scene ${entry.index + 1}`,
        style: { left: `${(entry.start / total) * 100}%` }
      });
      marker.addEventListener("click", () => this.jumpToScene(entry.scene.id));
      this.dom.sceneMarkers.append(marker);
    }
  }

  syncActiveScene(sceneId) {
    if (sceneId === this.lastActiveSceneId) return;
    this.lastActiveSceneId = sceneId;
    for (const card of this.dom.scenesList.querySelectorAll(".scene-card")) {
      card.classList.toggle("is-current", card.dataset.sceneId === sceneId);
    }
  }

  syncSelectionClasses() {
    for (const card of this.dom.scenesList.querySelectorAll(".scene-card")) {
      card.classList.toggle("is-selected", card.dataset.sceneId === this.selectedSceneId);
    }
  }

  syncListenButtons() {
    for (const button of this.dom.scenesList.querySelectorAll('[data-action="listen"]')) {
      const card = button.closest(".scene-card");
      const active = Boolean(card && card.dataset.sceneId === this.clipSceneId);
      button.dataset.listening = String(active);
      button.setAttribute("aria-pressed", String(active));
      const label = button.querySelector("[data-listen-label]");
      if (label) label.textContent = active ? "Stop clip" : "Listen";
    }
  }

  timingLabel(scene) {
    const total = sceneDuration(scene);
    const base = sceneBaseDuration(scene);
    const node = element("span", { class: "scene-duration", dataset: { timing: "" }, text: `${total.toFixed(1)}s` });
    node.title = total > base + 0.05
      ? `Text ${base.toFixed(1)}s · narration extends this scene to ${total.toFixed(1)}s`
      : `Runs ${total.toFixed(1)}s`;
    return node;
  }

  updateCardTiming(card, scene) {
    const total = sceneDuration(scene);
    const base = sceneBaseDuration(scene);
    const timing = card.querySelector("[data-timing]");
    if (timing) {
      timing.textContent = `${total.toFixed(1)}s`;
      timing.title = total > base + 0.05
        ? `Text ${base.toFixed(1)}s · narration extends this scene to ${total.toFixed(1)}s`
        : `Runs ${total.toFixed(1)}s`;
    }
    const input = card.querySelector('[data-field="duration"]');
    if (input) {
      const fixed = scene.durationMode === "fixed";
      input.disabled = !fixed || Boolean(this.recordingSceneId) || this.exportState.busy;
      input.value = (fixed ? scene.duration : sceneBaseDuration(scene)).toFixed(1);
    }
  }

  renderScenes() {
    const recordingActive = Boolean(this.recordingSceneId);
    const exportBusy = this.exportState.busy;
    const recordSupported = canRecordNarration();
    this.dom.scenesList.replaceChildren();
    this.dom.scenesEmpty.hidden = this.project.scenes.length > 0;
    this.dom.timingWarning.hidden = !this.timeline.tooLong;

    this.project.scenes.forEach((scene, index) => {
      const isRecording = this.recordingSceneId === scene.id;
      const starting = isRecording && this.recordingPending;
      const locked = recordingActive && !isRecording;
      const card = element("article", {
        class: `scene-card${isRecording ? " is-recording" : ""}${scene.id === this.selectedSceneId ? " is-selected" : ""}`,
        dataset: { sceneId: scene.id }
      });

      const iconButton = (action, iconName, label, disabled, danger = false) => {
        const button = element("button", {
          type: "button",
          class: `icon-button small${danger ? " danger" : ""}`,
          dataset: { action },
          "aria-label": label,
          title: label,
          disabled
        });
        button.append(svgIcon(iconName));
        return button;
      };

      const tools = element(
        "div",
        { class: "scene-tools" },
        iconButton("move-up", "arrow-up", `Move scene ${index + 1} up`, index === 0 || locked || exportBusy),
        iconButton("move-down", "arrow-down", `Move scene ${index + 1} down`, index === this.project.scenes.length - 1 || locked || exportBusy),
        iconButton("delete", "trash", `Remove scene ${index + 1}`, locked || exportBusy, true)
      );

      const heading = element(
        "div",
        { class: "scene-heading" },
        element("span", { class: "scene-number", text: `Scene ${String(index + 1).padStart(2, "0")}` }),
        scene.section ? element("span", { class: "section-pill", text: scene.section }) : null,
        this.timingLabel(scene),
        scene.narration
          ? element("span", {
              class: "voice-pill",
              text: `Voice ${scene.narration.duration.toFixed(1)}s`,
              title: scene.narration.name
            })
          : null
      );

      const header = element("header", { class: "scene-top" }, heading, tools);

      const textarea = element("textarea", {
        class: "scene-text",
        dataset: { field: "text" },
        rows: 2,
        maxlength: LIMITS.sceneTextChars,
        placeholder: "What should this scene say? Use *asterisks* for emphasis.",
        "aria-label": `Scene ${index + 1} text`,
        value: scene.text,
        disabled: recordingActive || exportBusy
      });

      const animationSelect = element("select", {
        class: "field-select",
        dataset: { field: "animation" },
        "aria-label": `Scene ${index + 1} motion`,
        disabled: recordingActive || exportBusy
      });
      for (const item of ANIMATIONS) animationSelect.append(element("option", { value: item.id, text: item.label }));
      animationSelect.value = scene.animation;

      const modeSelect = element("select", {
        class: "field-select",
        dataset: { field: "duration-mode" },
        "aria-label": `Scene ${index + 1} timing mode`,
        disabled: recordingActive || exportBusy
      });
      modeSelect.append(element("option", { value: "auto", text: "Auto" }), element("option", { value: "fixed", text: "Fixed" }));
      modeSelect.value = scene.durationMode;

      const fixed = scene.durationMode === "fixed";
      const durationInput = element("input", {
        class: "field-number",
        type: "number",
        dataset: { field: "duration" },
        min: LIMITS.fixedDurationMin,
        max: LIMITS.fixedDurationMax,
        step: 0.1,
        value: (fixed ? scene.duration : sceneBaseDuration(scene)).toFixed(1),
        "aria-label": `Scene ${index + 1} fixed duration in seconds`,
        disabled: !fixed || recordingActive || exportBusy
      });

      const options = element(
        "div",
        { class: "scene-options" },
        element("label", { class: "mini-field" }, element("span", { text: "Motion" }), animationSelect),
        element("label", { class: "mini-field" }, element("span", { text: "Timing" }), modeSelect),
        element("label", { class: "mini-field duration-field" }, element("span", { text: "Seconds" }), durationInput)
      );

      const narrationInfo = scene.narration
        ? element(
            "div",
            { class: "narration-file" },
            svgIcon("speaker"),
            element("span", { class: "narration-name", text: scene.narration.name, title: scene.narration.name }),
            element("span", { class: "narration-time", text: `${scene.narration.duration.toFixed(1)}s` })
          )
        : element("div", { class: "narration-file is-empty" }, element("span", { text: "No narration yet — keep it text-only or add a voice take." }));

      const recordDisabled =
        exportBusy ||
        starting ||
        (!isRecording && (recordingActive || !recordSupported)) ||
        (isRecording && this.recordingPending);
      const recordButton = element("button", {
        type: "button",
        class: `chip-button record-button${isRecording ? " is-recording" : ""}`,
        dataset: { action: "record" },
        "aria-pressed": String(isRecording),
        disabled: recordDisabled,
        title: !recordSupported && !isRecording ? "Recording is not available in this browser." : ""
      });
      recordButton.append(svgIcon(isRecording ? "stop" : "mic"));
      const recordLabel = element("span", {
        text: isRecording ? (starting ? "Starting voice…" : "Stop 0:00") : scene.narration ? "Re-record" : "Record"
      });
      if (isRecording && !starting) recordLabel.dataset.recordingTimer = "";
      recordButton.append(recordLabel);

      const uploadButton = element("button", {
        type: "button",
        class: "chip-button",
        dataset: { action: "upload" },
        disabled: recordingActive || exportBusy
      });
      uploadButton.append(svgIcon("upload"), element("span", { text: scene.narration ? "Replace" : "Upload" }));

      const actions = element("div", { class: "narration-actions" }, recordButton, uploadButton);

      if (scene.narration) {
        const listening = this.clipSceneId === scene.id;
        const listenButton = element("button", {
          type: "button",
          class: "chip-button listen-button",
          dataset: { action: "listen", listening: String(listening) },
          "aria-pressed": String(listening),
          disabled: recordingActive || exportBusy
        });
        listenButton.append(
          svgIcon("speaker", "icon icon-listen"),
          svgIcon("stop", "icon icon-stop"),
          element("span", { dataset: { listenLabel: "" }, text: listening ? "Stop clip" : "Listen" })
        );
        actions.append(listenButton);
        actions.append(
          iconButton("remove-narration", "trash", "Remove narration for this scene", recordingActive || exportBusy, true)
        );
      }

      const narrationHead = element(
        "div",
        { class: "narration-head" },
        element("span", { class: "field-kicker", text: "Narration" }),
        isRecording ? element("span", { class: "recording-dot", text: "Recording" }) : null
      );
      const narrationRow = element("div", { class: "narration-row" }, narrationHead, narrationInfo, actions);

      card.append(header, textarea, options, narrationRow);
      this.dom.scenesList.append(card);
    });

    this.lastActiveSceneId = null;
    this.syncSelectionClasses();
    this.syncActiveScene(this.entryAt(this.previewTime)?.scene.id || null);
    this.syncListenButtons();
    this.syncLockedControls();
  }

  refreshUi({ draw = true, markers = true, audio = true } = {}) {
    if (this.timeline.total <= 0) this.previewTime = 0;
    else this.previewTime = clamp(Number(this.previewTime) || 0, 0, Math.max(0, this.timeline.total - 0.0001));
    if (markers) this.renderMarkers();
    this.updateTiming();
    if (audio) this.updateAudioSummary();
    this.syncTransport();
    if (draw) this.drawPreview(this.previewTime);
  }

  applyProject() {
    this.dom.scriptTitle.value = this.project.title;
    this.dom.scriptInput.value = this.project.script;
    this.dom.songLyrics.value = this.project.song.lyrics;
    this.dom.seedInput.value = String(this.project.seed);
    this.syncVolumeLabels();
    this.syncThemeSelection();
    this.syncRatioSelection();
    this.syncMusicSelection();
    this.syncScriptMeta();
    this.syncSongUi();
    this.applyRatio(this.project.ratio);
    this.renderScenes();
    this.refreshUi();
    this.setTab("script", { force: true });
    this.setSaveStatus("Saved locally", "saved");
  }

  resetExport() {
    if (this.exportState.lastUrl) {
      try {
        URL.revokeObjectURL(this.exportState.lastUrl);
      } catch {
        this.exportState.lastUrl = "";
      }
    }
    this.exportState.lastUrl = "";
    this.exportState.lastName = "";
    this.exportState.showProgress = false;
    this.dom.exportBarFill.style.width = "0%";
    this.dom.exportStatus.textContent = "";
    this.dom.downloadAgain.removeAttribute("href");
    this.dom.downloadAgain.removeAttribute("download");
    this.dom.downloadAgain.textContent = "Download again";
  }

  selectScene(sceneId, { preview = false } = {}) {
    if (!this.getScene(sceneId)) return;
    this.selectedSceneId = sceneId;
    this.syncSelectionClasses();
    if (preview && !this.playing && !this.recordingSceneId) {
      const entry = this.sceneEntry(sceneId);
      if (entry) {
        this.previewTime = this.previewTimeFor(entry);
        this.syncTransport();
        this.drawPreview(this.previewTime);
      }
    }
  }

  jumpToScene(sceneId) {
    const entry = this.sceneEntry(sceneId);
    if (!entry) return;
    this.selectedSceneId = sceneId;
    this.syncSelectionClasses();
    if (this.playing) {
      this.startPlayback(entry.start);
      return;
    }
    if (this.recordingSceneId) return;
    this.previewTime = this.previewTimeFor(entry);
    this.syncTransport();
    this.drawPreview(this.previewTime);
  }

  findCard(sceneId) {
    for (const card of this.dom.scenesList.querySelectorAll(".scene-card")) {
      if (card.dataset.sceneId === sceneId) return card;
    }
    return null;
  }

  stopClipAudition() {
    this.clipRequest += 1;
    if (!this.clipSceneId) {
      this.audio.stopClip();
      return;
    }
    this.clipSceneId = null;
    this.audio.stopClip();
    this.syncListenButtons();
  }

  stopPlayback({ atEnd = false } = {}) {
    this.playToken += 1;
    this.playing = false;
    this.playback = null;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.audio.stopFilm();
    this.previewTime = atEnd ? this.timeline.total : this.clampTime(this.previewTime);
    this.syncTransport();
    this.drawPreview(this.previewTime);
  }

  playbackElapsed() {
    const playback = this.playback;
    if (!playback) return 0;
    if (playback.usingAudio && playback.film) return Math.max(0, this.audio.now() - playback.film.origin);
    return Math.max(0, (performance.now() - playback.fallbackStart) / 1000);
  }

  tickPlayback() {
    if (!this.playing || !this.playback) return;
    this.rafId = 0;
    const total = this.timeline.total;
    const time = this.playback.fromTime + this.playbackElapsed();
    if (time >= total) {
      if (this.loop && total > 0) {
        this.previewTime = 0;
        this.drawPreview(0);
        this.syncTransport();
        this.startPlayback(0);
        return;
      }
      this.previewTime = total;
      this.stopPlayback({ atEnd: true });
      return;
    }
    this.previewTime = time;
    this.drawPreview(time);
    const now = performance.now();
    if (now - this.lastTransportSync > 80) {
      this.lastTransportSync = now;
      this.syncTransport();
    }
    this.rafId = requestAnimationFrame(() => this.tickPlayback());
  }

  async startPlayback(fromTime = 0) {
    if (!this.timeline.scenes.length || this.timeline.total <= 0 || this.exportState.busy) return;
    if (this.recordingSceneId) {
      this.toast("Stop recording before previewing.", "warn");
      return;
    }
    const startAt = clamp(Number(fromTime) || 0, 0, Math.max(0, this.timeline.total - 0.001));
    const token = ++this.playToken;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.audio.stopFilm();
    this.stopClipAudition();
    let film = null;
    let usingAudio = false;
    try {
      const ctx = await this.audio.unlock();
      if (token !== this.playToken || this.exportState.busy) return;
      this.audio.setVolumes({ music: this.project.music.volume, voice: this.project.voiceVolume });
      await this.ensureEveryBuffer();
      if (token !== this.playToken || this.exportState.busy) return;
      let candidate = null;
      try {
        candidate = this.audio.playFilm({
          project: this.project,
          timeline: this.timeline,
          buffers: this.buffers,
          fromTime: startAt
        });
      } catch {
        candidate = null;
      }
      if (candidate && ctx.state === "running") {
        film = candidate;
        usingAudio = true;
      } else if (candidate) {
        this.audio.stopFilm();
      }
    } catch (error) {
      if (token !== this.playToken) return;
      this.playing = false;
      this.playback = null;
      this.syncTransport();
      this.toast(errorMessage(error, "Couldn't start playback."), "error");
      return;
    }
    if (token !== this.playToken) return;
    this.playback = {
      fromTime: startAt,
      film: usingAudio ? film : null,
      usingAudio,
      fallbackStart: performance.now()
    };
    this.playing = true;
    this.previewTime = startAt;
    this.lastTransportSync = performance.now();
    this.syncTransport();
    this.drawPreview(startAt);
    this.rafId = requestAnimationFrame(() => this.tickPlayback());
  }

  async togglePlayback() {
    if (this.exportState.busy) return;
    if (this.recordingSceneId) {
      this.toast("Stop recording before previewing.", "warn");
      return;
    }
    if (this.playing) {
      this.stopPlayback();
      return;
    }
    if (!this.timeline.scenes.length || this.timeline.total <= 0) return;
    let from = this.clampTime(this.previewTime);
    if (from >= this.timeline.total - 0.03) from = 0;
    await this.startPlayback(from);
  }

  jumpScene(direction) {
    if (!this.timeline.scenes.length || this.recordingSceneId) return;
    const current = this.entryAt(this.previewTime);
    const index = current ? current.index : 0;
    const nextIndex = clamp(index + direction, 0, this.timeline.scenes.length - 1);
    if (nextIndex === index && this.playing) return;
    const next = this.timeline.scenes[nextIndex];
    this.selectedSceneId = next.scene.id;
    this.syncSelectionClasses();
    if (this.playing) {
      this.startPlayback(next.start);
      return;
    }
    this.previewTime = this.previewTimeFor(next);
    this.syncTransport();
    this.drawPreview(this.previewTime);
  }

  async buildStoryboard() {
    if (this.recordingSceneId || this.exportState.busy) return;
    const script = normalizeScriptText(this.project.script);
    if (!script) {
      this.toast("Write a sentence or two first.", "warn");
      this.dom.scriptInput.focus();
      return;
    }
    if (this.project.scenes.length && (this.scriptDirty || this.storyboardTouched)) {
      const songNote = this.project.song.enabled ? " This also exits song mode." : "";
      const confirmed = window.confirm(
        `Rebuild the storyboard from your script? Scene edits that no longer match the script will be replaced, and unmatched narration will be removed.${songNote}`
      );
      if (!confirmed) return;
    }
    if (this.playing) this.stopPlayback();
    this.stopClipAudition();
    this.audio.stopAll();
    const fresh = parseScript(script);
    const merged = mergeSceneEdits(this.project.scenes, fresh).map((scene) => {
      delete scene.section;
      return scene;
    });
    const keepScenes = new Set(merged.map((scene) => scene.id));
    const keepNarrations = new Set(merged.filter((scene) => scene.narration).map((scene) => scene.id));
    for (const id of [...this.buffers.keys()]) {
      if (!keepScenes.has(id)) this.buffers.delete(id);
    }
    this.project.script = script;
    this.project.scenes = merged;
    this.project.song.enabled = false;
    this.dom.scriptInput.value = script;
    this.scriptDirty = false;
    this.storyboardTouched = false;
    this.selectedSceneId = merged[0]?.id || null;
    this.lastActiveSceneId = null;
    this.timeline = buildTimeline(this.project);
    this.previewTime = this.timeline.scenes[0] ? this.previewTimeFor(this.timeline.scenes[0]) : 0;
    this.renderScenes();
    this.refreshUi();
    this.syncScriptMeta();
    this.syncSongUi();
    this.saveNow();
    pruneNarrationBlobs(keepNarrations).catch(() => undefined);
    this.setTab("scenes", { force: true });
    this.toast(`Storyboard built — ${merged.length} scene${merged.length === 1 ? "" : "s"}.`, "success");
  }

  async buildSong() {
    if (this.recordingSceneId || this.exportState.busy) return;
    const lyrics = String(this.project.song.lyrics ?? "").trim();
    if (!lyrics) {
      this.toast("Write some lyrics first.", "warn");
      this.dom.songLyrics.focus();
      return;
    }
    const analysis = analyzeSong({ lyrics, genres: this.project.song.genres }, this.project.seed);
    if (!analysis.lineCount) {
      this.toast("Add at least one lyric line to compose a song.", "warn");
      this.dom.songLyrics.focus();
      return;
    }
    if (this.project.scenes.length) {
      const confirmed = window.confirm("Compose this song video? It replaces the current storyboard and removes its narration.");
      if (!confirmed) return;
    }
    if (this.playing) this.stopPlayback();
    this.stopClipAudition();
    this.audio.stopAll();
    const result = composeSong({ lyrics, genres: this.project.song.genres, seed: this.project.seed });
    if (!result.scenes.length) {
      this.toast("Could not build scenes from those lyrics.", "error");
      return;
    }
    this.buffers.clear();
    clearNarrationBlobs().catch(() => undefined);
    this.resetExport();
    this.project.song = normalizeSong({ ...this.project.song, enabled: true, lyrics });
    this.project.script = result.script;
    this.project.scenes = result.scenes;
    this.project.theme = result.theme;
    this.selectedSceneId = result.scenes[0]?.id || null;
    this.scriptDirty = false;
    this.storyboardTouched = true;
    this.lastActiveSceneId = null;
    this.timeline = buildTimeline(this.project);
    const first = this.timeline.scenes[0];
    this.previewTime = first ? this.previewTimeFor(first) : 0;
    this.dom.scriptInput.value = this.project.script;
    this.dom.songLyrics.value = this.project.song.lyrics;
    this.renderer?.invalidateLayouts();
    this.syncThemeSelection();
    this.syncScriptMeta();
    this.syncSongUi();
    this.renderScenes();
    this.refreshUi();
    this.saveNow();
    this.setTab("scenes", { force: true });
    const warning = result.warnings.length ? ` ${result.warnings[0]}` : "";
    this.toast(`Song video composed — ${result.lineCount} line${result.lineCount === 1 ? "" : "s"} · ${result.bpm} BPM · ${result.theme} theme.${warning}`, "success");
  }

  async disableSongMode() {
    if (this.recordingSceneId || this.exportState.busy) return;
    if (!this.project.song?.enabled) return;
    this.project.song.enabled = false;
    this.syncSongUi();
    this.scheduleSave();
    if (this.playing) await this.startPlayback(this.clampTime(this.previewTime));
    else this.drawPreview(this.previewTime);
    this.toast("Song mode off — the film score is back.", "info");
  }

  async clearDraft() {
    if (this.recordingSceneId || this.exportState.busy) return;
    if (!this.project.script && !this.project.scenes.length) return;
    const confirmed = window.confirm("Clear the script, song lyrics and storyboard? This also removes all narration from the storyboard.");
    if (!confirmed) return;
    if (this.playing) this.stopPlayback();
    this.stopClipAudition();
    this.audio.stopAll();
    this.buffers.clear();
    clearNarrationBlobs().catch(() => undefined);
    this.resetExport();
    this.project.script = "";
    this.project.scenes = [];
    this.project.song = normalizeSong(null);
    this.selectedSceneId = null;
    this.previewTime = 0;
    this.scriptDirty = false;
    this.storyboardTouched = false;
    this.lastActiveSceneId = null;
    this.timeline = buildTimeline(this.project);
    this.dom.scriptInput.value = "";
    this.dom.songLyrics.value = "";
    this.renderScenes();
    this.refreshUi();
    this.syncScriptMeta();
    this.syncSongUi();
    this.setTab("script", { force: true });
    this.scheduleSave(0);
    this.toast("Draft cleared. Start with a new sentence.", "info");
  }

  addScene() {
    if (this.recordingSceneId || this.exportState.busy) return;
    if (this.project.scenes.length >= LIMITS.scenes) {
      this.toast(`A film can have up to ${LIMITS.scenes} scenes.`, "warn");
      return;
    }
    if (this.playing) this.stopPlayback();
    this.stopClipAudition();
    const selectedIndex = this.project.scenes.findIndex((scene) => scene.id === this.selectedSceneId);
    const insertAt = selectedIndex >= 0 ? selectedIndex + 1 : this.project.scenes.length;
    const scene = makeScene("", { durationMode: "fixed", duration: 3 });
    this.project.scenes.splice(insertAt, 0, scene);
    this.selectedSceneId = scene.id;
    this.storyboardTouched = true;
    this.lastActiveSceneId = null;
    this.timeline = buildTimeline(this.project);
    const entry = this.sceneEntry(scene.id);
    this.previewTime = entry ? this.previewTimeFor(entry) : 0;
    this.renderScenes();
    this.refreshUi();
    this.scheduleSave();
    this.setTab("scenes", { force: true });
    requestAnimationFrame(() => {
      const card = this.findCard(scene.id);
      if (!card) return;
      card.scrollIntoView({ block: "nearest" });
      const field = card.querySelector('[data-field="text"]');
      field?.focus({ preventScroll: true });
    });
  }

  moveScene(sceneId, direction) {
    if (this.recordingSceneId || this.exportState.busy) return;
    const index = this.project.scenes.findIndex((scene) => scene.id === sceneId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= this.project.scenes.length) return;
    if (this.playing) this.stopPlayback();
    const scenes = this.project.scenes;
    [scenes[index], scenes[target]] = [scenes[target], scenes[index]];
    this.storyboardTouched = true;
    this.lastActiveSceneId = null;
    this.timeline = buildTimeline(this.project);
    const entry = this.sceneEntry(this.selectedSceneId);
    this.previewTime = entry ? this.previewTimeFor(entry) : this.clampTime(this.previewTime);
    this.renderScenes();
    this.refreshUi();
    this.scheduleSave();
  }

  deleteScene(sceneId) {
    if (this.recordingSceneId || this.exportState.busy) return;
    const scene = this.getScene(sceneId);
    if (!scene) return;
    const index = this.project.scenes.findIndex((item) => item.id === sceneId);
    if (scene.narration && !window.confirm("Remove this scene and its narration clip?")) return;
    if (this.playing) this.stopPlayback();
    if (this.clipSceneId === sceneId) this.stopClipAudition();
    const hadNarration = Boolean(scene.narration);
    this.project.scenes.splice(index, 1);
    this.buffers.delete(sceneId);
    if (hadNarration) deleteNarrationBlob(sceneId).catch(() => undefined);
    if (this.selectedSceneId === sceneId) {
      this.selectedSceneId = this.project.scenes[Math.min(index, this.project.scenes.length - 1)]?.id || null;
    }
    this.storyboardTouched = true;
    this.lastActiveSceneId = null;
    this.timeline = buildTimeline(this.project);
    const entry = this.sceneEntry(this.selectedSceneId);
    this.previewTime = entry ? this.previewTimeFor(entry) : 0;
    this.renderScenes();
    this.refreshUi();
    this.scheduleSave();
    this.toast(hadNarration ? "Scene and narration removed." : "Scene removed.", "info");
  }

  removeNarration(sceneId) {
    if (this.recordingSceneId || this.exportState.busy) return;
    const scene = this.getScene(sceneId);
    if (!scene?.narration) return;
    if (!window.confirm("Remove this scene's narration clip?")) return;
    if (this.playing) this.stopPlayback();
    if (this.clipSceneId === sceneId) this.stopClipAudition();
    scene.narration = null;
    this.buffers.delete(sceneId);
    deleteNarrationBlob(sceneId).catch(() => undefined);
    this.storyboardTouched = true;
    this.timeline = buildTimeline(this.project);
    const entry = this.sceneEntry(sceneId);
    if (entry && !this.playing) this.previewTime = this.previewTimeFor(entry);
    this.renderScenes();
    this.refreshUi();
    this.scheduleSave();
    this.toast("Narration removed.", "info");
  }

  handleSceneText(card, scene, target) {
    if (this.recordingSceneId || this.exportState.busy) return;
    scene.text = normalizeSceneText(target.value);
    this.storyboardTouched = true;
    if (this.playing) this.stopPlayback();
    this.timeline = buildTimeline(this.project);
    const entry = this.sceneEntry(scene.id);
    if (entry) this.previewTime = this.previewTimeFor(entry);
    this.updateCardTiming(card, scene);
    this.refreshUi({ audio: false });
    this.scheduleSave();
  }

  handleDurationMode(card, scene, value) {
    if (this.recordingSceneId || this.exportState.busy) return;
    scene.durationMode = value === "fixed" ? "fixed" : "auto";
    if (scene.durationMode === "fixed") scene.duration = this.clampDuration(sceneBaseDuration(scene));
    this.storyboardTouched = true;
    if (this.playing) this.stopPlayback();
    this.timeline = buildTimeline(this.project);
    const entry = this.sceneEntry(scene.id);
    if (entry) this.previewTime = this.previewTimeFor(entry);
    this.updateCardTiming(card, scene);
    this.refreshUi();
    this.scheduleSave();
  }

  handleDuration(card, scene, value) {
    if (this.recordingSceneId || this.exportState.busy) return;
    scene.duration = this.clampDuration(value, sceneBaseDuration(scene));
    this.storyboardTouched = true;
    if (this.playing) this.stopPlayback();
    this.timeline = buildTimeline(this.project);
    const entry = this.sceneEntry(scene.id);
    if (entry) this.previewTime = this.previewTimeFor(entry);
    this.updateCardTiming(card, scene);
    this.refreshUi();
    this.scheduleSave();
  }

  handleAnimation(scene, value) {
    if (this.recordingSceneId || this.exportState.busy) return;
    scene.animation = ANIMATION_IDS.includes(value) ? value : "auto";
    this.storyboardTouched = true;
    if (this.playing) this.stopPlayback();
    const entry = this.sceneEntry(scene.id);
    if (entry) this.previewTime = this.previewTimeFor(entry);
    this.syncTransport();
    this.drawPreview(this.previewTime);
    this.scheduleSave();
  }

  ensureBuffer(sceneId) {
    if (this.buffers.has(sceneId)) return Promise.resolve(this.buffers.get(sceneId));
    const scene = this.getScene(sceneId);
    if (!scene?.narration) return Promise.reject(new Error("No narration is attached to this scene."));
    return loadNarrationBlob(sceneId)
      .then((blob) => {
        if (!blob) throw new Error("That narration clip is missing from browser storage. Upload or record it again.");
        return blob.arrayBuffer();
      })
      .then((data) => this.audio.decode(data))
      .then((buffer) => {
        this.buffers.set(sceneId, buffer);
        return buffer;
      })
      .catch((error) => {
        if (error?.message?.startsWith("That narration clip")) throw error;
        throw new Error("That narration clip could not be loaded. Upload or record it again.");
      });
  }

  async ensureEveryBuffer() {
    for (const scene of this.project.scenes) {
      if (!scene.narration) {
        this.buffers.delete(scene.id);
        continue;
      }
      await this.ensureBuffer(scene.id);
    }
  }

  async commitNarration(sceneId, { name, duration, blob, buffer }) {
    const scene = this.getScene(sceneId);
    if (!scene) throw new Error("That scene no longer exists.");
    if (this.playing) this.stopPlayback();
    if (this.clipSceneId === sceneId) this.stopClipAudition();
    scene.narration = normalizeNarrationMeta({ name, duration });
    if (!scene.narration) throw new Error("That narration clip is too short or could not be read.");
    this.buffers.set(sceneId, buffer);
    this.selectedSceneId = sceneId;
    this.storyboardTouched = true;
    let stored = true;
    try {
      await saveNarrationBlob(sceneId, blob);
    } catch {
      stored = false;
    }
    this.timeline = buildTimeline(this.project);
    const entry = this.sceneEntry(sceneId);
    if (entry) this.previewTime = this.previewTimeFor(entry);
    this.renderScenes();
    this.refreshUi();
    this.saveNow();
    if (stored) {
      this.toast(`Narration added (${scene.narration.duration.toFixed(1)}s).`, "success");
    } else {
      this.toast("Narration is ready for this session, but browser storage is unavailable. It may not survive a reload.", "warn");
    }
  }

  async uploadNarration(sceneId, file) {
    if (this.recordingSceneId || this.exportState.busy) return;
    if (!this.getScene(sceneId)) return;
    let valid;
    try {
      valid = validateNarrationFile(file);
    } catch (error) {
      this.toast(errorMessage(error, "That audio file is not supported."), "error");
      return;
    }
    try {
      if (this.playing) this.stopPlayback();
      await this.audio.unlock();
      const data = await valid.arrayBuffer();
      let buffer;
      try {
        buffer = await this.audio.decode(data);
      } catch {
        throw new Error("Couldn't decode that audio file. Try an MP3, WAV, or M4A file.");
      }
      if (narrationTooLong(buffer.duration)) {
        throw new Error(
          `Narration must be ${LIMITS.narrationSeconds} seconds or shorter. That clip is ${buffer.duration.toFixed(1)} seconds.`
        );
      }
      const cleanName = valid.name.replace(/\.[^.]+$/, "").trim() || "Narration";
      await this.commitNarration(sceneId, {
        name: cleanName,
        duration: buffer.duration,
        blob: valid,
        buffer
      });
    } catch (error) {
      this.toast(errorMessage(error, "Couldn't add that narration."), "error");
    }
  }

  async commitRecording(sceneId, result) {
    try {
      if (!this.getScene(sceneId)) return;
      await this.audio.unlock();
      let buffer;
      try {
        buffer = await this.audio.decode(await result.blob.arrayBuffer());
      } catch {
        throw new Error("Couldn't decode the recording. Please try again.");
      }
      const duration = Math.min(buffer.duration, LIMITS.narrationSeconds + LIMITS.narrationTolerance);
      await this.commitNarration(sceneId, {
        name: "Recorded narration",
        duration,
        blob: result.blob,
        buffer
      });
    } catch (error) {
      this.toast(errorMessage(error, "Couldn't save that recording."), "error");
    }
  }

  showRecordingTime(elapsed, max) {
    const card = this.dom.scenesList.querySelector(".scene-card.is-recording");
    const timer = card?.querySelector("[data-recording-timer]");
    if (timer) timer.textContent = `Stop ${formatTime(elapsed)} / ${formatTime(max)}`;
  }

  finishRecording(sceneId, recorder, result) {
    if (this.recorder === recorder) {
      this.recorder = null;
      this.recordingSceneId = null;
      this.recordingPending = false;
      this.renderScenes();
      this.syncTransport();
    }
    if (result) this.commitRecording(sceneId, result);
  }

  async startRecording(sceneId) {
    if (this.exportState.busy) return;
    if (this.recordingSceneId) {
      if (this.recordingSceneId === sceneId) {
        const active = this.recorder;
        if (active && !this.recordingPending) {
          try {
            await active.stop();
          } catch (error) {
            this.toast(errorMessage(error, "Couldn't stop the recording."), "error");
          }
        }
      } else {
        this.toast("Finish the current recording first.", "warn");
      }
      return;
    }
    if (!canRecordNarration()) {
      this.toast("Recording is not available in this browser. Upload an audio file instead.", "error");
      return;
    }
    if (!this.getScene(sceneId)) return;
    if (this.playing) this.stopPlayback();
    this.stopClipAudition();
    this.selectedSceneId = sceneId;
    this.recordingSceneId = sceneId;
    this.recordingPending = true;
    let recorder;
    recorder = new NarrationRecorder({
      maxSeconds: LIMITS.narrationSeconds,
      onTick: (elapsed, max) => this.showRecordingTime(elapsed, max),
      onFinished: (result) => this.finishRecording(sceneId, recorder, result),
      onError: (error) => {
        this.toast(errorMessage(error, "Recording failed."), "error");
        if (this.recorder === recorder) {
          this.recorder = null;
          this.recordingSceneId = null;
          this.recordingPending = false;
          this.renderScenes();
          this.syncTransport();
        }
      }
    });
    this.renderScenes();
    this.syncTransport();
    try {
      await recorder.start();
      if (this.recordingSceneId !== sceneId) {
        recorder.cancel();
        return;
      }
      this.recorder = recorder;
      this.recordingPending = false;
      this.renderScenes();
      this.showRecordingTime(0, LIMITS.narrationSeconds);
    } catch (error) {
      this.recorder = null;
      this.recordingSceneId = null;
      this.recordingPending = false;
      this.renderScenes();
      this.syncTransport();
      this.toast(errorMessage(error, "Couldn't start recording."), "error");
    }
  }

  async toggleListen(sceneId) {
    if (this.recordingSceneId || this.exportState.busy) return;
    if (this.clipSceneId === sceneId) {
      this.stopClipAudition();
      return;
    }
    const scene = this.getScene(sceneId);
    if (!scene?.narration) return;
    if (this.playing) this.stopPlayback();
    this.stopClipAudition();
    const request = this.clipRequest;
    try {
      await this.audio.unlock();
      if (request !== this.clipRequest) return;
      this.audio.setVolumes({ music: this.project.music.volume, voice: this.project.voiceVolume });
      const buffer = await this.ensureBuffer(sceneId);
      if (request !== this.clipRequest) return;
      this.clipSceneId = sceneId;
      this.syncListenButtons();
      await this.audio.playClip(buffer, {
        onEnded: () => {
          if (this.clipSceneId === sceneId) {
            this.clipSceneId = null;
            this.syncListenButtons();
          }
        }
      });
    } catch (error) {
      if (request !== this.clipRequest) return;
      this.clipSceneId = null;
      this.syncListenButtons();
      this.toast(errorMessage(error, "Couldn't play that narration."), "error");
    }
  }

  async replaceProject(raw, { clearAudio = false, message = "" } = {}) {
    if (this.exportState.busy) return;
    if (this.recorder) {
      this.recorder.cancel();
      this.recorder = null;
    }
    this.recordingSceneId = null;
    this.recordingPending = false;
    this.stopPlayback();
    this.stopClipAudition();
    this.audio.stopAll();
    if (clearAudio) {
      this.buffers.clear();
      try {
        await clearNarrationBlobs();
      } catch {
        this.buffers.clear();
      }
    }
    this.resetExport();
    this.project = normalizeProject(raw);
    this.timeline = buildTimeline(this.project);
    this.selectedSceneId = this.project.scenes[0]?.id || null;
    this.previewTime = this.timeline.scenes[0] ? this.previewTimeFor(this.timeline.scenes[0]) : 0;
    this.scriptDirty = false;
    this.storyboardTouched = false;
    this.lastActiveSceneId = null;
    this.applyProject();
    this.saveNow();
    if (message) this.toast(message, "success");
  }

  async resetProject() {
    if (this.recordingSceneId || this.exportState.busy) return;
    const confirmed = window.confirm("Reset the project to the sample film? Your script, song lyrics, scenes, and narration will be cleared.");
    if (!confirmed) return;
    clearSavedProject();
    await this.replaceProject(createDefaultProject(), { clearAudio: true, message: "Project reset to the sample film." });
  }

  triggerDownload(url, fileName) {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
  }

  showExportProgress(time, total, progress) {
    const percent = Math.round(clamp(progress, 0, 1) * 100);
    this.dom.exportBarFill.style.width = `${percent}%`;
    this.dom.exportStatus.textContent = `Recording ${formatTime(time)} / ${formatTime(Math.ceil(total - 1e-6))} · ${percent}%`;
  }

  setExportBusy(busy) {
    this.exportState.busy = busy;
    this.dom.editorPanel.inert = busy;
    this.dom.editorPanel.setAttribute("aria-busy", String(busy));
    this.dom.studioApp.classList.toggle("is-exporting", busy);
    this.syncLockedControls();
    this.syncTransport();
  }

  async exportVideo() {
    if (this.exportState.busy) return;
    if (!this.exportState.supported) {
      this.toast("Video export is not supported in this browser. Try a recent Chrome, Edge, or Firefox.", "error");
      return;
    }
    if (!this.timeline.scenes.length || this.timeline.total <= 0) return;
    if (this.timeline.total > LIMITS.totalSeconds) {
      this.toast("Trim the film to 2:00 or less before exporting.", "warn");
      return;
    }
    if (this.recordingSceneId) {
      this.toast("Finish recording narration before exporting.", "warn");
      return;
    }
    if (this.playing) this.stopPlayback();
    this.stopClipAudition();
    this.exportState.controller = new AbortController();
    this.exportState.showProgress = true;
    this.dom.exportBarFill.style.width = "0%";
    this.dom.exportStatus.textContent = "Preparing export…";
    this.setExportBusy(true);
    try {
      await this.audio.unlock();
      this.audio.setVolumes({ music: this.project.music.volume, voice: this.project.voiceVolume });
      await this.ensureEveryBuffer();
      const spec = RATIOS[this.project.ratio] || RATIOS["9:16"];
      this.dom.exportStatus.textContent = `Preparing ${spec.width} × ${spec.height} export…`;
      const result = await exportFilm({
        project: this.project,
        timeline: this.timeline,
        audio: this.audio,
        buffers: this.buffers,
        signal: this.exportState.controller.signal,
        onProgress: ({ time, total, progress }) => this.showExportProgress(time, total, progress),
        onStatus: (message) => {
          this.dom.exportStatus.textContent = message;
        }
      });
      const base = slugify(this.project.title || "kinetext-film");
      const fileName = `${base}.${result.extension}`;
      if (this.exportState.lastUrl) {
        try {
          URL.revokeObjectURL(this.exportState.lastUrl);
        } catch {
          this.exportState.lastUrl = "";
        }
      }
      const url = URL.createObjectURL(result.blob);
      this.exportState.lastUrl = url;
      this.exportState.lastName = fileName;
      this.dom.downloadAgain.href = url;
      this.dom.downloadAgain.download = fileName;
      this.dom.downloadAgain.textContent = `Download ${fileName} (${formatBytes(result.blob.size)})`;
      this.dom.exportBarFill.style.width = "100%";
      this.dom.exportStatus.textContent = `Ready — ${fileName} · ${result.width} × ${result.height} · ${formatBytes(result.blob.size)}`;
      this.triggerDownload(url, fileName);
      this.toast("Video exported. Check your downloads.", "success");
    } catch (error) {
      this.dom.exportBarFill.style.width = "0%";
      if (error?.name === "ExportCancelledError" || error?.name === "AbortError") {
        this.dom.exportStatus.textContent = error.message || "Export cancelled.";
        this.toast(this.dom.exportStatus.textContent, "warn");
      } else {
        console.error(error);
        this.dom.exportStatus.textContent = errorMessage(error, "Export failed. Try a shorter film or another browser.");
        this.toast(this.dom.exportStatus.textContent, "error");
      }
    } finally {
      this.exportState.controller = null;
      this.setExportBusy(false);
      this.audio.setVolumes({ music: this.project.music.volume, voice: this.project.voiceVolume });
    }
  }

  async reconcileNarrationStorage() {
    let ids;
    try {
      ids = await listNarrationIds();
    } catch {
      return;
    }
    const available = new Set(ids);
    let changed = false;
    for (const scene of this.project.scenes) {
      if (scene.narration && !available.has(scene.id)) {
        scene.narration = null;
        this.buffers.delete(scene.id);
        changed = true;
      }
    }
    if (!changed) return;
    this.timeline = buildTimeline(this.project);
    this.renderScenes();
    this.refreshUi();
    this.scheduleSave();
    this.toast("Some narration clips were missing from browser storage and were removed.", "warn");
  }

  onSceneClick(event) {
    const card = event.target.closest(".scene-card");
    if (!card) return;
    const sceneId = card.dataset.sceneId;
    const button = event.target.closest("button[data-action]");
    if (!button) {
      if (event.target.closest("textarea, select, input, a")) return;
      this.selectScene(sceneId, { preview: !this.playing });
      return;
    }
    if (button.disabled) return;
    const action = button.dataset.action;
    if (action === "move-up") this.moveScene(sceneId, -1);
    else if (action === "move-down") this.moveScene(sceneId, 1);
    else if (action === "delete") this.deleteScene(sceneId);
    else if (action === "record") this.startRecording(sceneId);
    else if (action === "upload") {
      if (this.recordingSceneId || this.exportState.busy) return;
      this.uploadSceneId = sceneId;
      this.dom.narrationUpload.value = "";
      this.dom.narrationUpload.click();
    } else if (action === "listen") this.toggleListen(sceneId);
    else if (action === "remove-narration") this.removeNarration(sceneId);
  }

  onSceneInput(event) {
    const target = event.target;
    if (!target.matches('textarea[data-field="text"]')) return;
    const card = target.closest(".scene-card");
    const scene = card ? this.getScene(card.dataset.sceneId) : null;
    if (!card || !scene) return;
    this.handleSceneText(card, scene, target);
  }

  onSceneChange(event) {
    const target = event.target;
    const field = target.dataset?.field;
    if (!field || field === "text") return;
    const card = target.closest(".scene-card");
    const scene = card ? this.getScene(card.dataset.sceneId) : null;
    if (!card || !scene) return;
    if (field === "duration-mode") this.handleDurationMode(card, scene, target.value);
    else if (field === "duration") this.handleDuration(card, scene, target.value);
    else if (field === "animation") this.handleAnimation(scene, target.value);
  }

  onSceneFocus(event) {
    const target = event.target;
    if (!target.matches('textarea[data-field="text"], select[data-field], input[data-field="duration"]')) return;
    const card = target.closest(".scene-card");
    if (!card) return;
    this.selectScene(card.dataset.sceneId, { preview: !this.playing });
  }

  bindEvents() {
    const togglePlay = () => this.togglePlayback();
    this.dom.previewPlay.addEventListener("click", togglePlay);
    this.dom.canvasPlay.addEventListener("click", togglePlay);
    this.dom.previewCanvas.addEventListener("click", togglePlay);
    this.dom.previewCanvas.addEventListener("keydown", (event) => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      togglePlay();
    });
    this.dom.previewPrev.addEventListener("click", () => this.jumpScene(-1));
    this.dom.previewNext.addEventListener("click", () => this.jumpScene(1));
    this.dom.previewLoop.addEventListener("click", () => {
      this.loop = !this.loop;
      this.syncTransport();
    });
    this.dom.previewRange.addEventListener("input", () => {
      if (this.exportState.busy || this.recordingSceneId) return;
      if (this.playing) this.stopPlayback();
      this.previewTime = this.clampTime(Number(this.dom.previewRange.value));
      this.syncTransport();
      this.drawPreview(this.previewTime);
    });

    this.dom.exportButton.addEventListener("click", () => this.exportVideo());
    this.dom.exportCancel.addEventListener("click", () => this.exportState.controller?.abort());
    this.dom.resetProject.addEventListener("click", () => this.resetProject());

    this.dom.tabScript.parentElement.addEventListener("click", (event) => {
      const button = event.target.closest("[role='tab'][data-tab]");
      if (!button || button.disabled) return;
      this.setTab(button.dataset.tab);
    });
    this.dom.tabScript.parentElement.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const current = TABS.indexOf(this.activeTab);
      let next = current;
      if (event.key === "ArrowLeft") next = (current - 1 + TABS.length) % TABS.length;
      else if (event.key === "ArrowRight") next = (current + 1) % TABS.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = TABS.length - 1;
      if (this.recordingSceneId && TABS[next] !== "scenes") return;
      this.setTab(TABS[next], { focus: true });
    });

    this.dom.scriptTitle.addEventListener("input", () => {
      this.project.title = this.dom.scriptTitle.value.slice(0, 70);
      this.dom.studioFilmTitle.textContent = this.project.title.trim() || "Untitled film";
      this.scheduleSave();
    });
    this.dom.scriptInput.addEventListener("input", () => {
      if (this.recordingSceneId || this.exportState.busy) return;
      this.project.script = this.dom.scriptInput.value.slice(0, LIMITS.scriptChars);
      if (this.dom.scriptInput.value.length > LIMITS.scriptChars) {
        this.dom.scriptInput.value = this.project.script;
      }
      this.scriptDirty = true;
      this.syncScriptMeta();
      this.scheduleSave();
    });
    this.dom.buildStoryboard.addEventListener("click", () => this.buildStoryboard());
    this.dom.clearScript.addEventListener("click", () => this.clearDraft());
    this.dom.sampleList.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-sample]");
      if (!button || this.recordingSceneId || this.exportState.busy) return;
      const sample = getSample(button.dataset.sample);
      if (!sample) return;
      const confirmed = window.confirm(`Load "${sample.title}"? It will replace your current draft and narration.`);
      if (!confirmed) return;
      await this.replaceProject(sampleAsProject(sample), {
        clearAudio: true,
        message: `Loaded “${sample.title}”.`
      });
    });

    this.dom.songLyrics.addEventListener("input", () => {
      if (this.recordingSceneId || this.exportState.busy) return;
      if (this.dom.songLyrics.value.length > LIMITS.lyricsChars) {
        this.dom.songLyrics.value = this.dom.songLyrics.value.slice(0, LIMITS.lyricsChars);
      }
      this.project.song.lyrics = this.dom.songLyrics.value;
      this.syncSongUi();
      this.scheduleSave();
    });
    this.dom.songGenreGrid.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-genre]");
      if (!button || this.recordingSceneId || this.exportState.busy) return;
      const id = button.dataset.genre;
      if (!SONG_GENRES.some((genre) => genre.id === id)) return;
      const current = this.project.song.genres;
      if (current.includes(id)) {
        if (current.length === 1) {
          this.toast("Keep at least one genre in the blend.", "warn");
          return;
        }
        this.project.song.genres = current.filter((item) => item !== id);
      } else {
        if (current.length >= LIMITS.songGenres) {
          this.toast(`Blend up to ${LIMITS.songGenres} genres at once.`, "warn");
          return;
        }
        this.project.song.genres = [...current, id];
      }
      this.syncSongUi();
      this.scheduleSave();
      if (this.playing) await this.startPlayback(this.clampTime(this.previewTime));
    });
    this.dom.buildSong.addEventListener("click", () => this.buildSong());
    this.dom.disableSong.addEventListener("click", () => this.disableSongMode());

    this.dom.addScene.addEventListener("click", () => this.addScene());
    this.dom.scenesEmptyAction.addEventListener("click", () => this.setTab("script"));
    this.dom.scenesList.addEventListener("click", (event) => this.onSceneClick(event));
    this.dom.scenesList.addEventListener("input", (event) => this.onSceneInput(event));
    this.dom.scenesList.addEventListener("change", (event) => this.onSceneChange(event));
    this.dom.scenesList.addEventListener("focusin", (event) => this.onSceneFocus(event));

    this.dom.themeGrid.addEventListener("click", (event) => {
      const button = event.target.closest("[data-theme]");
      if (!button || this.exportState.busy || this.recordingSceneId) return;
      const theme = button.dataset.theme;
      if (theme === this.project.theme || !THEMES.some((item) => item.id === theme)) return;
      this.project.theme = theme;
      this.syncThemeSelection();
      this.renderer?.invalidateLayouts();
      this.drawPreview(this.previewTime);
      this.scheduleSave();
    });

    this.dom.ratioGrid.addEventListener("click", (event) => {
      const button = event.target.closest("[data-ratio]");
      if (!button || this.exportState.busy || this.recordingSceneId) return;
      const ratio = button.dataset.ratio;
      if (ratio === this.project.ratio || !RATIOS[ratio]) return;
      if (this.playing) this.stopPlayback();
      this.project.ratio = ratio;
      this.syncRatioSelection();
      this.applyRatio(ratio);
      this.syncTransport();
      this.drawPreview(this.previewTime);
      this.scheduleSave();
    });

    this.dom.seedInput.addEventListener("input", () => {
      if (this.recordingSceneId || this.exportState.busy) return;
      if (this.dom.seedInput.value === "") return;
      const value = Number(this.dom.seedInput.value);
      if (!Number.isFinite(value)) return;
      this.project.seed = Math.round(clamp(value, 1, 999999));
      if (!this.playing) this.drawPreview(this.previewTime);
      this.scheduleSave();
    });
    this.dom.seedInput.addEventListener("change", () => {
      this.dom.seedInput.value = String(this.project.seed);
    });
    this.dom.shuffleSeed.addEventListener("click", () => {
      if (this.recordingSceneId || this.exportState.busy) return;
      this.project.seed = Math.floor(Math.random() * 999999) + 1;
      this.dom.seedInput.value = String(this.project.seed);
      if (!this.playing) this.drawPreview(this.previewTime);
      this.scheduleSave();
    });

    this.dom.musicGrid.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-mood]");
      if (!button || this.exportState.busy || this.recordingSceneId) return;
      const mood = button.dataset.mood;
      if (mood === this.project.music.mood || !MUSIC_IDS.includes(mood)) return;
      this.project.music.mood = mood;
      this.syncMusicSelection();
      this.syncVolumeLabels();
      this.updateAudioSummary();
      this.scheduleSave();
      if (this.playing) await this.startPlayback(this.clampTime(this.previewTime));
    });

    this.dom.musicVolume.addEventListener("input", () => {
      this.project.music.volume = clamp(Number(this.dom.musicVolume.value) / 100, 0, 1);
      this.dom.musicVolumeLabel.textContent = `${this.dom.musicVolume.value}%`;
      this.audio.setVolumes({ music: this.project.music.volume, voice: this.project.voiceVolume });
      this.scheduleSave();
    });
    this.dom.voiceVolume.addEventListener("input", () => {
      this.project.voiceVolume = clamp(Number(this.dom.voiceVolume.value) / 100, 0, 1);
      this.dom.voiceVolumeLabel.textContent = `${this.dom.voiceVolume.value}%`;
      this.audio.setVolumes({ music: this.project.music.volume, voice: this.project.voiceVolume });
      this.scheduleSave();
    });

    this.dom.goScenesAudio.addEventListener("click", () => this.setTab("scenes"));
    this.dom.narrationUpload.addEventListener("change", async () => {
      const file = this.dom.narrationUpload.files?.[0];
      const sceneId = this.uploadSceneId;
      this.dom.narrationUpload.value = "";
      this.uploadSceneId = null;
      if (!file || !sceneId) return;
      await this.uploadNarration(sceneId, file);
    });

    window.addEventListener("pagehide", () => {
      if (this.saveTimer) this.saveNow();
    });
    window.addEventListener("beforeunload", (event) => {
      if (this.saveTimer) this.saveNow();
      if (this.exportState.busy) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
  }

  registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return;
    const register = () => {
      navigator.serviceWorker.register("./sw.js").catch(() => undefined);
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }
}

const studio = new Studio();
studio.init().catch((error) => {
  console.error(error);
  const region = document.getElementById("toast-region");
  if (region) {
    region.append(
      element(
        "div",
        { class: "toast toast-error", role: "alert" },
        "Kinetext couldn't start. Reload the page to try again."
      )
    );
  }
});
