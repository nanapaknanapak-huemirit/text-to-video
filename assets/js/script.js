import { ANIMATION_IDS, LIMITS } from "./constants.js";
import { clamp, roundTo } from "./rng.js";

export function normalizeScriptText(text) {
  return String(text ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeSceneText(text) {
  return normalizeScriptText(text).replace(/\s+/gu, " ").slice(0, LIMITS.sceneTextChars).trim();
}

export function stripEmphasis(text) {
  return String(text ?? "").replace(/\*/g, "").replace(/\s+/gu, " ").trim();
}

export function parseEmphasis(text) {
  const words = [];
  let accent = false;
  for (const raw of String(text ?? "").split(/\s+/u)) {
    let display = "";
    let tokenAccent = false;
    for (const char of raw) {
      if (char === "*") {
        accent = !accent;
        continue;
      }
      display += char;
      if (accent) tokenAccent = true;
    }
    if (display) words.push({ text: display, accent: tokenAccent });
  }
  return words;
}

export function countWords(text) {
  return parseEmphasis(text).length;
}

const RTL_SCRIPT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u;
const STRONG_LETTER = /\p{L}/u;

export function detectDirection(text) {
  for (const char of stripEmphasis(text)) {
    if (!STRONG_LETTER.test(char)) continue;
    return RTL_SCRIPT.test(char) ? "rtl" : "ltr";
  }
  return "ltr";
}

export function autoDurationForText(text) {
  const words = countWords(text);
  if (!words) return 2.4;
  const chars = stripEmphasis(text).replace(/\s+/gu, "").length;
  const detail = clamp((chars - 40) / 110, 0, 2.4);
  return roundTo(clamp(1.55 + words * 0.34 + detail, 2.2, 12), 1);
}

export function clampFixedDuration(value, fallback = 3) {
  const number = Number(value);
  if (!Number.isFinite(number)) return clampFixedDuration(fallback, LIMITS.fixedDurationMin);
  return roundTo(clamp(number, LIMITS.fixedDurationMin, LIMITS.fixedDurationMax), 1);
}

export function defaultIdFactory() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `scene-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeNarrationMeta(meta) {
  if (!meta || typeof meta !== "object") return null;
  const duration = Number(meta.duration);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const name = String(meta.name ?? "Narration").trim().slice(0, 80) || "Narration";
  return {
    name,
    duration: roundTo(clamp(duration, 0.1, LIMITS.narrationSeconds + LIMITS.narrationTolerance), 2)
  };
}

export function makeScene(text, overrides = {}) {
  const clean = normalizeSceneText(text);
  const auto = autoDurationForText(clean);
  const scene = {
    id: typeof overrides.id === "string" && overrides.id ? overrides.id : defaultIdFactory(),
    text: clean,
    durationMode: overrides.durationMode === "fixed" ? "fixed" : "auto",
    duration: clampFixedDuration(overrides.duration ?? auto, auto),
    animation: ANIMATION_IDS.includes(overrides.animation) ? overrides.animation : "auto",
    narration: normalizeNarrationMeta(overrides.narration)
  };
  const section = typeof overrides.section === "string" ? overrides.section.trim().slice(0, 40) : "";
  if (section) scene.section = section;
  return scene;
}

function splitBlocks(text) {
  return normalizeScriptText(text)
    .split(/\n{2,}/)
    .map((block) => block.replace(/\s+/gu, " ").trim())
    .filter(Boolean);
}

function splitSentences(text) {
  const result = [];
  const boundary = /[.!?…]+["'”’)\]]*(?=\s|$)/gu;
  let start = 0;
  let match;
  while ((match = boundary.exec(text))) {
    const end = match.index + match[0].length;
    const piece = text.slice(start, end).trim();
    if (piece) result.push(piece);
    start = end;
    while (start < text.length && /\s/u.test(text[start])) start += 1;
  }
  const tail = text.slice(start).trim();
  if (tail) result.push(tail);
  return result.length ? result : text.trim() ? [text.trim()] : [];
}

function splitClauses(sentence) {
  const clauses = sentence.match(/[^,;:—–]+(?:[,;:—–]+|$)/gu) || [sentence];
  return clauses.map((clause) => clause.trim()).filter(Boolean);
}

function toAtoms(block) {
  const allWords = block.split(/\s+/u).filter(Boolean);
  if (allWords.length <= LIMITS.autoSceneWords && block.length <= LIMITS.autoSceneChars) return [block];
  const atoms = [];
  for (const sentence of splitSentences(block)) {
    const words = sentence.split(/\s+/u).filter(Boolean);
    if (words.length <= LIMITS.autoChunkWords && sentence.length <= LIMITS.autoChunkChars) {
      atoms.push(sentence);
      continue;
    }
    for (const clause of splitClauses(sentence)) {
      const clauseWords = clause.split(/\s+/u).filter(Boolean);
      if (clauseWords.length <= LIMITS.autoChunkWords && clause.length <= LIMITS.autoChunkChars) {
        atoms.push(clause);
        continue;
      }
      for (let index = 0; index < clauseWords.length; index += LIMITS.autoChunkWords) {
        atoms.push(clauseWords.slice(index, index + LIMITS.autoChunkWords).join(" "));
      }
    }
  }
  return atoms;
}

function autoChunks(block) {
  const chunks = [];
  let current = "";
  let currentWords = 0;
  for (const atom of toAtoms(block)) {
    const atomWords = atom.split(/\s+/u).filter(Boolean).length;
    const candidate = current ? `${current} ${atom}` : atom;
    if (current && (currentWords + atomWords > LIMITS.autoChunkWords || candidate.length > LIMITS.autoChunkChars)) {
      chunks.push(current);
      current = atom;
      currentWords = atomWords;
    } else {
      current = candidate;
      currentWords += atomWords;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function rebalanceChunks(chunks, maxScenes) {
  if (chunks.length <= maxScenes) return chunks;
  const result = [];
  for (let index = 0; index < maxScenes; index += 1) {
    const start = Math.floor((index * chunks.length) / maxScenes);
    const end = Math.max(start + 1, Math.floor(((index + 1) * chunks.length) / maxScenes));
    result.push(chunks.slice(start, end).join(" "));
  }
  return result;
}

export function parseScript(text, options = {}) {
  const idFactory = typeof options.idFactory === "function" ? options.idFactory : defaultIdFactory;
  const normalized = normalizeScriptText(text).slice(0, LIMITS.scriptChars);
  if (!normalized) return [];
  let blocks = splitBlocks(normalized);
  if (blocks.length === 1) blocks = autoChunks(blocks[0]);
  blocks = rebalanceChunks(blocks, LIMITS.scenes);
  return blocks.map((block) => makeScene(block, { id: idFactory() }));
}

export function parseSceneText(text) {
  const clean = normalizeSceneText(text);
  return {
    text: stripEmphasis(clean),
    words: parseEmphasis(clean),
    direction: detectDirection(clean)
  };
}
