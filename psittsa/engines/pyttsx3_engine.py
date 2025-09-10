
import pyttsx3
from pathlib import Path

class Pyttsx3Engine:
    def synth_wav(self, text: str, wav_out: Path):
        engine = pyttsx3.init()
        engine.save_to_file(text, str(wav_out))
        engine.runAndWait()
        return True
