<img src="https://github.com/pboechat/psittsa/blob/main/psittsa/static/full-logo.png" alt="psiTTSa" height="256px"></img>
===

An offline Text-To-Speech service you can host at home. Web UI + REST API. Concurrency with cancel. MP3 outputs.

## What's inside
- FastAPI server with a simple Web UI
- Engines: `Piper` (primary) and `pyttsx3` (secondary)
- Configurable concurrency (limit parallel synth jobs)
- Queue + cancel (cancel queued or running `Piper` jobs)
- MP3 output (via `ffmpeg`)

## Requirements
- Python 3.9+
- `ffmpeg` in `PATH`
- For `pyttsx3` on Linux: install espeak (`sudo apt install espeak`)
- Optional GPU: install NVIDIA drivers and `onnxruntime-gpu`, then start the app with the `--gpu` flag.

## Setup
Install the package (adds the `psittsa-webapp` console script):
```bash
python -m venv .venv
source .venv/bin/activate
pip install .
# GPU support (optional): pip install .[gpu]
```

## Run it
Pick one of the following from the project root:

```bash
psittsa-webapp               # CPU
psittsa-webapp --gpu         # GPU (requires onnxruntime-gpu + drivers)

# or run the module directly
python -m psittsa.webapp

# or via uvicorn directly
uvicorn psittsa.webapp:app --host 0.0.0.0 --port 8000
```

Server uses host/port from `config.json` (default `0.0.0.0:8000`).

Open the Web UI: http://localhost:8000/

Generated MP3s are written to the `data/` folder and served at `/audio/{id}.mp3`.

## Docker Usage

You can run psittsa in containers. Two build variants:

1. CPU-only (default `Dockerfile`)
2. GPU-enabled (`Dockerfile.gpu`, CUDA + onnxruntime-gpu)

For smaller production images (no build toolchain, no editable installs) use the multi-stage variants:

3. Production CPU (`Dockerfile.prod`)
4. Production GPU (`Dockerfile.gpu.prod`)

### Build (CPU)
```bash
docker build -t psittsa:cpu .
```

### Build (CPU - production image)
```bash
docker build -f Dockerfile.prod -t psittsa:cpu-prod .
```

### Run (CPU)
```bash
docker run --rm -p 8000:8000 \
  -v psittsa_data:/app/psittsa/data \
  -v $(pwd)/voices:/app/psittsa/voices:ro \
  psittsa:cpu
```
Open: http://localhost:8000/

If you bundled voices inside the package and don't need an external voices mount:
```bash
docker run --rm -p 8000:8000 psittsa:cpu
```

### Build (GPU)
Requires NVIDIA drivers + nvidia-container-toolkit.
```bash
docker build -f Dockerfile.gpu -t psittsa:gpu .
```

### Build (GPU - production image)
```bash
docker build -f Dockerfile.gpu.prod -t psittsa:gpu-prod .
```

### Run (GPU)
Use the `--gpu` flag when launching the container (the flag is part of the entrypoint script):
```bash
docker run --rm -p 8000:8000 \
  --gpus all \
  -v psittsa_data:/app/psittsa/data \
  -v $(pwd)/voices:/app/psittsa/voices:ro \
  -v $(pwd)/config.json:/app/psittsa/config.json:ro \
  psittsa:gpu
```

### Dev Containers
A `.devcontainer` configuration (ignored by git by default) allows VS Code "Reopen in Container" for an editable environment.

### Multi-Arch Example (CPU image)
```bash
docker buildx build --platform linux/amd64,linux/arm64 -t youruser/psittsa:cpu --push .
```

### Production Tips
- Add `--restart unless-stopped` for long-running service.
- Use a reverse proxy (Traefik / Nginx) to terminate TLS.
- Persist data with the named volume (`psittsa_data`).
- Mount `voices/` read-only so updating models doesn’t require rebuild.
 - Prefer `*-prod` images in deployment (smaller, fewer packages).
 - Add a health check (e.g., `HEALTHCHECK CMD curl -f http://localhost:8000/api/tts || exit 1`) if you introduce a lightweight status endpoint.


## Configuration
Edit `config.json` in the repo root:

```json
{
  "host": "0.0.0.0",
  "port": 8000,
  "concurrency": 2,
  // Deprecated: use_gpu moved to CLI flag --gpu (this key is ignored)
  "use_gpu": false,
  "piper_binary": "bin/piper/linux_x86_64/piper",
  "ffmpeg_path": "ffmpeg"
}
```

Notes:
- `piper_binary` is resolved relative to the installed package (bundled files) first, then the repo root.
- Voices are discovered dynamically by scanning `voices/` for `.onnx` files (recursively). If an adjacent `.onnx.json` exists, its metadata may be used to improve the display name.
- Launch with `--gpu` (and install `onnxruntime-gpu`) to enable Piper `--cuda`.

## REST API
-- POST `/api/tts`
  - Body: `{ "text": "Hello", "engine": "piper", "voice": "<voice-id>" }`
    - `voice` is optional and only applies to `piper`. If omitted, the first available voice is used.
  - Response: job record `{ id, engine, voice, voice_name, status, result, error }`

- GET `/api/tts` → list jobs
- GET `/api/tts/{id}` → job status
- DELETE `/api/tts/{id}` → cancel job (Piper is terminated; pyttsx3 cancel is best‑effort)
- GET `/audio/{id}.mp3` → MP3 file when completed
 - GET `/api/voices/piper` → list available Piper voices: `{ voices: [{ id, name }] }`

## Troubleshooting
- Piper not found: make sure the binary exists and is executable; update `config.json` if you moved it.
- No voices found: place Piper voice `.onnx` files under `voices/` (you can organize in subfolders). Optionally include the matching `.onnx.json` next to each model.
- `ffmpeg` error: install `ffmpeg` and ensure it's in `PATH`.
- `pyttsx3` no audio: install `espeak` on Linux.
- Cancel: Piper jobs cancel immediately; pyttsx3 cancel is best‑effort.

