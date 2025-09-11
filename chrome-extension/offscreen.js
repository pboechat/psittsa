// Psittsa Offscreen Audio Player (external script to avoid inline CSP issues)
let currentAudio;
let lastObjectUrl;
let decodingContext;
let readySent = false;

function send(msg) { try { chrome.runtime.sendMessage(msg); } catch(e) { /* ignore */ } }

function sendReadyOnce() {
  if (!readySent) { readySent = true; send({ type: 'PSITTSA_OFFSCREEN_READY' }); }
}

async function playRemote(remoteUrl) {
  const start = performance.now();
  try {
    const resp = await fetch(remoteUrl, { cache: 'no-store' });
    if (!resp.ok) throw new Error('Fetch failed ' + resp.status);
    const ct = resp.headers.get('content-type') || 'audio/mpeg';
    const buf = await resp.arrayBuffer();
    if (buf.byteLength === 0) throw new Error('Empty audio file');
    try {
      decodingContext = decodingContext || new (self.AudioContext || self.webkitAudioContext)();
      await decodingContext.decodeAudioData(buf.slice(0));
    } catch (decodeErr) {
      console.warn('[Psittsa Offscreen] decodeAudioData failed (continuing):', decodeErr);
    }
    const blob = new Blob([buf], { type: ct });
    if (lastObjectUrl) { try { URL.revokeObjectURL(lastObjectUrl); } catch(e){} }
    lastObjectUrl = URL.createObjectURL(blob);
    if (currentAudio) { try { currentAudio.pause(); } catch(_){} }
    currentAudio = new Audio(lastObjectUrl);
    currentAudio.onended = () => send({ type: 'PSITTSA_OFFSCREEN_ENDED' });
    await currentAudio.play();
    send({ type: 'PSITTSA_OFFSCREEN_STATUS', ok: true, ms: Math.round(performance.now() - start) });
  } catch (e) {
    send({ type: 'PSITTSA_OFFSCREEN_STATUS', ok: false, error: e.message });
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg) return;
  if (msg.type === 'PSITTSA_PLAY_URL') {
    playRemote(msg.remoteUrl);
  } else if (msg.type === 'PSITTSA_STOP') {
    if (currentAudio) { try { currentAudio.pause(); } catch(_){} }
  }
});

// Signal readiness after event loop tick to ensure script fully parsed
queueMicrotask(sendReadyOnce);
