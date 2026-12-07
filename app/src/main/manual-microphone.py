"""Capture one explicit voice turn into bounded PCM16 WAV on stdout; nothing is saved."""
import io
import sys
import threading
import time
import wave

MAX_SECONDS = 16
OUTPUT_RATE = 16000

def wav_bytes(raw, rate):
    import numpy as np
    samples = np.frombuffer(raw, dtype="<i2")
    if not samples.size or np.max(np.abs(samples.astype(np.int32))) < 10:
        raise ValueError("silent")
    if rate != OUTPUT_RATE:
        count = max(1, round(samples.size * OUTPUT_RATE / rate))
        indices = np.arange(count, dtype=np.float64) * rate / OUTPUT_RATE
        samples = np.interp(indices, np.arange(samples.size), samples).astype("<i2")
    samples = samples[:MAX_SECONDS * OUTPUT_RATE]
    output = io.BytesIO()
    with wave.open(output, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(OUTPUT_RATE)
        writer.writeframes(samples.tobytes())
    return output.getvalue()

def capture():
    import sounddevice as sd
    device = sd.query_devices(kind="input")
    rate = int(device["default_samplerate"])
    if not 8000 <= rate <= 192000:
        raise ValueError("device")
    stop = threading.Event()
    samples = bytearray()
    limit = MAX_SECONDS * rate * 2

    def receive(raw, frames, timestamp, status):
        available = limit - len(samples)
        if available > 0:
            samples.extend(bytes(raw)[:available])
        if len(samples) >= limit:
            stop.set()

    def read_control():
        sys.stdin.buffer.readline()
        stop.set()

    threading.Thread(target=read_control, daemon=True).start()
    with sd.RawInputStream(channels=1, samplerate=rate, dtype="int16", callback=receive):
        stop.wait(MAX_SECONDS)
    sys.stdout.buffer.write(wav_bytes(samples, rate))
    sys.stdout.buffer.flush()

def key_release(key):
    import ctypes
    key_state = ctypes.windll.user32.GetAsyncKeyState
    while key_state(key) & 0x8000:
        time.sleep(0.025)

if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--capture"]:
            capture()
        elif len(sys.argv) == 3 and sys.argv[1] == "--release" and sys.argv[2] in {"119", "120", "121"}:
            key_release(int(sys.argv[2]))
        else:
            sys.exit(2)
    except Exception:
        # Device and transcription data must not leak to logs.
        sys.exit(1)
