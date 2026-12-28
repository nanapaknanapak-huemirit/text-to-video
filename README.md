# Kinetext

**Kinetext — a film-making-friendly platform that turns text into video.**

Live studio: [nanapaknanapak-huemirit.github.io/text-to-video](https://nanapaknanapak-huemirit.github.io/text-to-video/)

Kinetext is a local-first, browser-native kinetic typography studio. Write or paste a script, build a storyboard, direct type and motion, add a generated score and optional narration, or turn lyrics into a blended song with its own music video — then preview it in motion and export a real video file, with no accounts, no backend and no uploads.

## What it does

- **Script to storyboard** — blank lines become scenes; overlong paragraphs are split automatically; `*asterisks*` mark words for emphasis. Up to 40 scenes and 4,000 script characters, with 600 characters per scene.
- **Three formats** — 9:16 Reel (1080 × 1920), 16:9 Cinema (1920 × 1080) and 1:1 Square (1080 × 1080).
- **Five art directions** — Aurora, Paper, Neon, Sunset and Noir, each with its own type, palette and default motion.
- **Per-scene direction** — override motion (Rise, Mask reveal, Slide in, Pop, Type on), pin a fixed duration from 1 to 20 seconds, or let narration extend a scene.
- **Generated music beds** — Warm tape, Soft pulse and Cinematic drift are composed live with the Web Audio API from the project seed; no loops or audio assets.
- **Song mode** — paste lyrics with optional `[Verse]`, `[Chorus]`, `[Bridge]` and other section headers, blend up to four of six genres (Pop, Hip-hop, Electronic, Rock, Folk, Cinematic), and compose a one-scene-per-line music video with blended synthesized instruments and vowel vocals. Up to 4,000 lyric characters and 40 lines (one scene per line), inside the 2:00 limit.
- **Narration** — record with the microphone or upload an audio file, up to 30 seconds per scene. Clips are decoded, attached to the scene and mixed with the music.
- **Live preview** — transport controls, timeline scrubbing, scene markers, loop, and per-scene preview jumps.
- **Real video export** — records the canvas and mixed audio in real time at 30 fps, preferring WebM (VP9/Opus) with MP4/other MediaRecorder fallbacks. Maximum film length is 2:00.
- **Autosave and offline shell** — project settings save to local storage, narration blobs live in IndexedDB, and a service worker caches the shell for offline use.

## Limits and browser notes

- Films are capped at **40 scenes** and **2:00 total**. Export is disabled above the limit.
- Narration clips are capped at **30 seconds** each. Upload size limit is 24 MB.
- Export runs in real time. Keep the tab visible and in front; switching tabs, minimizing or leaving the page cancels the export instead of returning a broken file.
- Export needs `HTMLCanvasElement.captureStream`, `MediaRecorder` with a supported video MIME type, and Web Audio. Recent Chrome, Edge and Firefox are recommended. Safari support depends on the version's MediaRecorder capabilities. The UI detects unsupported browsers and explains what is missing.
- The page is served over HTTPS on GitHub Pages, so microphone recording works without extra flags.
- Project text and narration never leave the device. Clearing site data removes saved projects and narration, so export anything you want to keep.

## Run locally

Requirements: Node 22+ (no npm install needed — there are no runtime or dev dependencies).

```bash
npm run serve      # http://127.0.0.1:8080/
npm test           # pure module tests with node:test
npm run check      # static, reference, PWA and service-worker checks
npm run build      # assemble _site for deployment
npm run icons      # regenerate PNG icons and the Open Graph card
```

Set `PORT` or `HOST` to change the dev server binding.

## Project layout

```text
index.html                  Landing page and studio markup
manifest.webmanifest        Installable PWA metadata
sw.js                       Offline shell cache (network-first, cache fallback)
assets/css/theme.css        Base tokens, landing page, marketing sections
assets/css/studio.css       Studio shell, preview, tabs, scene cards, export
assets/fonts/               Bundled Space Grotesk and Instrument Serif + OFL texts
assets/icons/               Generated PNG icons and OG card
assets/js/constants.js      Limits, ratios, animations, music moods, keys
assets/js/rng.js            Seeded RNG, hashing and numeric helpers
assets/js/themes.js         Five visual themes
assets/js/samples.js        Four sample scripts
assets/js/script.js         Text normalization, emphasis, RTL, scene splitting
assets/js/state.js          Project defaults, normalization and serialization
assets/js/timeline.js       Scene durations and cumulative timeline
assets/js/layout.js         Font stacks and auto-fit text layout
assets/js/music.js          Deterministic music event planning
assets/js/song.js           Song genres, lyric parsing, composition and blended song planning
assets/js/mime.js           Video/audio MIME probing and helpers
assets/js/render.js         Canvas renderer: backdrops, type, motion, grain
assets/js/audio.js          Web Audio engine, buses, song/film music, vocals, narration, export stream
assets/js/narration.js      Upload validation and microphone recorder
assets/js/exporter.js       Real-time canvas + audio MediaRecorder export
assets/js/storage.js        localStorage project store + IndexedDB narration store
assets/js/app.js            Studio controller and event wiring
scripts/                    Dev server, build, checks, procedural icon generation
tests/                      node:test unit tests for pure modules
.github/workflows/pages.yml Test, check, build and deploy to GitHub Pages
```

## Data and privacy

- Project JSON is stored under `localStorage["kinetext:v1"]`.
- Narration blobs are stored in IndexedDB database `kinetext-audio`, object store `narration`, keyed by scene id.
- Audio is decoded locally with the Web Audio API; no audio is sent anywhere.
- The microphone is opened only after the user clicks Record, and the stream is released on stop, cancel, error or scene removal.
- Runtime JavaScript makes no network requests. The service worker only caches same-origin shell files.

## License

MIT for the application code. Bundled fonts are licensed under the SIL Open Font License 1.1; see [THIRD_PARTY.md](THIRD_PARTY.md) and `assets/fonts/licenses/`.
