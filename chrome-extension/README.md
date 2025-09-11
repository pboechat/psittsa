# Psittsa Chrome Extension

A simple Manifest V3 Chrome extension that sends selected text on any webpage to a running `psittsa` TTS server and plays back the synthesized audio.

## Features
- Right–click context menu: "Speak with Psittsa"
- Uses `/api/tts` to submit jobs and polls for completion
- Downloads resulting `/audio/<job>.mp3` and plays it
- Options page to configure server URL, engine (piper / pyttsx3), voice, and autoplay

## Folder Contents
| File | Purpose |
|------|---------|
| `manifest.json` | Extension manifest (permissions, background, options) |
| `background.js` | Service worker: context menu, API calls, polling, audio playback |
| `options.html` | Options UI markup |
| `options.js` | Logic for saving settings & fetching voices |

## Requirements
A reachable psittsa server (e.g. `http://localhost:8000`) with CORS enabled (the FastAPI app already does this by default).

## Installing (Development Mode)
1. Build / run your psittsa server so that `POST /api/tts` and `GET /audio/...` are available.
2. In Chrome go to: `chrome://extensions/`
3. Enable **Developer mode** (toggle in top-right).
4. Click **Load unpacked** and select this `chrome-extension/` folder.
5. Open the extension's **Options** page:
   - Set the Server Base URL (e.g. `http://localhost:8000`)
   - Click *Refresh Voices* and optionally choose a Piper voice
   - Save
6. On any webpage, select text, right–click, choose *Speak with Psittsa*.

## Notes
- Poll timeout is 60 seconds; adjust in `background.js` if longer synth times are expected.
- To support additional deployment domains, add them to `host_permissions` in `manifest.json` (e.g. `"https://tts.example.com/*"`). After changes, reload the extension in the Chrome Extensions page.
- For authenticated servers, extend `background.js` to include headers (e.g. Authorization) loaded from storage.

### Playback Troubleshooting
Manifest V3 service workers cannot reliably keep an `HTMLAudioElement` alive, and direct playback from the worker often appears to "do nothing". This extension now injects a content script (`contentScript.js`) that creates a hidden `<audio>` element in each page and receives a `PSITTSA_PLAY` message from the background worker. If audio still doesn't play:

1. Check Chrome site-level autoplay settings (lock icon in the address bar > Site settings > Sound should be "Allow").
2. Open DevTools Console for the page and look for `[Psittsa]` logs or any `NotAllowedError` (autoplay policy). Selecting longer text or interacting (click) before invoking may help if autoplay is restricted.
3. Confirm the MP3 actually loads: In the Network panel, you should see a request to `/audio/<job>.mp3` (status 200, mime `audio/mpeg`).
4. If the blob URL is revoked too early, ensure you are using the updated files (background sends message; content script plays). Reload the extension after updating.
5. Some pages with very strict Content Security Policies could block injected elements; test on a neutral page like `https://example.com`.

### Why Not Play in the Service Worker?
Service workers in MV3 have no document and can be suspended; creating `new Audio()` there is unreliable and may never output sound. Using a content script ensures playback occurs in a document with a user gesture (right‑click context menu counts as an activation in most cases).

## Future Enhancements (Ideas)
- Playback controls / notification UI
- Job cancellation using `DELETE /api/tts/{id}`
- Popup displaying recent jobs
- Firefox compatibility (should be minimal changes; rename service worker to background script in manifest V2 or use polyfills)
