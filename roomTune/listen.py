"""Wait for someone to speak into the UMIK-1, then print what they said.

usage: python3 listen.py [--timeout 600]
Calibrates to the room noise for half a second, records from when speech starts
until 0.9 s of quiet (max 10 s), and transcribes it with whisper.cpp.
"""

import argparse
import re
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from scipy.io import wavfile

SR = 16000
BLOCK = 800  # 50 ms
MODEL = Path.home() / '.cache/whisper/ggml-base.en.bin'
OUT = Path(__file__).parent / 'runs/_speech.wav'


def db(x):
    return 20 * np.log10(np.sqrt(np.mean(x * x)) + 1e-9)


def listen_once(deadline):
    ff = subprocess.Popen(
        ['ffmpeg', '-loglevel', 'error', '-f', 'avfoundation', '-i', ':UMIK-1',
         '-ac', '1', '-ar', str(SR), '-f', 's16le', '-'], stdout=subprocess.PIPE)
    read = lambda: np.frombuffer(ff.stdout.read(BLOCK * 2), np.int16) / 32768.0
    try:
        noise = np.median([db(read()) for _ in range(10)])
        start_th, keep_th = noise + 12, noise + 7
        pre, chunks, quiet, talking = [], [], 0, False
        while time.time() < deadline:
            b = read()
            level = db(b)
            if not talking:
                pre = (pre + [b])[-6:]  # keep 300 ms before speech starts
                if level > start_th:
                    talking, chunks = True, list(pre)
                continue
            chunks.append(b)
            quiet = quiet + 1 if level < keep_th else 0
            if quiet >= 18 or len(chunks) >= 200:
                break
        else:
            return None
    finally:
        ff.kill()
    OUT.parent.mkdir(exist_ok=True)
    wavfile.write(OUT, SR, (np.concatenate(chunks) * 32767).astype(np.int16))
    r = subprocess.run(['whisper-cli', '-m', str(MODEL), '-f', str(OUT), '-nt', '-np'],
                       capture_output=True, text=True)
    # whisper labels non-speech like [ Pause ] or (music); drop those
    text = re.sub(r'\[[^]]*\]|\([^)]*\)', ' ', r.stdout)
    return ' '.join(text.split()).strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--timeout', type=float, default=600)
    args = ap.parse_args()
    deadline = time.time() + args.timeout
    while time.time() < deadline:
        text = listen_once(deadline)
        if text is None:
            break
        if text:
            print(text)
            return
    print('(timeout)')


if __name__ == '__main__':
    sys.exit(main())
