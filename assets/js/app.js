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

const SVG_NS = "http://www.w3.org/2000/svg";
const TABS = ["script", "scenes", "look", "sound"];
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
  "tab-scenes",
  "tab-look",
  "tab-sound",
  "panel-script",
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

const dom = {};
const state = {
  project: null,
  timeline: null,
  renderer: null,
  audio: new AudioEngine(),
  buffers: new Map(),
  selectedSceneId: null,
  previewTime: 0,
  playing: false,
  loop: false,
  activeTab: "script",
  scriptDirty: false,
  storyboardTouched: false,
  saveTimer: 0,
  lastActiveSceneId: null,
  lastTransportSync: 0,
  playback: null,
  playToken: 0,
  rafId: 0,
  recorder: null,
  recordingSceneId: null,
  recordingPending: false,
  clipSceneId: null,
  clipRequest: 0,
  uploadSceneId: null,
  export: {
    supported: false,
    busy: false,
    controller: null,
    lastUrl: "",
    lastName: "",
    showProgress: false
  }
};

function camel(value) {
  return value.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function cacheDom() {
  for (const id of IDS) dom[camel(id)] = document.getElementById(id);
  dom.panels = {
    script: dom.panelScript,
    scenes: dom.panelScenes,
    look: dom.panelLook,
    sound: dom.panelSound
  };
  dom.tabs = {
    script: dom.tabScript,
    scenes: dom.tabScenes,
    look: dom.tabLook,
    sound: dom.tabSound
  };
}

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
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

function icon(name, className = "icon") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function getScene(sceneId) {
  return state.project.scenes.find((scene) => scene.id === sceneId) || null;
}

function clampTime(value) {
  const max = Math.max(0, state.timeline.total - 0.0001);
  return clamp(Number(value) || 0, 0, max);
}

function scenePreviewTime(entry) {
  const offset = Math.min(2, Math.max(0.35, entry.duration * 0.5));
  return Math.min(entry.start + offset, Math.max(entry.start, entry.end - 0.26));
}

function currentEntry() {
  if (!state.timeline.scenes.length) return null;
  return findSceneAt(state.timeline, clampTime(state.previewTime));
}

function activeEntryAt(time) {
  if (!state.timeline.scenes.length) return null;
  return findSceneAt(state.timeline, clamp(Number(time) || 0, 0, Math.max(0, state.timeline.total - 0.0001)));
}

function setSaveStatus(message, statusName) {
  dom.saveStatus.textContent = message;
  dom.saveStatus.dataset.state = statusName;
}

function scheduleSave(delay = 350) {
  globalThis.clearTimeout(state.saveTimer);
  setSaveStatus("Saving…", "saving");
  state.saveTimer = globalThis.setTimeout(() => saveNow(), delay);
}

function saveNow() {
  globalThis.clearTimeout(state.saveTimer);
  state.saveTimer = 0;
  const ok = saveProject(state.project);
  setSaveStatus(ok ? "Saved locally" : "Local saving unavailable", ok ? "saved" : "warning");
  return ok;
}

function showToast(message, tone = "info") {
  const region = dom.toastRegion;
  if (!region) return;
  while (region.children.length >= 3) region.firstElementChild?.remove();
  const toast = h("div", { class: `toast toast-${tone}`, role: tone === "error" ? "alert" : "status" }, message);
  region.append(toast);
  const lifetime = tone === "error" ? 6200 : 4200;
  globalThis.setTimeout(() => {
    toast.classList.add("is-leaving");
    globalThis.setTimeout(() => toast.remove(), 240);
  }, lifetime);
}

function friendlyError(error, fallback = "Something went wrong.") {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error.message === "string" && error.message.trim()) return error.message.trim();
  return fallback;
}

function setActiveTab(tab, { focus = false, force = false } = {}) {
  if (!TABS.includes(tab)) return;
  if (!force && state.export.busy) return;
  if (!force && state.recordingSceneId && tab !== "scenes") {
    showToast("Stop recording before leaving Scenes.", "warn");
    return;
  }
  state.activeTab = tab;
  for (const key of TABS) {
    const button = dom.tabs[key];
    const panel = dom.panels[key];
    const active = key === tab;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    panel.hidden = !active;
  }
  if (focus) dom.tabs[tab].focus();
}

function syncScriptMeta() {
  const raw = state.project.script;
  dom.scriptCount.textContent = `${raw.length} / ${LIMITS.scriptChars}`;
  dom.scriptDirty.hidden = !state.scriptDirty;
  const empty = !normalizeScriptText(raw);
  dom.buildStoryboard.disabled = empty || state.export.busy || Boolean(state.recordingSceneId);
  dom.clearScript.disabled =
    (!raw && state.project.scenes.length === 0) || state.export.busy || Boolean(state.recordingSceneId);
}

function syncLockedControls() {
  const locked = state.export.busy || Boolean(state.recordingSceneId);
  const recording = Boolean(state.recordingSceneId);
  const empty = !normalizeScriptText(state.project.script);
  dom.buildStoryboard.disabled = empty || locked;
  dom.clearScript.disabled = (!state.project.script && state.project.scenes.length === 0) || locked;
  dom.addScene.disabled = state.project.scenes.length >= LIMITS.scenes || locked;
  dom.scenesEmptyAction.disabled = locked;
  dom.goScenesAudio.disabled = locked;
  dom.narrationUpload.disabled = locked;
  dom.seedInput.disabled = state.export.busy;
  dom.shuffleSeed.disabled = locked;
  dom.resetProject.disabled = locked;
  dom.scriptInput.disabled = recording || state.export.busy;
  dom.scriptTitle.disabled = recording || state.export.busy;
  for (const key of TABS) {
    dom.tabs[key].disabled = state.export.busy || (recording && key !== "scenes");
  }
  if (state.recordingSceneId) setActiveTab("scenes", { force: true });
}

function populateOptionGrids() {
  dom.themeGrid.replaceChildren();
  for (const theme of THEMES) {
    const swatches = h("span", { class: "theme-swatches", "aria-hidden": "true" });
    for (const color of theme.swatch) {
      const swatch = h("i", { class: "swatch" });
      swatch.style.backgroundColor = color;
      swatches.append(swatch);
    }
    dom.themeGrid.append(
      h(
        "button",
        { type: "button", class: "choice-card theme-card", dataset: { theme: theme.id }, "aria-pressed": "false" },
        swatches,
        h("span", { class: "choice-copy" }, h("strong", { text: theme.name }), h("span", { text: theme.blurb }))
      )
    );
  }

  dom.ratioGrid.replaceChildren();
  for (const spec of Object.values(RATIOS)) {
    dom.ratioGrid.append(
      h(
        "button",
        { type: "button", class: "choice-card ratio-card", dataset: { ratio: spec.id }, "aria-pressed": "false" },
        h("span", { class: "ratio-shape", dataset: { orientation: spec.orientation }, "aria-hidden": "true" }),
        h(
          "span",
          { class: "choice-copy" },
          h("strong", { text: spec.label }),
          h("span", { text: `${spec.id} · ${spec.width} × ${spec.height}` })
        )
      )
    );
  }

  dom.musicGrid.replaceChildren();
  for (const mood of MUSIC_MOODS) {
    dom.musicGrid.append(
      h(
        "button",
        { type: "button", class: "choice-card music-card", dataset: { mood: mood.id }, "aria-pressed": "false" },
        h("span", { class: "music-mark", "aria-hidden": "true" }, icon(mood.id === "none" ? "mute" : "music")),
        h("span", { class: "choice-copy" }, h("strong", { text: mood.label }), h("span", { text: mood.blurb }))
      )
    );
  }

  dom.sampleList.replaceChildren();
  for (const sample of SAMPLE_SCRIPTS) {
    dom.sampleList.append(
      h(
        "button",
        { type: "button", class: "sample-chip", dataset: { sample: sample.id } },
        icon("film"),
        h(
          "span",
          { class: "sample-chip-copy" },
          h("strong", { text: sample.title }),
          h("span", { text: `${getTheme(sample.theme).name} · ${sample.ratio}` })
        )
      )
    );
  }
}

function syncThemeSelection() {
  for (const button of dom.themeGrid.querySelectorAll("[data-theme]")) {
    const active = button.dataset.theme === state.project.theme;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

function syncRatioSelection() {
  for (const button of dom.ratioGrid.querySelectorAll("[data-ratio]")) {
    const active = button.dataset.ratio === state.project.ratio;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

function syncMusicSelection() {
  for (const button of dom.musicGrid.querySelectorAll("[data-mood]")) {
    const active = button.dataset.mood === state.project.music.mood;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

function syncVolumeLabels() {
  const music = Math.round(state.project.music.volume * 100);
  const voice = Math.round(state.project.voiceVolume * 100);
  dom.musicVolume.value = String(music);
  dom.voiceVolume.value = String(voice);
  dom.musicVolumeLabel.textContent = `${music}%`;
  dom.voiceVolumeLabel.textContent = `${voice}%`;
  dom.musicVolume.disabled = state.project.music.mood === "none";
}

function applyRatio(ratio) {
  const spec = RATIOS[ratio] || RATIOS["9:16"];
  dom.previewCanvas.width = spec.previewWidth;
  dom.previewCanvas.height = spec.previewHeight;
  dom.stage.dataset.orientation = spec.orientation;
  dom.lookResolution.textContent = `${spec.width} × ${spec.height} · ${ratio}`;
  dom.previewWidthBadge.textContent = `${spec.width} × ${spec.height}`;
  state.renderer?.invalidateLayouts();
}

function updateAudioSummary() {
  const mood = MUSIC_MOODS.find((item) => item.id === state.project.music.mood) || MUSIC_MOODS[0];
  const voiced = countNarratedScenes(state.project);
  const total = state.project.scenes.length;
  dom.audioSummary.textContent = `${mood.label} · ${voiced} of ${total} scene${total === 1 ? "" : "s"} with narration.`;
}

function updateTimingUi() {
  const count = state.project.scenes.length;
  const total = state.timeline.total;
  dom.timingSummary.textContent = count
    ? `${count} scene${count === 1 ? "" : "s"} · ${formatTime(Math.ceil(total - 1e-6))}`
    : "No scenes yet";
  dom.timingSummary.classList.toggle("is-warning", state.timeline.tooLong);
  dom.timingWarning.hidden = !state.timeline.tooLong;
  dom.timingWarning.textContent = `This cut runs ${formatTime(Math.ceil(total - 1e-6))}, beyond the 2:00 export limit. Shorten a few scenes to export.`;
}

function syncExportControls() {
  const count = state.project.scenes.length;
  const hasText = state.project.scenes.some((scene) => scene.text.trim().length > 0);
  const tooLong = state.timeline.total > LIMITS.totalSeconds;
  const busy = state.export.busy;
  let reason = "";
  if (!state.export.supported) {
    reason = "Video export is not supported in this browser. Open Kinetext in a recent Chrome, Edge, or Firefox.";
  } else if (state.recordingSceneId) {
    reason = "Finish recording narration before exporting.";
  } else if (!count || !hasText) {
    reason = "Add a scene with some text to enable export.";
  } else if (tooLong) {
    reason = `Trim the film to 2:00 or less to export (currently ${formatTime(Math.ceil(state.timeline.total - 1e-6))}).`;
  }
  dom.exportButton.disabled = busy || Boolean(reason);
  dom.exportButton.classList.toggle("is-busy", busy);
  dom.exportButton.setAttribute("aria-busy", String(busy));
  const label = dom.exportButton.querySelector("[data-export-label]");
  if (label) label.textContent = busy ? "Exporting…" : "Export video";
  dom.exportCancel.hidden = !busy;
  dom.exportProgress.hidden = !state.export.showProgress;
  dom.exportResult.hidden = !state.export.lastUrl || busy;
  const spec = RATIOS[state.project.ratio] || RATIOS["9:16"];
  if (busy) {
    dom.exportNote.dataset.state = "busy";
    dom.exportNote.textContent = `Recording in real time at ${spec.width} × ${spec.height}. Keep this tab visible and in front; switching away cancels the export.`;
  } else if (reason) {
    dom.exportNote.dataset.state = "warning";
    dom.exportNote.textContent = reason;
  } else {
    dom.exportNote.dataset.state = "ready";
    dom.exportNote.textContent = `Records in real time at ${spec.width} × ${spec.height}, ${FRAME_RATE} fps with music and narration mixed in. Keep this tab visible and in front — switching tabs or minimizing cancels the export.`;
  }
}

function syncTransport() {
  const total = state.timeline.total;
  const totalLabel = total > 0 ? formatTime(Math.ceil(total - 1e-6)) : "0:00";
  const clamped = clamp(Number(state.previewTime) || 0, 0, Math.max(0, total));
  const percent = total > 0 ? clamp(clamped / total, 0, 1) * 100 : 0;
  const recording = Boolean(state.recordingSceneId);
  const locked = total <= 0 || state.export.busy || recording;
  dom.previewTime.textContent = `${formatTime(clamped)} / ${totalLabel}`;
  dom.previewRange.max = String(total);
  dom.previewRange.value = String(clamped);
  dom.previewRange.disabled = locked;
  dom.previewRange.style.setProperty("--progress", `${percent}%`);
  dom.previewPlay.disabled = locked;
  dom.previewPlay.dataset.playing = String(state.playing);
  dom.previewPlay.setAttribute("aria-label", state.playing ? "Pause preview" : "Play preview");
  dom.previewPlay.title = state.playing ? "Pause preview" : "Play preview";
  dom.canvasPlay.hidden = state.playing || locked;
  dom.canvasPlay.disabled = locked;
  dom.previewPrev.disabled = locked;
  dom.previewNext.disabled = locked;
  dom.previewLoop.setAttribute("aria-pressed", String(state.loop));
  dom.previewLoop.classList.toggle("is-active", state.loop);
  dom.previewLoop.disabled = state.export.busy || total <= 0;
  dom.previewEmpty.hidden = state.timeline.scenes.length > 0;
  const entry = activeEntryAt(state.previewTime);
  dom.previewScene.textContent = entry ? `Scene ${entry.index + 1} of ${state.timeline.scenes.length}` : "No scenes";
  dom.studioFilmTitle.textContent = state.project.title.trim() || "Untitled film";
  syncActiveScene(entry?.scene.id || null);
  syncExportControls();
}

function drawPreview(time = state.previewTime) {
  if (!state.renderer) return;
  state.renderer.draw(state.project, state.timeline, time);
}

function renderSceneMarkers() {
  dom.sceneMarkers.replaceChildren();
  const total = state.timeline.total;
  if (!total || !state.timeline.scenes.length) return;
  for (const entry of state.timeline.scenes) {
    const marker = h("button", {
      type: "button",
      class: "scene-marker",
      dataset: { sceneId: entry.scene.id },
      tabindex: "-1",
      "aria-label": `Jump to scene ${entry.index + 1}`,
      title: `Scene ${entry.index + 1}`,
      style: { left: `${(entry.start / total) * 100}%` }
    });
    marker.addEventListener("click", () => jumpToScene(entry.scene.id));
    dom.sceneMarkers.append(marker);
  }
}

function syncActiveScene(sceneId) {
  if (sceneId === state.lastActiveSceneId) return;
  state.lastActiveSceneId = sceneId;
  for (const card of dom.scenesList.querySelectorAll(".scene-card")) {
    card.classList.toggle("is-current", card.dataset.sceneId === sceneId);
  }
}

function syncSceneSelectionClasses() {
  for (const card of dom.scenesList.querySelectorAll(".scene-card")) {
    card.classList.toggle("is-selected", card.dataset.sceneId === state.selectedSceneId);
  }
}

function syncListenButtons() {
  for (const button of dom.scenesList.querySelectorAll('[data-action="listen"]')) {
    const card = button.closest(".scene-card");
    const active = Boolean(card && card.dataset.sceneId === state.clipSceneId);
    button.dataset.listening = String(active);
    button.setAttribute("aria-pressed", String(active));
    const label = button.querySelector("[data-listen-label]");
    if (label) label.textContent = active ? "Stop clip" : "Listen";
  }
}

function sceneTimingLabel(scene) {
  const total = sceneDuration(scene);
  const base = sceneBaseDuration(scene);
  const node = h("span", { class: "scene-duration", dataset: { timing: "" }, text: `${total.toFixed(1)}s` });
  node.title =
    total > base + 0.05 ? `Text ${base.toFixed(1)}s · narration extends this scene to ${total.toFixed(1)}s` : `Runs ${total.toFixed(1)}s`;
  return node;
}

function updateSceneCardTiming(card, scene) {
  const timing = card.querySelector("[data-timing]");
  if (timing) {
    const total = sceneDuration(scene);
    const base = sceneBaseDuration(scene);
    timing.textContent = `${total.toFixed(1)}s`;
    timing.title =
      total > base + 0.05 ? `Text ${base.toFixed(1)}s · narration extends this scene to ${total.toFixed(1)}s` : `Runs ${total.toFixed(1)}s`;
  }
  const input = card.querySelector('[data-field="duration"]');
  if (input) {
    const fixed = scene.durationMode === "fixed";
    input.disabled = !fixed || Boolean(state.recordingSceneId) || state.export.busy;
    input.value = (fixed ? scene.duration : sceneBaseDuration(scene)).toFixed(1);
  }
}

function renderSceneList() {
  const recordingActive = Boolean(state.recordingSceneId);
  const exportBusy = state.export.busy;
  const recordSupported = canRecordNarration();
  dom.scenesList.replaceChildren();
  dom.scenesEmpty.hidden = state.project.scenes.length > 0;
  dom.timingWarning.hidden = !state.timeline.tooLong;

  state.project.scenes.forEach((scene, index) => {
    const isRecording = state.recordingSceneId === scene.id;
    const starting = isRecording && state.recordingPending;
    const locked = recordingActive && !isRecording;
    const card = h("article", {
      class: `scene-card${isRecording ? " is-recording" : ""}${scene.id === state.selectedSceneId ? " is-selected" : ""}`,
      dataset: { sceneId: scene.id }
    });

    const iconButton = (action, iconName, label, disabled, danger = false) => {
      const button = h("button", {
        type: "button",
        class: `icon-button small${danger ? " danger" : ""}`,
        dataset: { action },
        "aria-label": label,
        title: label,
        disabled
      });
      button.append(icon(iconName));
      return button;
    };

    const tools = h(
      "div",
      { class: "scene-tools" },
      iconButton("move-up", "arrow-up", `Move scene ${index + 1} up`, index === 0 || locked || exportBusy),
      iconButton("move-down", "arrow-down", `Move scene ${index + 1} down`, index === state.project.scenes.length - 1 || locked || exportBusy),
      iconButton("delete", "trash", `Remove scene ${index + 1}`, locked || exportBusy, true)
    );

    const header = h(
      "header",
      { class: "scene-top" },
      h(
        "div",
        { class: "scene-heading" },
        h("span", { class: "scene-number", text: `Scene ${String(index + 1).padStart(2, "0")}` }),
        sceneTimingLabel(scene),
        scene.narration
          ? h("span", {
              class: "voice-pill",
              text: `Voice ${scene.narration.duration.toFixed(1)}s`,
              title: scene.narration.name
            })
          : null
      ),
      tools
    );

    const textArea = h("textarea", {
      class: "scene-text",
      dataset: { field: "text" },
      rows: 2,
      maxlength: LIMITS.sceneTextChars,
      placeholder: "What should this scene say? Use *asterisks* for emphasis.",
      "aria-label": `Scene ${index + 1} text`,
      value: scene.text,
      disabled: recordingActive || exportBusy
    });

    const animationSelect = h("select", {
      class: "field-select",
      dataset: { field: "animation" },
      "aria-label": `Scene ${index + 1} motion`,
      disabled: recordingActive || exportBusy
    });
    for (const item of ANIMATIONS) {
      animationSelect.append(h("option", { value: item.id, text: item.label }));
    }
    animationSelect.value = scene.animation;

    const modeSelect = h("select", {
      class: "field-select",
      dataset: { field: "duration-mode" },
      "aria-label": `Scene ${index + 1} timing mode`,
      disabled: recordingActive || exportBusy
    });
    modeSelect.append(h("option", { value: "auto", text: "Auto" }), h("option", { value: "fixed", text: "Fixed" }));
    modeSelect.value = scene.durationMode;

    const fixed = scene.durationMode === "fixed";
    const durationInput = h("input", {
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

    const options = h(
      "div",
      { class: "scene-options" },
      h("label", { class: "mini-field" }, h("span", { text: "Motion" }), animationSelect),
      h("label", { class: "mini-field" }, h("span", { text: "Timing" }), modeSelect),
      h("label", { class: "mini-field duration-field" }, h("span", { text: "Seconds" }), durationInput)
    );

    const narrationInfo = scene.narration
      ? h(
          "div",
          { class: "narration-file" },
          icon("speaker"),
          h("span", { class: "narration-name", text: scene.narration.name, title: scene.narration.name }),
          h("span", { class: "narration-time", text: `${scene.narration.duration.toFixed(1)}s` })
        )
      : h("div", { class: "narration-file is-empty" }, h("span", { text: "No narration yet — keep it text-only or add a voice take." }));

    const recordDisabled =
      exportBusy ||
      starting ||
      (!isRecording && (recordingActive || !recordSupported)) ||
      (isRecording && state.recordingPending);
    const recordButton = h("button", {
      type: "button",
      class: `chip-button record-button${isRecording ? " is-recording" : ""}`,
      dataset: { action: "record" },
      "aria-pressed": String(isRecording),
      disabled: recordDisabled,
      title: !recordSupported && !isRecording ? "Recording is not available in this browser." : ""
    });
    recordButton.append(icon(isRecording ? "stop" : "mic"));
    const recordLabel = h("span", {
      text: isRecording ? (starting ? "Starting voice…" : "Stop 0:00") : scene.narration ? "Re-record" : "Record"
    });
    if (isRecording && !starting) recordLabel.dataset.recordingTimer = "";
    recordButton.append(recordLabel);

    const uploadButton = h("button", {
      type: "button",
      class: "chip-button",
      dataset: { action: "upload" },
      disabled: recordingActive || exportBusy
    });
    uploadButton.append(icon("upload"), h("span", { text: scene.narration ? "Replace" : "Upload" }));

    const actions = h("div", { class: "narration-actions" }, recordButton, uploadButton);

    if (scene.narration) {
      const listening = state.clipSceneId === scene.id;
      const listenButton = h("button", {
        type: "button",
        class: "chip-button listen-button",
        dataset: { action: "listen", listening: String(listening) },
        "aria-pressed": String(listening),
        disabled: recordingActive || exportBusy
      });
      listenButton.append(
        icon("speaker", "icon icon-listen"),
        icon("stop", "icon icon-stop"),
        h("span", { dataset: { listenLabel: "" }, text: listening ? "Stop clip" : "Listen" })
      );
      actions.append(listenButton);
      actions.append(
        iconButton("remove-narration", "trash", "Remove narration for this scene", recordingActive || exportBusy, true)
      );
    }

    const narrationRow = h(
      "div",
      { class: "narration-row" },
      h("div", { class: "narration-head" }, h("span", { class: "field-kicker", text: "Narration" }), isRecording ? h("span", { class: "recording-dot", text: "Recording" }) : null),
      narrationInfo,
      actions
    );

    card.append(header, textArea, options, narrationRow);
    dom.scenesList.append(card);
  });

  if (state.project.scenes.length > 0) {
    dom.scenesList.querySelectorAll('[data-field="animation"]').forEach((select, index) => {
      select.value = state.project.scenes[index]?.animation || "auto";
    });
    dom.scenesList.querySelectorAll('[data-field="duration-mode"]').forEach((select, index) => {
      select.value = state.project.scenes[index]?.durationMode || "auto";
    });
  }

  state.lastActiveSceneId = null;
  syncSceneSelectionClasses();
  syncActiveScene(activeEntryAt(state.previewTime)?.scene.id || null);
  syncListenButtons();
  syncLockedControls();
}

function refreshProjectUi({ draw = true, markers = true, audio = true } = {}) {
  const max = Math.max(0, state.timeline.total - 0.0001);
  if (state.timeline.total <= 0) state.previewTime = 0;
  else state.previewTime = clamp(Number(state.previewTime) || 0, 0, max);
  if (markers) renderSceneMarkers();
  updateTimingUi();
  if (audio) updateAudioSummary();
  syncTransport();
  if (draw) drawPreview(state.previewTime);
}

function applyProjectToForm() {
  dom.scriptTitle.value = state.project.title;
  dom.scriptInput.value = state.project.script;
  dom.seedInput.value = String(state.project.seed);
  syncVolumeLabels();
  syncThemeSelection();
  syncRatioSelection();
  syncMusicSelection();
  syncScriptMeta();
  applyRatio(state.project.ratio);
  renderSceneList();
  refreshProjectUi();
  setActiveTab("script", { force: true });
  setSaveStatus("Saved locally", "saved");
}

function resetExportResult() {
  if (state.export.lastUrl) {
    try {
      URL.revokeObjectURL(state.export.lastUrl);
    } catch {
      state.export.lastUrl = "";
    }
  }
  state.export.lastUrl = "";
  state.export.lastName = "";
  state.export.showProgress = false;
  dom.exportBarFill.style.width = "0%";
  dom.exportStatus.textContent = "";
  dom.downloadAgain.removeAttribute("href");
  dom.downloadAgain.removeAttribute("download");
  dom.downloadAgain.textContent = "Download again";
}

function selectScene(sceneId, { preview = false } = {}) {
  if (!getScene(sceneId)) return;
  state.selectedSceneId = sceneId;
  syncSceneSelectionClasses();
  if (preview && !state.playing && !state.recordingSceneId) {
    const entry = state.timeline.scenes.find((item) => item.scene.id === sceneId);
    if (entry) {
      state.previewTime = scenePreviewTime(entry);
      syncTransport();
      drawPreview(state.previewTime);
    }
  }
}

function jumpToScene(sceneId) {
  const entry = state.timeline.scenes.find((item) => item.scene.id === sceneId);
  if (!entry) return;
  state.selectedSceneId = sceneId;
  syncSceneSelectionClasses();
  if (state.playing) {
    startPlayback(entry.start);
    return;
  }
  if (state.recordingSceneId) return;
  state.previewTime = scenePreviewTime(entry);
  syncTransport();
  drawPreview(state.previewTime);
}

function findSceneCard(sceneId) {
  for (const card of dom.scenesList.querySelectorAll(".scene-card")) {
    if (card.dataset.sceneId === sceneId) return card;
  }
  return null;
}

function stopClipAudition() {
  state.clipRequest += 1;
  if (!state.clipSceneId) {
    state.audio.stopClip();
    return;
  }
  state.clipSceneId = null;
  state.audio.stopClip();
  syncListenButtons();
}

async function stopPlayback({ atEnd = false } = {}) {
  state.playToken += 1;
  state.playing = false;
  state.playback = null;
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = 0;
  }
  state.audio.stopFilm();
  if (atEnd) state.previewTime = state.timeline.total;
  else state.previewTime = clampTime(state.previewTime);
  syncTransport();
  drawPreview(state.previewTime);
}

function playbackElapsed() {
  const playback = state.playback;
  if (!playback) return 0;
  if (playback.usingAudio && playback.film) return Math.max(0, state.audio.now() - playback.film.origin);
  return Math.max(0, (performance.now() - playback.fallbackStart) / 1000);
}

function tickPlayback() {
  if (!state.playing || !state.playback) return;
  state.rafId = 0;
  const total = state.timeline.total;
  const time = state.playback.fromTime + playbackElapsed();
  if (time >= total) {
    if (state.loop && total > 0) {
      state.previewTime = 0;
      drawPreview(0);
      syncTransport();
      startPlayback(0);
      return;
    }
    state.previewTime = total;
    stopPlayback({ atEnd: true });
    return;
  }
  state.previewTime = time;
  drawPreview(time);
  const now = performance.now();
  if (now - state.lastTransportSync > 80) {
    state.lastTransportSync = now;
    syncTransport();
  }
  state.rafId = requestAnimationFrame(tickPlayback);
}

async function startPlayback(fromTime = 0) {
  if (!state.timeline.scenes.length || state.timeline.total <= 0 || state.export.busy) return;
  if (state.recordingSceneId) {
    showToast("Stop recording before previewing.", "warn");
    return;
  }
  const total = state.timeline.total;
  const startAt = clamp(Number(fromTime) || 0, 0, Math.max(0, total - 0.001));
  const token = ++state.playToken;
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = 0;
  }
  state.audio.stopFilm();
  stopClipAudition();
  let film = null;
  let usingAudio = false;
  try {
    const ctx = await state.audio.unlock();
    if (token !== state.playToken) return;
    if (state.export.busy) return;
    state.audio.setVolumes({ music: state.project.music.volume, voice: state.project.voiceVolume });
    await ensureAllNarrationBuffers();
    if (token !== state.playToken) return;
    if (state.export.busy) return;
    let candidate = null;
    try {
      candidate = state.audio.playFilm({
        project: state.project,
        timeline: state.timeline,
        buffers: state.buffers,
        fromTime: startAt
      });
    } catch {
      candidate = null;
    }
    if (candidate && ctx.state === "running") {
      film = candidate;
      usingAudio = true;
    } else if (candidate) {
      state.audio.stopFilm();
    }
  } catch (error) {
    if (token !== state.playToken) return;
    state.playing = false;
    state.playback = null;
    syncTransport();
    showToast(friendlyError(error, "Couldn't start playback."), "error");
    return;
  }
  if (token !== state.playToken) return;
  state.playback = {
    fromTime: startAt,
    film: usingAudio ? film : null,
    usingAudio,
    fallbackStart: performance.now()
  };
  state.playing = true;
  state.previewTime = startAt;
  state.lastTransportSync = performance.now();
  syncTransport();
  drawPreview(startAt);
  state.rafId = requestAnimationFrame(tickPlayback);
}

async function togglePlayback() {
  if (state.export.busy) return;
  if (state.recordingSceneId) {
    showToast("Stop recording before previewing.", "warn");
    return;
  }
  if (state.playing) {
    stopPlayback();
    return;
  }
  if (!state.timeline.scenes.length || state.timeline.total <= 0) return;
  let from = clampTime(state.previewTime);
  if (from >= state.timeline.total - 0.03) from = 0;
  await startPlayback(from);
}

function jumpScene(direction) {
  if (!state.timeline.scenes.length || state.recordingSceneId) return;
  const entry = activeEntryAt(state.previewTime);
  const index = entry ? entry.index : 0;
  const nextIndex = clamp(index + direction, 0, state.timeline.scenes.length - 1);
  if (nextIndex === index && state.playing) return;
  const next = state.timeline.scenes[nextIndex];
  state.selectedSceneId = next.scene.id;
  syncSceneSelectionClasses();
  if (state.playing) {
    startPlayback(next.start);
    return;
  }
  state.previewTime = scenePreviewTime(next);
  syncTransport();
  drawPreview(state.previewTime);
}

function mergeStoryboard(oldScenes, freshScenes) {
  const pools = new Map();
  const used = new Set();
  for (const old of oldScenes) {
    if (!pools.has(old.text)) pools.set(old.text, []);
    pools.get(old.text).push(old);
  }
  return freshScenes.map((fresh) => {
    const pool = pools.get(fresh.text) || [];
    const match = pool.find((item) => !used.has(item));
    if (!match) return fresh;
    used.add(match);
    return { ...match, text: fresh.text };
  });
}

async function buildStoryboard() {
  if (state.recordingSceneId || state.export.busy) return;
  const script = normalizeScriptText(state.project.script);
  if (!script) {
    showToast("Write a sentence or two first.", "warn");
    dom.scriptInput.focus();
    return;
  }
  if (state.project.scenes.length && (state.scriptDirty || state.storyboardTouched)) {
    const ok = window.confirm(
      "Rebuild the storyboard from your script? Scene edits that no longer match the script will be replaced, and unmatched narration will be removed."
    );
    if (!ok) return;
  }
  if (state.playing) stopPlayback();
  stopClipAudition();
  state.audio.stopAll();
  const fresh = parseScript(script);
  const merged = mergeStoryboard(state.project.scenes, fresh);
  const keepIds = new Set(merged.map((scene) => scene.id));
  const keepNarrated = new Set(merged.filter((scene) => scene.narration).map((scene) => scene.id));
  for (const id of [...state.buffers.keys()]) {
    if (!keepIds.has(id)) state.buffers.delete(id);
  }
  state.project.script = script;
  state.project.scenes = merged;
  dom.scriptInput.value = script;
  state.scriptDirty = false;
  state.storyboardTouched = false;
  state.selectedSceneId = merged[0]?.id || null;
  state.lastActiveSceneId = null;
  state.timeline = buildTimeline(state.project);
  const first = state.timeline.scenes[0];
  state.previewTime = first ? scenePreviewTime(first) : 0;
  renderSceneList();
  refreshProjectUi();
  syncScriptMeta();
  saveNow();
  pruneNarrationBlobs(keepNarrated).catch(() => undefined);
  setActiveTab("scenes", { force: true });
  showToast(`Storyboard built — ${merged.length} scene${merged.length === 1 ? "" : "s"}.`, "success");
}

async function clearDraft() {
  if (state.recordingSceneId || state.export.busy) return;
  if (!state.project.script && !state.project.scenes.length) return;
  const ok = window.confirm("Clear the script and storyboard? This also removes all narration from the storyboard.");
  if (!ok) return;
  if (state.playing) stopPlayback();
  stopClipAudition();
  state.audio.stopAll();
  state.buffers.clear();
  clearNarrationBlobs().catch(() => undefined);
  resetExportResult();
  state.project.script = "";
  state.project.scenes = [];
  state.selectedSceneId = null;
  state.previewTime = 0;
  state.scriptDirty = false;
  state.storyboardTouched = false;
  state.lastActiveSceneId = null;
  state.timeline = buildTimeline(state.project);
  dom.scriptInput.value = "";
  renderSceneList();
  refreshProjectUi();
  syncScriptMeta();
  setActiveTab("script", { force: true });
  scheduleSave(0);
  showToast("Draft cleared. Start with a new sentence.", "info");
}

function addScene() {
  if (state.recordingSceneId || state.export.busy) return;
  if (state.project.scenes.length >= LIMITS.scenes) {
    showToast(`A film can have up to ${LIMITS.scenes} scenes.`, "warn");
    return;
  }
  if (state.playing) stopPlayback();
  stopClipAudition();
  const selectedIndex = state.project.scenes.findIndex((scene) => scene.id === state.selectedSceneId);
  const insertAt = selectedIndex >= 0 ? selectedIndex + 1 : state.project.scenes.length;
  const scene = makeScene("", { durationMode: "fixed", duration: 3 });
  state.project.scenes.splice(insertAt, 0, scene);
  state.selectedSceneId = scene.id;
  state.storyboardTouched = true;
  state.lastActiveSceneId = null;
  state.timeline = buildTimeline(state.project);
  const entry = state.timeline.scenes.find((item) => item.scene.id === scene.id);
  state.previewTime = entry ? scenePreviewTime(entry) : 0;
  renderSceneList();
  refreshProjectUi();
  scheduleSave();
  setActiveTab("scenes", { force: true });
  requestAnimationFrame(() => {
    const card = findSceneCard(scene.id);
    if (!card) return;
    card.scrollIntoView({ block: "nearest" });
    const field = card.querySelector('[data-field="text"]');
    field?.focus({ preventScroll: true });
  });
}

function moveScene(sceneId, direction) {
  if (state.recordingSceneId || state.export.busy) return;
  const index = state.project.scenes.findIndex((scene) => scene.id === sceneId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= state.project.scenes.length) return;
  if (state.playing) stopPlayback();
  const scenes = state.project.scenes;
  [scenes[index], scenes[target]] = [scenes[target], scenes[index]];
  state.storyboardTouched = true;
  state.lastActiveSceneId = null;
  state.timeline = buildTimeline(state.project);
  const entry = state.timeline.scenes.find((item) => item.scene.id === state.selectedSceneId);
  state.previewTime = entry ? scenePreviewTime(entry) : clampTime(state.previewTime);
  renderSceneList();
  refreshProjectUi();
  scheduleSave();
}

function deleteScene(sceneId) {
  if (state.recordingSceneId || state.export.busy) return;
  const scene = getScene(sceneId);
  if (!scene) return;
  const index = state.project.scenes.findIndex((item) => item.id === sceneId);
  if (scene.narration) {
    const ok = window.confirm("Remove this scene and its narration clip?");
    if (!ok) return;
  }
  if (state.playing) stopPlayback();
  if (state.clipSceneId === sceneId) stopClipAudition();
  const hadNarration = Boolean(scene.narration);
  state.project.scenes.splice(index, 1);
  state.buffers.delete(sceneId);
  if (hadNarration) deleteNarrationBlob(sceneId).catch(() => undefined);
  if (state.selectedSceneId === sceneId) {
    state.selectedSceneId = state.project.scenes[Math.min(index, state.project.scenes.length - 1)]?.id || null;
  }
  state.storyboardTouched = true;
  state.lastActiveSceneId = null;
  state.timeline = buildTimeline(state.project);
  const entry = state.timeline.scenes.find((item) => item.scene.id === state.selectedSceneId);
  state.previewTime = entry ? scenePreviewTime(entry) : 0;
  renderSceneList();
  refreshProjectUi();
  scheduleSave();
  showToast(hadNarration ? "Scene and narration removed." : "Scene removed.", "info");
}

function removeNarration(sceneId) {
  if (state.recordingSceneId || state.export.busy) return;
  const scene = getScene(sceneId);
  if (!scene?.narration) return;
  const ok = window.confirm("Remove this scene's narration clip?");
  if (!ok) return;
  if (state.playing) stopPlayback();
  if (state.clipSceneId === sceneId) stopClipAudition();
  scene.narration = null;
  state.buffers.delete(sceneId);
  deleteNarrationBlob(sceneId).catch(() => undefined);
  state.storyboardTouched = true;
  state.timeline = buildTimeline(state.project);
  const entry = state.timeline.scenes.find((item) => item.scene.id === sceneId);
  if (entry && !state.playing) state.previewTime = scenePreviewTime(entry);
  renderSceneList();
  refreshProjectUi();
  scheduleSave();
  showToast("Narration removed.", "info");
}

function onSceneTextInput(card, scene, target) {
  if (state.recordingSceneId || state.export.busy) return;
  scene.text = normalizeSceneText(target.value);
  state.storyboardTouched = true;
  if (state.playing) stopPlayback();
  state.timeline = buildTimeline(state.project);
  const entry = state.timeline.scenes.find((item) => item.scene.id === scene.id);
  if (entry) state.previewTime = scenePreviewTime(entry);
  updateSceneCardTiming(card, scene);
  refreshProjectUi({ audio: false });
  scheduleSave();
}

function onDurationModeChange(card, scene, value) {
  if (state.recordingSceneId || state.export.busy) return;
  scene.durationMode = value === "fixed" ? "fixed" : "auto";
  if (scene.durationMode === "fixed") scene.duration = clampFixedDuration(sceneBaseDuration(scene));
  state.storyboardTouched = true;
  if (state.playing) stopPlayback();
  state.timeline = buildTimeline(state.project);
  const entry = state.timeline.scenes.find((item) => item.scene.id === scene.id);
  if (entry) state.previewTime = scenePreviewTime(entry);
  updateSceneCardTiming(card, scene);
  refreshProjectUi();
  scheduleSave();
}

function onDurationChange(card, scene, value) {
  if (state.recordingSceneId || state.export.busy) return;
  scene.duration = clampFixedDuration(value, sceneBaseDuration(scene));
  state.storyboardTouched = true;
  if (state.playing) stopPlayback();
  state.timeline = buildTimeline(state.project);
  const entry = state.timeline.scenes.find((item) => item.scene.id === scene.id);
  if (entry) state.previewTime = scenePreviewTime(entry);
  updateSceneCardTiming(card, scene);
  refreshProjectUi();
  scheduleSave();
}

function onAnimationChange(scene, value) {
  if (state.recordingSceneId || state.export.busy) return;
  scene.animation = ANIMATION_IDS.includes(value) ? value : "auto";
  state.storyboardTouched = true;
  if (state.playing) stopPlayback();
  const entry = state.timeline.scenes.find((item) => item.scene.id === scene.id);
  if (entry) state.previewTime = scenePreviewTime(entry);
  syncTransport();
  drawPreview(state.previewTime);
  scheduleSave();
}

function clampFixedDuration(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return clampFixedDuration(fallback, LIMITS.fixedDurationMin);
  return Math.round(clamp(number, LIMITS.fixedDurationMin, LIMITS.fixedDurationMax) * 10) / 10;
}

function ensureNarrationBuffer(sceneId) {
  if (state.buffers.has(sceneId)) return Promise.resolve(state.buffers.get(sceneId));
  const scene = getScene(sceneId);
  if (!scene?.narration) return Promise.reject(new Error("No narration is attached to this scene."));
  return loadNarrationBlob(sceneId)
    .then((blob) => {
      if (!blob) throw new Error("That narration clip is missing from browser storage. Upload or record it again.");
      return blob.arrayBuffer();
    })
    .then((arrayBuffer) => state.audio.decode(arrayBuffer))
    .then((buffer) => {
      state.buffers.set(sceneId, buffer);
      return buffer;
    })
    .catch((error) => {
      if (error?.message?.startsWith("That narration clip")) throw error;
      throw new Error("That narration clip could not be loaded. Upload or record it again.");
    });
}

async function ensureAllNarrationBuffers() {
  for (const scene of state.project.scenes) {
    if (!scene.narration) {
      state.buffers.delete(scene.id);
      continue;
    }
    await ensureNarrationBuffer(scene.id);
  }
}

async function commitNarration(sceneId, { name, duration, blob, buffer }) {
  const scene = getScene(sceneId);
  if (!scene) throw new Error("That scene no longer exists.");
  if (state.playing) await stopPlayback();
  if (state.clipSceneId === sceneId) stopClipAudition();
  scene.narration = normalizeNarrationMeta({ name, duration });
  if (!scene.narration) throw new Error("That narration clip is too short or could not be read.");
  state.buffers.set(sceneId, buffer);
  state.selectedSceneId = sceneId;
  state.storyboardTouched = true;
  let stored = true;
  try {
    await saveNarrationBlob(sceneId, blob);
  } catch {
    stored = false;
  }
  state.timeline = buildTimeline(state.project);
  const entry = state.timeline.scenes.find((item) => item.scene.id === sceneId);
  if (entry) state.previewTime = scenePreviewTime(entry);
  renderSceneList();
  refreshProjectUi();
  saveNow();
  if (!stored) {
    showToast("Narration is ready for this session, but browser storage is unavailable. It may not survive a reload.", "warn");
  } else {
    showToast(`Narration added (${scene.narration.duration.toFixed(1)}s).`, "success");
  }
}

async function handleNarrationUpload(sceneId, file) {
  if (state.recordingSceneId || state.export.busy) return;
  if (!getScene(sceneId)) return;
  let valid;
  try {
    valid = validateNarrationFile(file);
  } catch (error) {
    showToast(friendlyError(error, "That audio file is not supported."), "error");
    return;
  }
  try {
    if (state.playing) await stopPlayback();
    await state.audio.unlock();
    const arrayBuffer = await valid.arrayBuffer();
    let buffer;
    try {
      buffer = await state.audio.decode(arrayBuffer);
    } catch {
      throw new Error("Couldn't decode that audio file. Try an MP3, WAV, or M4A file.");
    }
    if (narrationTooLong(buffer.duration)) {
      throw new Error(
        `Narration must be ${LIMITS.narrationSeconds} seconds or shorter. That clip is ${buffer.duration.toFixed(1)} seconds.`
      );
    }
    const cleanName = valid.name.replace(/\.[^.]+$/, "").trim() || "Narration";
    await commitNarration(sceneId, {
      name: cleanName,
      duration: buffer.duration,
      blob: valid,
      buffer
    });
  } catch (error) {
    showToast(friendlyError(error, "Couldn't add that narration."), "error");
  }
}

async function commitRecordedNarration(sceneId, result) {
  try {
    if (!getScene(sceneId)) return;
    await state.audio.unlock();
    let buffer;
    try {
      buffer = await state.audio.decode(await result.blob.arrayBuffer());
    } catch {
      throw new Error("Couldn't decode the recording. Please try again.");
    }
    const duration = Math.min(buffer.duration, LIMITS.narrationSeconds + LIMITS.narrationTolerance);
    await commitNarration(sceneId, {
      name: "Recorded narration",
      duration,
      blob: result.blob,
      buffer
    });
  } catch (error) {
    showToast(friendlyError(error, "Couldn't save that recording."), "error");
  }
}

function updateRecordingDisplay(elapsed, max) {
  const card = dom.scenesList.querySelector(".scene-card.is-recording");
  const timer = card?.querySelector("[data-recording-timer]");
  if (timer) timer.textContent = `Stop ${formatTime(elapsed)} / ${formatTime(max)}`;
}

function finalizeRecording(sceneId, recorderInstance, result) {
  if (state.recorder === recorderInstance) {
    state.recorder = null;
    state.recordingSceneId = null;
    state.recordingPending = false;
    renderSceneList();
    syncTransport();
  }
  if (result) commitRecordedNarration(sceneId, result);
}

async function startRecording(sceneId) {
  if (state.export.busy) return;
  if (state.recordingSceneId) {
    if (state.recordingSceneId === sceneId) {
      const active = state.recorder;
      if (active && !state.recordingPending) {
        try {
          await active.stop();
        } catch (error) {
          showToast(friendlyError(error, "Couldn't stop the recording."), "error");
        }
      }
    } else {
      showToast("Finish the current recording first.", "warn");
    }
    return;
  }
  if (!canRecordNarration()) {
    showToast("Recording is not available in this browser. Upload an audio file instead.", "error");
    return;
  }
  if (!getScene(sceneId)) return;
  if (state.playing) stopPlayback();
  stopClipAudition();
  state.selectedSceneId = sceneId;
  state.recordingSceneId = sceneId;
  state.recordingPending = true;
  let recorder;
  recorder = new NarrationRecorder({
    maxSeconds: LIMITS.narrationSeconds,
    onTick: (elapsed, max) => updateRecordingDisplay(elapsed, max),
    onFinished: (result) => finalizeRecording(sceneId, recorder, result),
    onError: (error) => {
      showToast(friendlyError(error, "Recording failed."), "error");
      if (state.recorder === recorder) {
        state.recorder = null;
        state.recordingSceneId = null;
        state.recordingPending = false;
        renderSceneList();
        syncTransport();
      }
    }
  });
  renderSceneList();
  syncTransport();
  try {
    await recorder.start();
    if (state.recordingSceneId !== sceneId) {
      recorder.cancel();
      return;
    }
    state.recorder = recorder;
    state.recordingPending = false;
    renderSceneList();
    updateRecordingDisplay(0, LIMITS.narrationSeconds);
  } catch (error) {
    state.recorder = null;
    state.recordingSceneId = null;
    state.recordingPending = false;
    renderSceneList();
    syncTransport();
    showToast(friendlyError(error, "Couldn't start recording."), "error");
  }
}

async function toggleListen(sceneId) {
  if (state.recordingSceneId || state.export.busy) return;
  if (state.clipSceneId === sceneId) {
    stopClipAudition();
    return;
  }
  const scene = getScene(sceneId);
  if (!scene?.narration) return;
  if (state.playing) await stopPlayback();
  stopClipAudition();
  const request = state.clipRequest;
  try {
    await state.audio.unlock();
    if (request !== state.clipRequest) return;
    state.audio.setVolumes({ music: state.project.music.volume, voice: state.project.voiceVolume });
    const buffer = await ensureNarrationBuffer(sceneId);
    if (request !== state.clipRequest) return;
    state.clipSceneId = sceneId;
    syncListenButtons();
    await state.audio.playClip(buffer, {
      onEnded: () => {
        if (state.clipSceneId === sceneId) {
          state.clipSceneId = null;
          syncListenButtons();
        }
      }
    });
  } catch (error) {
    state.clipSceneId = null;
    syncListenButtons();
    showToast(friendlyError(error, "Couldn't play that narration."), "error");
  }
}

function sampleProject(sample) {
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

async function replaceProject(raw, { clearAudio = false, message = "" } = {}) {
  if (state.export.busy) return;
  if (state.recorder) {
    state.recorder.cancel();
    state.recorder = null;
  }
  state.recordingSceneId = null;
  state.recordingPending = false;
  if (state.playing) await stopPlayback();
  stopClipAudition();
  state.audio.stopAll();
  if (clearAudio) {
    state.buffers.clear();
    try {
      await clearNarrationBlobs();
    } catch {
      state.buffers.clear();
    }
  }
  resetExportResult();
  state.project = normalizeProject(raw);
  state.timeline = buildTimeline(state.project);
  state.selectedSceneId = state.project.scenes[0]?.id || null;
  state.previewTime = state.timeline.scenes[0] ? scenePreviewTime(state.timeline.scenes[0]) : 0;
  state.scriptDirty = false;
  state.storyboardTouched = false;
  state.lastActiveSceneId = null;
  applyProjectToForm();
  saveNow();
  if (message) showToast(message, "success");
}

async function resetProject() {
  if (state.recordingSceneId || state.export.busy) return;
  const ok = window.confirm("Reset the project to the sample film? Your script, scenes, and narration will be cleared.");
  if (!ok) return;
  clearSavedProject();
  await replaceProject(createDefaultProject(), { clearAudio: true, message: "Project reset to the sample film." });
}

function triggerDownload(url, fileName) {
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
}

function updateExportProgress(time, total, progress) {
  const percent = Math.round(clamp(progress, 0, 1) * 100);
  dom.exportBarFill.style.width = `${percent}%`;
  dom.exportStatus.textContent = `Recording ${formatTime(time)} / ${formatTime(Math.ceil(total - 1e-6))} · ${percent}%`;
}

function setExportBusy(busy) {
  state.export.busy = busy;
  dom.editorPanel.inert = busy;
  dom.editorPanel.setAttribute("aria-busy", String(busy));
  dom.studioApp.classList.toggle("is-exporting", busy);
  syncLockedControls();
  syncTransport();
}

async function handleExport() {
  if (state.export.busy) return;
  if (!state.export.supported) {
    showToast("Video export is not supported in this browser. Try a recent Chrome, Edge, or Firefox.", "error");
    return;
  }
  if (!state.timeline.scenes.length || state.timeline.total <= 0) return;
  if (state.timeline.total > LIMITS.totalSeconds) {
    showToast("Trim the film to 2:00 or less before exporting.", "warn");
    return;
  }
  if (state.recordingSceneId) {
    showToast("Finish recording narration before exporting.", "warn");
    return;
  }
  if (state.playing) await stopPlayback();
  stopClipAudition();
  state.export.controller = new AbortController();
  state.export.showProgress = true;
  dom.exportBarFill.style.width = "0%";
  dom.exportStatus.textContent = "Preparing export…";
  setExportBusy(true);
  try {
    await state.audio.unlock();
    state.audio.setVolumes({ music: state.project.music.volume, voice: state.project.voiceVolume });
    await ensureAllNarrationBuffers();
    const spec = RATIOS[state.project.ratio] || RATIOS["9:16"];
    dom.exportStatus.textContent = `Preparing ${spec.width} × ${spec.height} export…`;
    const result = await exportFilm({
      project: state.project,
      timeline: state.timeline,
      audio: state.audio,
      buffers: state.buffers,
      signal: state.export.controller.signal,
      onProgress: ({ time, total, progress }) => updateExportProgress(time, total, progress),
      onStatus: (message) => {
        dom.exportStatus.textContent = message;
      }
    });
    const base = slugify(state.project.title || "kinetext-film");
    const fileName = `${base}.${result.extension}`;
    if (state.export.lastUrl) {
      try {
        URL.revokeObjectURL(state.export.lastUrl);
      } catch {
        state.export.lastUrl = "";
      }
    }
    const url = URL.createObjectURL(result.blob);
    state.export.lastUrl = url;
    state.export.lastName = fileName;
    dom.downloadAgain.href = url;
    dom.downloadAgain.download = fileName;
    dom.downloadAgain.textContent = `Download ${fileName} (${formatBytes(result.blob.size)})`;
    dom.exportBarFill.style.width = "100%";
    dom.exportStatus.textContent = `Ready — ${fileName} · ${result.width} × ${result.height} · ${formatBytes(result.blob.size)}`;
    triggerDownload(url, fileName);
    showToast("Video exported. Check your downloads.", "success");
  } catch (error) {
    dom.exportBarFill.style.width = "0%";
    if (error?.name === "ExportCancelledError" || error?.name === "AbortError") {
      dom.exportStatus.textContent = error.message || "Export cancelled.";
      showToast(dom.exportStatus.textContent, "warn");
    } else {
      console.error(error);
      dom.exportStatus.textContent = friendlyError(error, "Export failed. Try a shorter film or another browser.");
      showToast(dom.exportStatus.textContent, "error");
    }
  } finally {
    state.export.controller = null;
    setExportBusy(false);
    state.audio.setVolumes({ music: state.project.music.volume, voice: state.project.voiceVolume });
  }
}

async function reconcileNarrationMetadata() {
  let ids;
  try {
    ids = await listNarrationIds();
  } catch {
    return;
  }
  const available = new Set(ids);
  let changed = false;
  for (const scene of state.project.scenes) {
    if (scene.narration && !available.has(scene.id)) {
      scene.narration = null;
      state.buffers.delete(scene.id);
      changed = true;
    }
  }
  if (!changed) return;
  state.timeline = buildTimeline(state.project);
  renderSceneList();
  refreshProjectUi();
  scheduleSave();
  showToast("Some narration clips were missing from browser storage and were removed.", "warn");
}

function onScenesClick(event) {
  const card = event.target.closest(".scene-card");
  if (!card) return;
  const sceneId = card.dataset.sceneId;
  const button = event.target.closest("button[data-action]");
  if (!button) {
    if (event.target.closest("textarea, select, input, a")) return;
    selectScene(sceneId, { preview: !state.playing });
    return;
  }
  if (button.disabled) return;
  const action = button.dataset.action;
  if (action === "move-up") moveScene(sceneId, -1);
  else if (action === "move-down") moveScene(sceneId, 1);
  else if (action === "delete") deleteScene(sceneId);
  else if (action === "record") startRecording(sceneId);
  else if (action === "upload") {
    if (state.recordingSceneId || state.export.busy) return;
    state.uploadSceneId = sceneId;
    dom.narrationUpload.value = "";
    dom.narrationUpload.click();
  } else if (action === "listen") toggleListen(sceneId);
  else if (action === "remove-narration") removeNarration(sceneId);
}

function onScenesInput(event) {
  const target = event.target;
  if (!target.matches('textarea[data-field="text"]')) return;
  const card = target.closest(".scene-card");
  const scene = card ? getScene(card.dataset.sceneId) : null;
  if (!card || !scene) return;
  onSceneTextInput(card, scene, target);
}

function onScenesChange(event) {
  const target = event.target;
  const field = target.dataset?.field;
  if (!field || field === "text") return;
  const card = target.closest(".scene-card");
  const scene = card ? getScene(card.dataset.sceneId) : null;
  if (!card || !scene) return;
  if (field === "duration-mode") onDurationModeChange(card, scene, target.value);
  else if (field === "duration") onDurationChange(card, scene, target.value);
  else if (field === "animation") onAnimationChange(scene, target.value);
}

function onScenesFocusIn(event) {
  const target = event.target;
  if (!target.matches('textarea[data-field="text"], select[data-field], input[data-field="duration"]')) return;
  const card = target.closest(".scene-card");
  if (!card) return;
  selectScene(card.dataset.sceneId, { preview: !state.playing });
}

function bindUiEvents() {
  const togglePlay = () => togglePlayback();
  dom.previewPlay.addEventListener("click", togglePlay);
  dom.canvasPlay.addEventListener("click", togglePlay);
  dom.previewCanvas.addEventListener("click", togglePlay);
  dom.previewCanvas.addEventListener("keydown", (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    togglePlay();
  });
  dom.previewPrev.addEventListener("click", () => jumpScene(-1));
  dom.previewNext.addEventListener("click", () => jumpScene(1));
  dom.previewLoop.addEventListener("click", () => {
    state.loop = !state.loop;
    syncTransport();
  });
  dom.previewRange.addEventListener("input", () => {
    if (state.export.busy || state.recordingSceneId) return;
    if (state.playing) stopPlayback();
    state.previewTime = clampTime(Number(dom.previewRange.value));
    syncTransport();
    drawPreview(state.previewTime);
  });

  dom.exportButton.addEventListener("click", handleExport);
  dom.exportCancel.addEventListener("click", () => state.export.controller?.abort());
  dom.resetProject.addEventListener("click", resetProject);

  dom.tabScript.parentElement.addEventListener("click", (event) => {
    const button = event.target.closest("[role='tab'][data-tab]");
    if (!button || button.disabled) return;
    setActiveTab(button.dataset.tab);
  });
  dom.tabScript.parentElement.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const current = TABS.indexOf(state.activeTab);
    let next = current;
    if (event.key === "ArrowLeft") next = (current - 1 + TABS.length) % TABS.length;
    else if (event.key === "ArrowRight") next = (current + 1) % TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TABS.length - 1;
    if (state.recordingSceneId && TABS[next] !== "scenes") return;
    setActiveTab(TABS[next], { focus: true });
  });

  dom.scriptTitle.addEventListener("input", () => {
    state.project.title = dom.scriptTitle.value.slice(0, 70);
    dom.studioFilmTitle.textContent = state.project.title.trim() || "Untitled film";
    scheduleSave();
  });
  dom.scriptInput.addEventListener("input", () => {
    if (state.recordingSceneId || state.export.busy) return;
    state.project.script = dom.scriptInput.value.slice(0, LIMITS.scriptChars);
    if (dom.scriptInput.value.length > LIMITS.scriptChars) dom.scriptInput.value = state.project.script;
    state.scriptDirty = true;
    syncScriptMeta();
    scheduleSave();
  });
  dom.buildStoryboard.addEventListener("click", buildStoryboard);
  dom.clearScript.addEventListener("click", clearDraft);
  dom.sampleList.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-sample]");
    if (!button || state.recordingSceneId || state.export.busy) return;
    const sample = getSample(button.dataset.sample);
    if (!sample) return;
    const ok = window.confirm(`Load "${sample.title}"? It will replace your current draft and narration.`);
    if (!ok) return;
    await replaceProject(sampleProject(sample), { clearAudio: true, message: `Loaded “${sample.title}”.` });
  });

  dom.addScene.addEventListener("click", addScene);
  dom.scenesEmptyAction.addEventListener("click", () => setActiveTab("script"));
  dom.scenesList.addEventListener("click", onScenesClick);
  dom.scenesList.addEventListener("input", onScenesInput);
  dom.scenesList.addEventListener("change", onScenesChange);
  dom.scenesList.addEventListener("focusin", onScenesFocusIn);

  dom.themeGrid.addEventListener("click", (event) => {
    const button = event.target.closest("[data-theme]");
    if (!button || state.export.busy || state.recordingSceneId) return;
    const theme = button.dataset.theme;
    if (theme === state.project.theme || !THEMES.some((item) => item.id === theme)) return;
    state.project.theme = theme;
    syncThemeSelection();
    state.renderer?.invalidateLayouts();
    drawPreview(state.previewTime);
    scheduleSave();
  });

  dom.ratioGrid.addEventListener("click", (event) => {
    const button = event.target.closest("[data-ratio]");
    if (!button || state.export.busy || state.recordingSceneId) return;
    const ratio = button.dataset.ratio;
    if (ratio === state.project.ratio || !RATIOS[ratio]) return;
    if (state.playing) stopPlayback();
    state.project.ratio = ratio;
    syncRatioSelection();
    applyRatio(ratio);
    syncTransport();
    drawPreview(state.previewTime);
    scheduleSave();
  });

  dom.seedInput.addEventListener("input", () => {
    if (state.recordingSceneId || state.export.busy) return;
    if (dom.seedInput.value === "") return;
    const value = Number(dom.seedInput.value);
    if (!Number.isFinite(value)) return;
    state.project.seed = Math.round(clamp(value, 1, 999999));
    if (!state.playing) drawPreview(state.previewTime);
    scheduleSave();
  });
  dom.seedInput.addEventListener("change", () => {
    dom.seedInput.value = String(state.project.seed);
  });
  dom.shuffleSeed.addEventListener("click", () => {
    if (state.recordingSceneId || state.export.busy) return;
    state.project.seed = Math.floor(Math.random() * 999999) + 1;
    dom.seedInput.value = String(state.project.seed);
    if (!state.playing) drawPreview(state.previewTime);
    scheduleSave();
  });

  dom.musicGrid.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-mood]");
    if (!button || state.export.busy || state.recordingSceneId) return;
    const mood = button.dataset.mood;
    if (mood === state.project.music.mood || !MUSIC_IDS.includes(mood)) return;
    state.project.music.mood = mood;
    syncMusicSelection();
    syncVolumeLabels();
    updateAudioSummary();
    scheduleSave();
    if (state.playing) await startPlayback(clampTime(state.previewTime));
  });

  dom.musicVolume.addEventListener("input", () => {
    state.project.music.volume = clamp(Number(dom.musicVolume.value) / 100, 0, 1);
    dom.musicVolumeLabel.textContent = `${dom.musicVolume.value}%`;
    state.audio.setVolumes({ music: state.project.music.volume, voice: state.project.voiceVolume });
    scheduleSave();
  });
  dom.voiceVolume.addEventListener("input", () => {
    state.project.voiceVolume = clamp(Number(dom.voiceVolume.value) / 100, 0, 1);
    dom.voiceVolumeLabel.textContent = `${dom.voiceVolume.value}%`;
    state.audio.setVolumes({ music: state.project.music.volume, voice: state.project.voiceVolume });
    scheduleSave();
  });

  dom.goScenesAudio.addEventListener("click", () => setActiveTab("scenes"));
  dom.narrationUpload.addEventListener("change", async () => {
    const file = dom.narrationUpload.files?.[0];
    const sceneId = state.uploadSceneId;
    dom.narrationUpload.value = "";
    state.uploadSceneId = null;
    if (!file || !sceneId) return;
    await handleNarrationUpload(sceneId, file);
  });

  window.addEventListener("pagehide", () => {
    if (state.saveTimer) saveNow();
  });
  window.addEventListener("beforeunload", (event) => {
    if (state.saveTimer) saveNow();
    if (state.export.busy) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (!/^https?:$/.test(location.protocol)) return;
  const register = () => {
    navigator.serviceWorker.register("./sw.js").catch(() => undefined);
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

async function init() {
  cacheDom();
  state.export.supported = videoExportSupported();
  state.project = loadProject();
  state.timeline = buildTimeline(state.project);
  state.selectedSceneId = state.project.scenes[0]?.id || null;
  state.previewTime = state.timeline.scenes[0] ? scenePreviewTime(state.timeline.scenes[0]) : 0;
  dom.narrationUpload.accept = NARRATION_UPLOAD_ACCEPT;
  populateOptionGrids();
  bindUiEvents();
  try {
    await loadFonts();
  } catch {
    state.renderer = null;
  }
  state.renderer = createFilmRenderer(dom.previewCanvas);
  applyProjectToForm();
  await reconcileNarrationMetadata();
  registerServiceWorker();
}

init().catch((error) => {
  console.error(error);
  const region = document.getElementById("toast-region");
  if (region) {
    const toast = document.createElement("div");
    toast.className = "toast toast-error";
    toast.setAttribute("role", "alert");
    toast.textContent = "Kinetext couldn't start. Reload the page to try again.";
    region.append(toast);
  }
});
