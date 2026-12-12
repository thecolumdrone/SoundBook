# SoundBook — Pronunciation & Reading Practice

A lightweight, 100% static website for students to practice pronunciation and reading. No backend, no database — ready for GitHub Pages (`github.io`).

## Features
- **Two TTS Engines**:
  - **Kokoro AI (`kokoro-js`)**: Natural neural voice running locally in the browser via WebAssembly (~86 MB first-time download, cached by the browser afterward).
  - **Browser Voice (`speechSynthesis`)**: Instant 0 MB fallback using the device's built-in voices.
- **Pitch-Preserved Speed Controls (`0.5×`, `0.75×`, `1.0×`, `1.25×`)**: Uses the browser's native `preservesPitch` time-stretching (`atempo`-style) so slowed-down speech stays clear and natural instead of sounding deep.
- **Recent Phrases**: Saved locally in `localStorage` for quick one-click replay.
- **WAV Download**: Download generated Kokoro audio for offline study.

## Run Locally
Because ES modules (`type="module"`) require HTTP/HTTPS, serve the folder with any static server:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000 in your browser.

## Deploy to GitHub Pages
1. Push this repository to GitHub.
2. Go to **Settings → Pages**.
3. Set **Source** to **Deploy from a branch**, select `main` and `/ (root)`, and save.
