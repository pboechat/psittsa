const els = {
  serverBase: document.getElementById("serverBase"),
  engine: document.getElementById("engine"),
  voice: document.getElementById("voice"),
  autoplaySelect: document.getElementById("autoplaySelect"),
  saveBtn: document.getElementById("saveBtn"),
  testBtn: document.getElementById("testBtn"),
  status: document.getElementById("status"),
  refreshVoices: document.getElementById("refreshVoices"),
};

function load() {
  chrome.storage.sync.get(
    {
      serverBase: "",
      engine: "piper",
      voice: "",
      autoplay: true,
    },
    (cfg) => {
      els.serverBase.value = cfg.serverBase;
      els.engine.value = cfg.engine;
      els.autoplaySelect.value = String(cfg.autoplay);
      updateVoiceState();
      if (cfg.serverBase && cfg.engine === 'piper') {
        fetchVoices(cfg.serverBase, cfg.voice);
      }
    }
  );
}

function save() {
  const cfg = {
    serverBase: els.serverBase.value.trim().replace(/\/+$/, ""),
    engine: els.engine.value,
    voice: els.engine.value === 'piper' ? els.voice.value : '',
    autoplay: els.autoplaySelect.value === 'true',
  };
  chrome.storage.sync.set(cfg, () => {
    flashStatus('Saved!', 'ok');
  });
}

function flashStatus(msg, type='ok') {
  els.status.textContent = msg;
  els.status.style.color = type === 'error' ? '#ff6b6b' : '#4ade80';
  clearTimeout(flashStatus._t);
  flashStatus._t = setTimeout(() => (els.status.textContent = ''), 2200);
}

async function fetchVoices(serverBase, selectedVoice) {
  clearVoices();
  if (!serverBase) return;
  try {
    const url = new URL("/api/voices/piper", serverBase).toString();
    const resp = await fetch(url);
    if (!resp.ok) throw new Error("Voice fetch failed: " + resp.status);
    const data = await resp.json();
    (data.voices || []).forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = v.name;
      if (selectedVoice && selectedVoice === v.id) {
        opt.selected = true;
      }
      els.voice.appendChild(opt);
    });
    flashStatus('Voices loaded');
  } catch (e) {
    console.warn("[Psittsa] Unable to fetch voices", e);
    flashStatus('Voice fetch failed', 'error');
  }
}

function clearVoices() {
  els.voice.innerHTML = "";
  const def = document.createElement("option");
  def.value = "";
  def.textContent = "(Default / First available)";
  els.voice.appendChild(def);
}

function testConnection() {
  const base = els.serverBase.value.trim().replace(/\/+$/, "");
  if (!base) {
    flashStatus('Enter server URL first', 'error');
    return;
  }
  const probe = els.engine.value === 'piper' ? '/api/voices/piper' : '/';
  fetch(new URL(probe, base).toString(), { method: 'GET' })
    .then(r => {
      if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
      flashStatus('Connection OK');
    })
    .catch(err => {
      flashStatus('Connection failed', 'error');
      console.warn('[Psittsa] test connection failed', err);
    });
}

function updateVoiceState() {
  const isPiper = els.engine.value === 'piper';
  els.voice.disabled = !isPiper;
  els.refreshVoices.disabled = !isPiper;
  if (!isPiper) {
    clearVoices();
  } else if (isPiper && !els.voice.options.length) {
    const base = els.serverBase.value.trim().replace(/\/+$/, "");
    if (base) fetchVoices(base, '');
  }
}

els.saveBtn.addEventListener("click", save);
els.testBtn.addEventListener("click", testConnection);
els.refreshVoices.addEventListener("click", () => {
  fetchVoices(els.serverBase.value.trim().replace(/\/+$/, ""), els.voice.value);
});
els.engine.addEventListener('change', updateVoiceState);

load();
