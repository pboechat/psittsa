
const jobs = new Map();
let piperVoices = [];

function ensureJobRow(tbody, job) {
  let tr = document.getElementById(`job-${job.id}`);
  if (!tr) {
    tr = document.createElement('tr');
    tr.id = `job-${job.id}`;
    tr.dataset.jobId = job.id;
    // Create fixed cells so we can update in-place without replacing <audio>
    const idTd = document.createElement('td');
    idTd.innerHTML = `<code>${job.id}</code>`;
    const engineTd = document.createElement('td');
    engineTd.className = 'engine';
    const statusTd = document.createElement('td');
    statusTd.className = 'status-cell';
    const actionsTd = document.createElement('td');
    actionsTd.className = 'actions';
    tr.appendChild(idTd);
    tr.appendChild(engineTd);
    tr.appendChild(statusTd);
    tr.appendChild(actionsTd);
    tbody.appendChild(tr);
  }
  return tr;
}

function updateRowContent(tr, job) {
  // Engine
  const engineTd = tr.querySelector('td.engine');
  if (engineTd) {
    let engineLabel = job.engine;
    if (job.engine === 'piper') {
      const vname = job.voice_name || job.voice;
      engineLabel = vname ? `Piper (${vname})` : 'Piper';
    }
    if (engineTd.textContent !== engineLabel) {
      engineTd.textContent = engineLabel;
    }
  }

  // Status
  const statusTd = tr.querySelector('td.status-cell');
  if (statusTd) {
    // Rebuild status cell contents (safe; doesn't affect audio element)
    statusTd.innerHTML = '';
    const span = document.createElement('span');
    span.className = `status ${job.status}`;
    span.textContent = job.status;
    statusTd.appendChild(span);
    if (job.error) {
      statusTd.appendChild(document.createTextNode(' - ' + job.error));
    }
  }

  // Actions
  const actionsTd = tr.querySelector('td.actions');
  if (!actionsTd) return;

  if (job.status === 'queued' || job.status === 'processing') {
    // Ensure we show a single Cancel button
    const existingBtn = actionsTd.querySelector('button');
    const existingAudio = actionsTd.querySelector('audio');
    const existingLink = actionsTd.querySelector('a.download-link');
    if (!existingBtn || existingAudio || existingLink) {
      actionsTd.innerHTML = '';
      const btn = document.createElement('button');
      btn.textContent = 'Cancel';
      btn.onclick = () => cancelJob(job.id);
      actionsTd.appendChild(btn);
    }
  } else if (job.status === 'completed') {
    // Preserve existing audio element if present to avoid interrupting playback
  let link = actionsTd.querySelector('a.download-link');
    let audio = actionsTd.querySelector('audio');
  // Remove any lingering cancel button(s)
  actionsTd.querySelectorAll('button').forEach(b => b.remove());

    // Create or update download link
    if (!link) {
      link = document.createElement('a');
      link.className = 'download-link btn-icon';
      link.setAttribute('aria-label', 'Download');
      link.title = 'Download';
      // inline SVG download icon
      link.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20h14a1 1 0 0 0 0-2H5a1 1 0 1 0 0 2zm7-18a1 1 0 0 0-1 1v9.586l-3.293-3.293a1 1 0 0 0-1.414 1.414l5 5a1 1 0 0 0 1.414 0l5-5a1 1 0 1 0-1.414-1.414L13 12.586V3a1 1 0 0 0-1-1z"></path></svg>';
      actionsTd.prepend(link);
    } else if (!link.classList.contains('btn-icon')) {
      link.classList.add('btn-icon');
      link.setAttribute('aria-label', 'Download');
      link.title = 'Download';
      link.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20h14a1 1 0 0 0 0-2H5a1 1 0 1 0 0 2zm7-18a1 1 0 0 0-1 1v9.586l-3.293-3.293a1 1 0 0 0-1.414 1.414l5 5a1 1 0 0 0 1.414 0l5-5a1 1 0 1 0-1.414-1.414L13 12.586V3a1 1 0 0 0-1-1z"></path></svg>';
    }
    if (link.href !== new URL(job.result, window.location.origin).href) {
      link.href = job.result;
    }
  link.download = `${job.id}.mp3`;

    // Create audio only once; if exists, don't replace it
    if (!audio) {
      audio = document.createElement('audio');
      audio.controls = true;
      audio.src = job.result;
      actionsTd.appendChild(audio);
    } else {
      const desiredSrc = new URL(job.result, window.location.origin).href;
      if (audio.src !== desiredSrc) {
        const wasPlaying = !audio.paused && !audio.ended;
        // Try to keep position if we must change src (rare)
        const cur = audio.currentTime;
        audio.src = job.result;
        audio.currentTime = cur;
        if (wasPlaying) {
          audio.play().catch(() => {});
        }
      }
    }
  } else {
    // Other terminal states: clear actions
    actionsTd.innerHTML = '';
  }
}

async function refreshJobs() {
  try {
    const resp = await fetch('/api/tts');
    const data = await resp.json();
    const tbody = document.getElementById('jobs-body');

    const seen = new Set();
    data.jobs.forEach(job => {
      jobs.set(job.id, job);
      const tr = ensureJobRow(tbody, job);
      updateRowContent(tr, job);
      seen.add(String(job.id));
    });

    // Remove rows that no longer exist in the data
    [...tbody.querySelectorAll('tr')].forEach(tr => {
      const id = tr.dataset.jobId;
      if (id && !seen.has(id)) {
        // If audio is playing, don't remove immediately; allow finish
        const audio = tr.querySelector('audio');
        if (audio && !audio.paused && !audio.ended) return;
        tr.remove();
      }
    });
  } catch (e) {
    console.error(e);
  }
}

async function cancelJob(id) {
  try {
    await fetch(`/api/tts/${id}`, { method: 'DELETE' });
    await refreshJobs();
  } catch (e) {
    console.error(e);
  }
}

document.getElementById('tts-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = document.getElementById('text').value.trim();
  const url = document.getElementById('url')?.value.trim();
  const engine = document.getElementById('engine').value;
  const voice = document.getElementById('voice')?.value || undefined;
  if (!text && !url) return;
  const resp = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, url, engine, voice: engine === 'piper' ? voice : undefined })
  });
  await resp.json();
  await refreshJobs();
  document.getElementById('text').value = '';
  if (document.getElementById('url')) document.getElementById('url').value = '';
});

setInterval(refreshJobs, 2000);
window.addEventListener('load', refreshJobs);

async function loadVoicesIfNeeded() {
  const engine = document.getElementById('engine').value;
  const wrapper = document.getElementById('voice-wrapper');
  const select = document.getElementById('voice');
  if (engine !== 'piper') {
    wrapper.style.display = 'none';
    // keep last selection but hide
    return;
  }
  wrapper.style.display = 'block';
  if (piperVoices.length === 0) {
    try {
      const resp = await fetch('/api/voices/piper');
      const data = await resp.json();
      piperVoices = data.voices || [];
    } catch (e) {
      console.error('Failed to load voices', e);
      piperVoices = [];
    }
  }
  // Populate options
  select.innerHTML = '';
  piperVoices.forEach(v => {
    const opt = document.createElement('option');
    opt.value = v.id; // relative path id
    opt.textContent = v.name;
    select.appendChild(opt);
  });
}

document.getElementById('engine').addEventListener('change', loadVoicesIfNeeded);
window.addEventListener('load', loadVoicesIfNeeded);
