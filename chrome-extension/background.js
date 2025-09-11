// Psittsa Chrome Extension Background (Service Worker)
// Handles context menu creation, job submission, polling, and audio playback.

const DEBUG = true;
const log = (...args) => DEBUG && console.log("[Psittsa]", ...args);

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "psittsa-tts",
    title: "Speak with Psittsa",
    contexts: ["selection"],
  });
});

// Playback now handled exclusively via an offscreen document to bypass CSP restrictions.
let lastObjectUrl = null;
let offscreenReady = false;
let offscreenPendingResolvers = [];

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "psittsa-tts") return;
  const text = (info.selectionText || "").trim();
  if (!text) {
    notify("No text selected.");
    return;
  }
  try {
    const config = await loadConfig();
    if (!config.serverBase) {
      notify("Configure the Psittsa server in the extension options.");
      chrome.runtime.openOptionsPage();
      return;
    }
    const job = await createTTSJob(config, text);
    log("Created job", job);
    const finalJob = await pollJob(config, job.id);
    if (finalJob.status !== "completed" || !finalJob.result) {
      notify("Job failed: " + (finalJob.error || "Unknown error"));
      return;
    }
    const audioUrl = buildAudioAbsoluteUrl(config, finalJob.result);
    if (config.autoplay !== false) {
      await sendPlayMessageToTab(tab, audioUrl);
    } else {
      notify("Audio ready (autoplay disabled).");
    }
  } catch (e) {
    log("Error:", e);
    notify("Psittsa error: " + (e?.message || e));
  }
});

function notify(message) {
  console.log("[Psittsa Notification]", message);
}

function loadConfig() {
  return new Promise((res) => {
    chrome.storage.sync.get(
      {
        serverBase: "",
        engine: "piper",
        voice: "",
        autoplay: true,
      },
      res
    );
  });
}

async function createTTSJob(cfg, text) {
  const url = new URL("/api/tts", cfg.serverBase).toString();
  const body = {
    text,
    engine: cfg.engine || "piper",
  };
  if (cfg.voice) body.voice = cfg.voice;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    throw new Error("Create job failed: " + resp.status);
  }
  return await resp.json();
}

async function pollJob(cfg, jobId) {
  const maxTimeMs = 60_000; // 1 minute cap
  const start = Date.now();
  let attempt = 0;
  while (true) {
    attempt++;
    const job = await getJob(cfg, jobId);
    if (["completed", "error", "cancelled"].includes(job.status)) {
      return job;
    }
    if (Date.now() - start > maxTimeMs) {
      throw new Error("Timed out waiting for TTS");
    }
    const delay = Math.min(3000, 500 + attempt * 250); // backoff
    await sleep(delay);
  }
}

async function getJob(cfg, jobId) {
  const url = new URL(`/api/tts/${jobId}`, cfg.serverBase).toString();
  const resp = await fetch(url);
  if (!resp.ok) throw new Error("Get job failed " + resp.status);
  return await resp.json();
}

function buildAudioAbsoluteUrl(cfg, relativePath) {
  return new URL(relativePath, cfg.serverBase).toString();
}

async function sendPlayMessageToTab(tab, remoteUrl) {
  lastObjectUrl = remoteUrl;
  try { await waitForAudio(remoteUrl, 6); } catch(e){ log('Audio readiness wait failed:', e); }
  await ensureOffscreen();
  const ok = await playViaOffscreen(remoteUrl);
  if (!ok) notify('Playback may have failed (see background logs).');
}

async function waitForAudio(url, attempts) {
  let delay = 120;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      const ok = r.ok && (r.headers.get('content-type') || '').startsWith('audio');
      if (ok) return;
    } catch (_) {}
    await sleep(delay);
    delay = Math.min(750, Math.round(delay * 1.7));
  }
  throw new Error('Audio not ready after attempts');
}

async function ensureOffscreen() {
  if (offscreenReady) return true;
  const exists = await chrome.offscreen.hasDocument?.();
  if (!exists) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.AUDIO_PLAYBACK],
      justification: 'Play TTS audio with CSP isolation'
    });
  }
  return new Promise((resolve) => {
    offscreenPendingResolvers.push(resolve);
    // Safety timeout
    setTimeout(() => {
      if (!offscreenReady) {
        offscreenReady = true; // fallback assume ready
        resolve(true);
      }
    }, 2000);
  });
}

function playViaOffscreen(remoteUrl) {
  return new Promise((resolve) => {
    const listener = (msg, sender, sendResponse) => {
      if (msg && msg.type === 'PSITTSA_OFFSCREEN_STATUS') {
        chrome.runtime.onMessage.removeListener(listener);
        log('Offscreen status', msg);
        resolve(!!msg.ok);
      } else if (msg && msg.type === 'PSITTSA_OFFSCREEN_READY') {
        offscreenReady = true;
        offscreenPendingResolvers.forEach(r => r(true));
        offscreenPendingResolvers = [];
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    chrome.runtime.sendMessage({ type: 'PSITTSA_PLAY_URL', remoteUrl });
    // Timeout safety
    setTimeout(() => {
      chrome.runtime.onMessage.removeListener(listener);
      resolve(false);
    }, 15000);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
