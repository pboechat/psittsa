
import subprocess
from pathlib import Path

class PiperEngine:
    def __init__(self, piper_path: str, model_path: str, use_gpu: bool = False, ffmpeg_path: str = "ffmpeg"):
        self.piper_path = piper_path
        self.model_path = model_path
        self.use_gpu = use_gpu
        self.ffmpeg_path = ffmpeg_path

    def synth_wav(self, text: str, wav_out: Path):
        """
        Run Piper to synthesize WAV to wav_out.
        Raises RuntimeError on failure.
        """
        cmd = [self.piper_path, "--model", str(self.model_path), "--output_file", str(wav_out)]
        if self.use_gpu:
            cmd.append("--cuda")
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            stdout, stderr = proc.communicate(input=text)
        finally:
            pass
        if proc.returncode != 0:
            raise RuntimeError(f"Piper failed (code {proc.returncode}). Stderr: {stderr[:500]}")
        return True
