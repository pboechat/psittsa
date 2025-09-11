import argparse
import json
import re
import subprocess
import threading
import uuid
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict

import pyttsx3
import requests
from bs4 import BeautifulSoup
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

# Base paths
BASE_DIR = Path(__file__).resolve().parents[0]
DATA_DIR = BASE_DIR / "data"
VOICES_DIR = BASE_DIR / "voices"
BIN_DIR = BASE_DIR / "bin"

# Configuration
CONFIG_PATH = BASE_DIR / "config.json"
if CONFIG_PATH.exists():
    CONFIG = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
else:  # Defaults
    CONFIG = {
        "host": "0.0.0.0",
        "port": 8000,
        "concurrency": 2,
        "use_gpu": False,
        "piper_binary": "bin/piper/linux_x86_64/piper",
        "ffmpeg_path": "ffmpeg",
    }

# Concurrency / hardware
MAX_WORKERS = int(CONFIG.get("concurrency", 2))
# GPU usage now controlled via CLI flag --gpu (deprecated: config.json use_gpu key)
USE_GPU = False  # set in main() after parsing command line

# Piper binary resolution (prefer bundled resource inside package, allow absolute path)
_PIPER_BIN_REL = CONFIG.get("piper_binary", "bin/piper/linux_x86_64/piper")
if Path(_PIPER_BIN_REL).is_absolute():
    PIPER_BIN = str(Path(_PIPER_BIN_REL).resolve())
else:
    _candidate = BASE_DIR / _PIPER_BIN_REL
    PIPER_BIN = str(_candidate.resolve())

# External tools
FFMPEG = CONFIG.get("ffmpeg_path", "ffmpeg")

# Piper voices catalog placeholder (populated at startup)
PIPER_VOICES: Dict[str, Dict[str, str]] = {}

# URL extraction / scraping limits
MAX_EXTRACTED_TEXT = 1024 * 1024  # 1 MB
TIMEOUT_SECS = 15
ALLOWED_CONTENT = {"text/html", "application/xhtml+xml"}


@asynccontextmanager
async def lifespan(app: FastAPI):
    global PIPER_VOICES
    PIPER_VOICES = _load_piper_voices()
    yield

app = FastAPI(title="psittsa", version="1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")

jobs_lock = threading.Lock()
executor = ThreadPoolExecutor(max_workers=MAX_WORKERS)
jobs: Dict[str, Dict[str, Any]] = {}
job_futures: Dict[str, Future] = {}
active_processes: Dict[str, subprocess.Popen] = {}

# Ensure the data directory exists for generated audio files
DATA_DIR.mkdir(parents=True, exist_ok=True)


def _ffmpeg_wav_to_mp3(wav_path: Path, mp3_path: Path):
    cmd = [FFMPEG, "-y", "-i", str(wav_path), "-vn", "-ar",
           "22050", "-ac", "1", "-b:a", "128k", str(mp3_path)]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode != 0:
        raise RuntimeError(
            f"ffmpeg failed: {proc.stderr.decode('utf-8', 'ignore')[:400]}")


def _synthesize(job_id: str, text: str, engine_name: str, model_path: Path | None = None):
    wav_path = DATA_DIR / f"{job_id}.wav"
    mp3_path = DATA_DIR / f"{job_id}.mp3"
    try:
        with jobs_lock:
            jobs[job_id]["status"] = "processing"

        if engine_name == "piper":
            if not Path(PIPER_BIN).exists():
                raise RuntimeError(
                    f"Piper binary not found at {PIPER_BIN}. Place it there and make it executable.")
            if not model_path or not Path(model_path).exists():
                raise RuntimeError(
                    "Selected Piper voice model not found. Check voices/ folder.")
            cmd = [PIPER_BIN, "--model",
                   str(model_path), "--output_file", str(wav_path)]
            if USE_GPU:
                cmd.append("--cuda")
            proc = subprocess.Popen(
                cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            with jobs_lock:
                active_processes[job_id] = proc
            try:
                _, stderr = proc.communicate(input=text)
            finally:
                with jobs_lock:
                    active_processes.pop(job_id, None)
            if proc.returncode != 0:
                raise RuntimeError(
                    f"Piper failed (code {proc.returncode}). Stderr: {stderr[:500]}")
        elif engine_name == "pyttsx3":
            engine = pyttsx3.init()
            engine.save_to_file(text, str(wav_path))
            engine.runAndWait()
        else:
            raise RuntimeError(f"Unknown engine: {engine_name}")

        _ffmpeg_wav_to_mp3(wav_path, mp3_path)
        try:
            wav_path.unlink(missing_ok=True)
        except Exception:
            pass

        with jobs_lock:
            jobs[job_id]["status"] = "completed"
            jobs[job_id]["result"] = f"/audio/{job_id}.mp3"

    except Exception as e:
        with jobs_lock:
            jobs[job_id]["status"] = "error"
            jobs[job_id]["error"] = str(e)
        try:
            wav_path.unlink(missing_ok=True)
        except Exception:
            pass
        try:
            mp3_path.unlink(missing_ok=True)
        except Exception:
            pass


@app.get("/", response_class=HTMLResponse)
def index():
    html = (BASE_DIR / "static" / "index.html").read_text(encoding="utf-8")
    return HTMLResponse(content=html)


def _infer_voice_name_from_filename(p: Path) -> str:
    """Fallback name inference from filename when directory structure is unknown."""
    base = p.stem
    return base.replace('_', ' ').replace('-', ' ').title()


def _load_piper_voices() -> Dict[str, Dict[str, str]]:
    voices: Dict[str, Dict[str, str]] = {}
    if not VOICES_DIR.exists():
        return voices
    for onnx in VOICES_DIR.rglob("*.onnx"):
        try:
            rel = onnx.relative_to(VOICES_DIR).as_posix()  # id
        except Exception:
            rel = onnx.name
        # Prefer naming from directory structure: voices/<lang>/<actor>/<model>.onnx
        name: str
        try:
            parts = Path(rel).parts
            if len(parts) >= 3:
                lang = parts[0]
                actor = parts[1]
                name = f"{actor} ({lang})"
            else:
                name = _infer_voice_name_from_filename(onnx)
        except Exception:
            name = _infer_voice_name_from_filename(onnx)
        voices[rel] = {"id": rel, "name": name, "path": str(onnx.resolve())}
    return voices


def _get_piper_model_path(voice_id: str | None) -> Path:
    if not PIPER_VOICES:
        raise HTTPException(
            status_code=500, detail="No Piper voices found under voices/")
    if voice_id:
        v = PIPER_VOICES.get(voice_id)
        if not v:
            raise HTTPException(status_code=400, detail="Unknown Piper voice")
        return Path(v["path"])
    # default to first available voice
    first = next(iter(PIPER_VOICES.values()))
    return Path(first["path"])


@app.get("/api/tts")
def list_jobs():
    with jobs_lock:
        return {"jobs": list(jobs.values())}


@app.post("/api/tts")
async def create_job(req: Request):
    data = await req.json()
    text = (data.get("text") or "").strip()
    url = (data.get("url") or "").strip()
    engine_name = (data.get("engine") or "piper").strip().lower()
    voice_id = (data.get("voice") or None)
    if not text and not url:
        raise HTTPException(status_code=400, detail="text or url is required")

    # If URL provided, fetch and extract text
    if url and not text:
        try:
            text = _extract_text_from_url(url)
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(
                status_code=400, detail=f"Failed to fetch URL: {e}")
    text = text.strip()
    if not text:
        raise HTTPException(
            status_code=400, detail="No text content to synthesize")
    job_id = uuid.uuid4().hex[:12]
    job_rec: Dict[str, Any] = {"id": job_id, "engine": engine_name,
                               "status": "queued", "result": None, "error": None}
    if url:
        job_rec["source_url"] = url
    if engine_name == "piper":
        try:
            model_path = _get_piper_model_path(voice_id)
        except HTTPException as e:
            raise e
        # Persist the chosen voice info for UI
        # Store the id and display name
        chosen_id = None
        chosen_name = None
        for vid, rec in PIPER_VOICES.items():
            if Path(rec["path"]) == model_path:
                chosen_id = vid
                chosen_name = rec["name"]
                break
        job_rec["voice"] = chosen_id
        job_rec["voice_name"] = chosen_name
    with jobs_lock:
        jobs[job_id] = job_rec
    if engine_name == "piper":
        future = executor.submit(
            _synthesize, job_id, text, engine_name, _get_piper_model_path(job_rec.get("voice")))
    else:
        future = executor.submit(_synthesize, job_id, text, engine_name)
    with jobs_lock:
        job_futures[job_id] = future
    return job_rec


@app.get("/api/tts/{job_id}")
def get_job(job_id: str):
    with jobs_lock:
        job = jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="job not found")
    return job


@app.delete("/api/tts/{job_id}")
def cancel_job(job_id: str):
    with jobs_lock:
        job = jobs.get(job_id)
        fut = job_futures.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="job not found")
    if job["status"] in ("completed", "error", "cancelled"):
        return {"id": job_id, "status": job["status"]}
    with jobs_lock:
        proc = active_processes.get(job_id)
    if proc and proc.poll() is None:
        try:
            proc.terminate()
        except Exception:
            pass
    with jobs_lock:
        jobs[job_id]["status"] = "cancelled"
    wav_path = DATA_DIR / f"{job_id}.wav"
    mp3_path = DATA_DIR / f"{job_id}.mp3"
    try:
        wav_path.unlink(missing_ok=True)
    except Exception:
        pass
    try:
        mp3_path.unlink(missing_ok=True)
    except Exception:
        pass
    return {"id": job_id, "status": "cancelled"}


@app.get("/audio/{job_id}.mp3")
def get_audio(job_id: str):
    path = DATA_DIR / f"{job_id}.mp3"
    if not path.exists():
        raise HTTPException(status_code=404, detail="audio not found")
    return FileResponse(str(path), media_type="audio/mpeg", filename=f"{job_id}.mp3")


@app.get("/api/voices/piper")
def list_piper_voices():
    # Expose id and display name; not file paths
    items = sorted(({"id": vid, "name": rec["name"]} for vid, rec in PIPER_VOICES.items(
    )), key=lambda x: x["name"].lower())
    return {"voices": items}


def _extract_text_from_url(url: str) -> str:
    # Basic validation
    if not re.match(r"^https?://", url, re.IGNORECASE):
        raise HTTPException(
            status_code=400, detail="Only http(s) URLs are supported")
    try:
        resp = requests.get(url, timeout=TIMEOUT_SECS, headers={
            "User-Agent": "psittsa/0.1 (+https://github.com/pboechat/psittsa)"
        })
    except requests.RequestException as e:
        raise HTTPException(status_code=400, detail=f"Request failed: {e}")
    ctype = (resp.headers.get("Content-Type")
             or "").split(";")[0].strip().lower()
    if ctype and ctype not in ALLOWED_CONTENT:
        raise HTTPException(
            status_code=400, detail=f"Unsupported content type: {ctype}")
    html = resp.text or ""
    if not html:
        raise HTTPException(status_code=400, detail="Empty response body")
    soup = BeautifulSoup(html, "html.parser")
    # Remove script/style/nav/aside/footer tags and elements with role=presentation
    for tag in soup(["script", "style", "noscript", "nav", "footer", "aside", "form", "iframe"]):
        tag.decompose()
    # Get main text
    text = soup.get_text(separator="\n", strip=True)
    # Collapse too many newlines/spaces
    text = re.sub(r"\n{2,}", "\n\n", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    # Limit size
    if len(text) > MAX_EXTRACTED_TEXT:
        text = text[:MAX_EXTRACTED_TEXT]
    return text


def main():
    import uvicorn

    parser = argparse.ArgumentParser(description="psittsa TTS service")
    parser.add_argument("--gpu", action="store_true", help="Enable Piper with CUDA (requires onnxruntime-gpu and compatible NVIDIA drivers)")
    parser.add_argument("--host", default=CONFIG.get("host", "0.0.0.0"), help="Host interface to bind (default from config.json or 0.0.0.0)")
    parser.add_argument("--port", type=int, default=int(CONFIG.get("port", 8000)), help="Port to listen on (default from config.json or 8000)")
    args = parser.parse_args()

    global USE_GPU, PIPER_VOICES
    USE_GPU = args.gpu
    if CONFIG.get("use_gpu") is not None:
        # Silent deprecation note (could log instead if logging introduced)
        pass
    PIPER_VOICES = _load_piper_voices()
    uvicorn.run(app, host=args.host, port=args.port, reload=False)


if __name__ == "__main__":
    main()
