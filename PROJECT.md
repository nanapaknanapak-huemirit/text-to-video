# Kinetext production notes

## Product definition

- **Name:** Kinetext
- **Positioning:** Kinetext — a film-making-friendly platform that turns text into video
- **Audience:** writers, solo creators, educators, small teams and anyone who wants a finished type-led film without a production stack or cloud account.
- **Promise:** script in, art-directed motion film out, entirely in the browser.
- **Non-goals:** AI generation services, stock footage editing, multi-track timeline editing, real-time collaboration, server-rendered video, or accounts.

## Experience

1. **Landing page** introduces the positioning, the three-step workflow (write, direct, export), the craft features, practical export notes and privacy posture.
2. **Studio**
   - Script tab: film title, script editor, character count, unbuilt-edit indicator, storyboard builder, clear draft and four sample films.
   - Song tab: lyrics editor with character count, six genre cards with up to four blended at once, live blend/tempo/section/length summary, compose button, and return-to-film control when song mode is active.
   - Scenes tab: timing summary and 2:00 warning, add scene, scene cards with inline text, motion select, auto/fixed timing and duration, narration record/upload/listen/remove. In song mode, cards show their lyric section pill.
   - Look tab: theme cards, aspect-ratio cards, live resolution badge and deterministic seed shuffle.
   - Sound tab: generated music moods, music/voice volume sliders, narration summary and shortcut to Scenes; reports the active song blend and pauses the film music bed while song mode is on.
   - Preview column: orientation-aware canvas, empty state, inline play button, transport, scrubber with scene markers, and export card with progress, cancel, status and download-again controls.

## Architecture

### Pure modules

These have no DOM or Web Audio dependency and are covered by `node --test`:

- `constants.js` — immutable limits, ratios, animations and music moods.
- `rng.js` — hash/seed helpers and clamp/rounding.
- `themes.js`, `samples.js` — curated creative presets.
- `script.js` — normalization, `*emphasis*` parsing, RTL detection, timing estimate and storyboard splitting/rebalancing.
- `state.js` — safe project defaults and round-trip serialization.
- `timeline.js` — scene duration rules and cumulative time windows.
- `layout.js` — font stacks and measured line fitting for each ratio.
- `music.js` — deterministic event plan (pads, bass, plucks, kick, hats, bells) for a mood, duration and seed.
- `song.js` — song genre definitions, lyric normalization and section parsing, song composition into scenes, blend summaries and deterministic blended song/vocal event planning.
- `mime.js` — video/audio MIME candidate probing, extension mapping and byte formatting.

### Browser modules

- `render.js` — loads bundled fonts, builds per-scene layouts, draws themed backdrops, animated grain, typography, emphasis styles, entrance motion and cross-scene transitions onto a 2D canvas. In song mode it adds a beat pulse, section/BPM/title HUD and level visualizer. Scene-level layouts are cached and invalidated on theme/ratio/size change.
- `music.js` / `song.js` → `audio.js` — Web Audio graph with separate music and voice buses, compressor, master and MediaStreamDestination for export. Film music events are scheduled from `planMusic`; song mode schedules blended drums (kick, snare, clap, hats), bass, plucks, pads, stabs and vowel-synth lead vocals from `planSong`. Narration buffers are decoded once and cached.
- `narration.js` — file validation against 24 MB and allowed audio MIME/extension; `NarrationRecorder` handles getUserMedia, MediaRecorder start/stop, 30-second auto-stop, timer callbacks, cancellation and stream cleanup.
- `exporter.js` — creates an offscreen full-resolution canvas per export, builds a `captureStream(30)`, attaches mixed audio tracks, records with `MediaRecorder`, draws every animation frame against the audio clock, reports progress, and cancels when hidden/left/aborted.
- `storage.js` — localStorage project persistence and IndexedDB narration blob store with list/prune/delete helpers.
- `app.js` — caches DOM by id, manages app state, renders dynamic scene cards and option grids, handles autosave, preview playback, scrubbing, narration lifecycle, export flow, sample/reset flows and toasts.

## Data model

```json
{
  "version": 1,
  "title": "A sentence is enough",
  "script": "Every film starts with a sentence...",
  "ratio": "9:16",
  "theme": "aurora",
  "seed": 7,
  "scenes": [
    {
      "id": "scene-...",
      "text": "Every film starts with a sentence.",
      "durationMode": "auto",
      "duration": 2.6,
      "animation": "auto",
      "section": null,
      "narration": null
    }
  ],
  "music": { "mood": "warm", "volume": 0.42 },
  "song": { "enabled": false, "lyrics": "", "genres": ["pop"] },
  "voiceVolume": 1
}
```

Narration metadata in a scene is `{ "name": string, "duration": number }`; the audio blob is stored separately in IndexedDB under the scene id. Missing blobs are reconciled at startup and reported to the user. In song mode, `section` holds the lyric section label (for example `Verse` or `Chorus`) and is used for section pills and song arrangement energy.

## Visual system

- Landing: warm editorial paper, ink typography, vermilion accent, acid-lime highlights, dark navy poster art, soft grid and glow.
- Studio: deep navy shell, amber primary accent, teal narration cues, coral recording state, clear status colors for saved/saving/warning.
- Type: Space Grotesk for UI and kinetic sans scenes; Instrument Serif for editorial contrast and italic accents.
- Accessibility: semantic landmarks, tablist/tab/tabpanel wiring, keyboard tab arrows, visible focus rings, aria labels/live regions, 44px-class controls, reduced-motion handling, skip link and hidden-state enforcement.
- Responsive: landing collapses cleanly to one column; studio preview stacks above editor under 1080px; compact toolbar and controls at phone widths; portrait/landscape/square canvases have orientation caps.

## Export contract

- Real-time recording at 30 fps to preserve audio/picture sync.
- Resolution: 1080 × 1920, 1920 × 1080, or 1080 × 1080.
- Film length limit: 120 seconds; exact 2:00 allowed.
- Preferred container: WebM (VP9 + Opus, then VP8 + Opus, then generic WebM); MP4 fallbacks follow via `pickVideoMime`.
- Export UI disables editing while recording, surfaces progress and status, allows cancel, auto-cancels on hidden tab/pagehide, and revokes previous object URLs.
- Export note is explicit that switching tabs or minimizing cancels the export.

## Verification

- `npm test` — 57 unit tests across script, timeline, layout, music, song, MIME and state.
- `npm run check` — required files, duplicate/missing IDs, local references, CSS `[hidden]` enforcement, CSS URLs, module imports, network API ban, JS syntax, manifest/PWA icons and PNG dimensions, service-worker shell completeness, package scripts, project metadata and Pages workflow steps.
- `npm run build` — deterministic static `_site` output.
- Manual browser QA checklist:
  - initial sample load, theme/ratio/music switching, seed shuffle
  - script edit → build storyboard, long text splitting, scene edits/reorder/delete
  - song lyrics + genre blend → compose, section pills/motion/theme, song playback, export, reload persistence, leave song mode, storyboard rebuild
  - preview play/pause, scrubbing, markers, loop, previous/next, canvas play overlay
  - narration upload validation, mic permission/record/stop, listen/stop, remove/replace, reload persistence
  - export success/download, cancel, tab-hidden cancellation, >2:00 block
  - sample load/reset confirmation, clear draft, empty state
  - mobile widths 360–430 px, keyboard tab navigation and reduced motion

## Known boundaries

- No cloud sync or cross-device transfer.
- No MP4 conversion when the browser lacks MP4 recording; WebM is the primary output.
- Real-time export means a 90-second film takes about 90 seconds plus finalize time.
- Audio decoding support depends on the browser's Web Audio codecs.
- Narration is per scene, not a continuous voice track, and is capped at 30 seconds per clip.
- Song mode generates a vowel-synth lead line rather than realistic sung words; lyric lines become scenes and are not phonetically transcribed. Song lyrics are capped at 4,000 characters and 40 lines, with one scene per line.
