import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(process.cwd());
const errors = [];
const notes = [];
const TAGLINE = "a film-making-friendly platform that turns text into video";

function fail(message) {
  errors.push(message);
}

function read(relativePath) {
  const file = join(root, relativePath);
  if (!existsSync(file)) {
    fail(`Missing file: ${relativePath}`);
    return "";
  }
  return readFileSync(file, "utf8");
}

function walk(directory, output = []) {
  for (const entry of readdirSync(directory)) {
    if (entry === "node_modules" || entry === "_site" || entry === ".git") continue;
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) walk(full, output);
    else output.push(full);
  }
  return output;
}

function pngDimensions(file) {
  const buffer = readFileSync(file);
  if (buffer.length < 24) return null;
  const signature = buffer.subarray(0, 8).toString("hex");
  if (signature !== "89504e470d0a1a0a") return null;
  if (buffer.subarray(12, 16).toString("ascii") !== "IHDR") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const required = [
  "index.html",
  "manifest.webmanifest",
  "sw.js",
  "package.json",
  "README.md",
  "PROJECT.md",
  "project.json",
  "LICENSE",
  "THIRD_PARTY.md",
  ".nojekyll",
  ".github/workflows/pages.yml",
  "assets/favicon.svg",
  "assets/css/theme.css",
  "assets/css/studio.css",
  "assets/fonts/SpaceGrotesk-wght.ttf",
  "assets/fonts/InstrumentSerif-Regular.ttf",
  "assets/fonts/InstrumentSerif-Italic.ttf",
  "assets/fonts/licenses/SpaceGrotesk-OFL.txt",
  "assets/fonts/licenses/InstrumentSerif-OFL.txt",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/icons/icon-maskable-512.png",
  "assets/icons/og.png",
  "assets/js/app.js",
  "assets/js/audio.js",
  "assets/js/constants.js",
  "assets/js/exporter.js",
  "assets/js/layout.js",
  "assets/js/mime.js",
  "assets/js/music.js",
  "assets/js/narration.js",
  "assets/js/render.js",
  "assets/js/rng.js",
  "assets/js/samples.js",
  "assets/js/script.js",
  "assets/js/song.js",
  "assets/js/state.js",
  "assets/js/storage.js",
  "assets/js/themes.js",
  "assets/js/timeline.js"
];

for (const file of required) {
  if (!existsSync(join(root, file))) fail(`Missing required file: ${file}`);
}

const html = read("index.html");
const htmlIds = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const seenIds = new Set();
for (const id of htmlIds) {
  if (seenIds.has(id)) fail(`Duplicate id in index.html: ${id}`);
  seenIds.add(id);
}

if (!html.includes(TAGLINE)) fail(`index.html must state the positioning: ${TAGLINE}`);
if (!/<script\s+type="module"\s+src="assets\/js\/app\.js">/.test(html)) {
  fail("index.html must load assets/js/app.js as a module");
}

const htmlRefs = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
for (const reference of htmlRefs) {
  if (!reference || reference.startsWith("#")) continue;
  if (/^(?:https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(reference)) continue;
  if (reference.startsWith("/")) fail(`Root-relative reference breaks project Pages: ${reference}`);
  const clean = reference.split(/[?#]/)[0];
  if (!existsSync(join(root, clean))) fail(`HTML reference does not exist: ${reference}`);
}

const app = read("assets/js/app.js");
const idsBlock = app.match(/const IDS = \[([\s\S]*?)\];/);
if (!idsBlock) fail("assets/js/app.js is missing the IDS cache list");
else {
  const listed = [...idsBlock[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  if (!listed.length) fail("assets/js/app.js IDS list is empty");
  for (const id of listed) {
    if (!seenIds.has(id)) fail(`app.js expects an element that index.html does not define: #${id}`);
  }
  notes.push(`${listed.length} wired ids`);
}

const css = read("assets/css/theme.css") + "\n" + read("assets/css/studio.css");
if (!/\[hidden\]\s*\{\s*display:\s*none/.test(css)) {
  fail("CSS must force [hidden] { display: none } so hidden controls stay hidden.");
}
for (const match of css.matchAll(/url\(([^)]+)\)/g)) {
  const reference = match[1].trim().replace(/^["']|["']$/g, "");
  if (/^(?:data:|https?:|\/\/|#)/i.test(reference)) {
    if (/^https?:/i.test(reference)) fail(`Remote CSS URL is not allowed: ${reference}`);
    continue;
  }
  if (reference.startsWith("/")) fail(`Root-relative CSS URL breaks project Pages: ${reference}`);
  const clean = reference.split(/[?#]/)[0];
  if (!existsSync(join(root, "assets/css", clean))) fail(`CSS reference does not exist: ${reference}`);
}

const jsFiles = walk(join(root, "assets/js")).filter((file) => file.endsWith(".js"));
for (const file of jsFiles) {
  const source = readFileSync(file, "utf8");
  const relativePath = file.slice(root.length + 1);
  for (const match of source.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)) {
    const specifier = match[1];
    if (/^(?:https?:)?\/\//.test(specifier)) fail(`Remote module import found in ${relativePath}: ${specifier}`);
    if (!specifier.startsWith(".")) continue;
    const target = resolve(dirname(file), specifier);
    if (!existsSync(target)) fail(`Unresolved import in ${relativePath}: ${specifier}`);
  }
  if (/(?:\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|sendBeacon)/.test(source)) {
    fail(`Runtime network API found in ${relativePath}; the studio must stay local-first.`);
  }
  const syntax = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (syntax.status !== 0) {
    const detail = (syntax.stderr || "").split("\n").find((line) => line.includes("Error")) || "syntax error";
    fail(`Syntax error in ${relativePath}: ${detail.trim()}`);
  }
}

for (const extra of ["sw.js", "scripts/serve.mjs", "scripts/build.mjs", "scripts/check.mjs", "scripts/make-icons.mjs"]) {
  if (!existsSync(join(root, extra))) continue;
  const syntax = spawnSync(process.execPath, ["--check", join(root, extra)], { encoding: "utf8" });
  if (syntax.status !== 0) fail(`Syntax error in ${extra}`);
}

let manifest = null;
try {
  manifest = JSON.parse(read("manifest.webmanifest"));
} catch (error) {
  fail(`manifest.webmanifest is not valid JSON: ${error.message}`);
}
if (manifest) {
  for (const key of ["name", "short_name", "description", "start_url", "display", "icons"]) {
    if (!(key in manifest)) fail(`manifest.webmanifest is missing "${key}"`);
  }
  if (!String(manifest.name).includes(TAGLINE)) fail(`manifest.webmanifest name must include the positioning phrase`);
  for (const icon of manifest.icons || []) {
    if (!existsSync(join(root, icon.src))) fail(`Manifest icon does not exist: ${icon.src}`);
  }
}

const expectedPngs = {
  "assets/icons/icon-192.png": { width: 192, height: 192 },
  "assets/icons/icon-512.png": { width: 512, height: 512 },
  "assets/icons/icon-maskable-512.png": { width: 512, height: 512 },
  "assets/icons/og.png": { width: 1200, height: 630 }
};
for (const [relativePath, size] of Object.entries(expectedPngs)) {
  const file = join(root, relativePath);
  if (!existsSync(file)) continue;
  const actual = pngDimensions(file);
  if (!actual) fail(`Not a valid PNG: ${relativePath}`);
  else if (actual.width !== size.width || actual.height !== size.height) {
    fail(`${relativePath} must be ${size.width}×${size.height}, got ${actual.width}×${actual.height}`);
  }
}

const sw = read("sw.js");
const shellMatch = sw.match(/const SHELL = \[([\s\S]*?)\];/);
if (!shellMatch) fail("sw.js does not declare a SHELL array");
else {
  for (const match of shellMatch[1].matchAll(/"([^"]+)"/g)) {
    const entry = match[1];
    if (entry === "./") continue;
    if (!existsSync(join(root, entry))) fail(`Service worker shell entry does not exist: ${entry}`);
  }
  for (const file of readdirSync(join(root, "assets/js"))) {
    if (!file.endsWith(".js")) continue;
    const entry = `assets/js/${file}`;
    if (!shellMatch[1].includes(`"${entry}"`)) fail(`Service worker shell is missing app module: ${entry}`);
  }
  for (const file of readdirSync(join(root, "assets/fonts"))) {
    if (!file.endsWith(".ttf")) continue;
    const entry = `assets/fonts/${file}`;
    if (!shellMatch[1].includes(`"${entry}"`)) fail(`Service worker shell is missing font: ${entry}`);
  }
  for (const icon of ["icon-192.png", "icon-512.png", "icon-maskable-512.png", "og.png"]) {
    const entry = `assets/icons/${icon}`;
    if (!shellMatch[1].includes(`"${entry}"`)) fail(`Service worker shell is missing image: ${entry}`);
  }
}

try {
  const pkg = JSON.parse(read("package.json"));
  for (const script of ["serve", "check", "test", "build", "icons"]) {
    if (!pkg.scripts || !pkg.scripts[script]) fail(`package.json is missing the "${script}" script`);
  }
} catch (error) {
  fail(`package.json is not valid JSON: ${error.message}`);
}

try {
  const project = JSON.parse(read("project.json"));
  for (const key of ["name", "slug", "type", "status", "tagline"]) {
    if (!(key in project)) fail(`project.json is missing "${key}"`);
  }
  if (project.slug !== "text-to-video") fail('project.json slug must be "text-to-video"');
} catch (error) {
  fail(`project.json is not valid JSON: ${error.message}`);
}

const workflow = read(".github/workflows/pages.yml");
for (const step of ["npm test", "npm run check", "npm run build", "upload-pages-artifact", "deploy-pages"]) {
  if (!workflow.includes(step)) fail(`Pages workflow is missing: ${step}`);
}

notes.unshift(`${jsFiles.length} browser modules`);
notes.push(`${htmlIds.length} html ids`);
notes.push(`${htmlRefs.length} html references`);

if (errors.length) {
  console.error(`Check failed with ${errors.length} issue${errors.length === 1 ? "" : "s"}:`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Checks passed · ${notes.join(" · ")}`);
