"""Фаза 0: прогнать аудиофайл через GigaAM и показать текст + время.

Запуск (из папки pal):
    server\\.venv\\Scripts\\python.exe server\\phase0_gigaam.py server\\test_audio\\файл.ogg
    ... --model v4_rnnt   (для сравнения с новой версией)
"""
import argparse
import subprocess
import time

import torch
import gigaam


def duration_sec(path: str) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
        capture_output=True, text=True, check=True,
    )
    return float(out.stdout.strip())


def show(label: str, result) -> None:
    print(f"\n=== {label} ===")
    print(result.text)
    segments = getattr(result, "segments", None)
    if segments:
        print("\n--- сегменты ---")
        for s in segments:
            print(f"[{s.start:6.1f}–{s.end:6.1f}] {s.text}")
    words = result.words
    if words:
        print("\n--- первые слова с таймкодами ---")
        print("  ".join(f"{w.text}@{w.start:.2f}" for w in words[:15]))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--model", default="v3_e2e_rnnt")
    ap.add_argument("--threads", type=int, default=0, help="0 = по умолчанию torch")
    args = ap.parse_args()

    if args.threads:
        torch.set_num_threads(args.threads)
    dur = duration_sec(args.audio)
    print(f"файл: {args.audio}, длительность {dur:.1f} с, модель {args.model}, CPU-потоков {torch.get_num_threads()}")

    t0 = time.perf_counter()
    model = gigaam.load_model(args.model, fp16_encoder=False, device="cpu")
    t_load = time.perf_counter() - t0
    print(f"модель загружена за {t_load:.1f} с")

    t0 = time.perf_counter()
    if dur <= 25:
        result = model.transcribe(args.audio, word_timestamps=True)
    else:
        result = model.transcribe_longform(args.audio, word_timestamps=True)
    t_asr = time.perf_counter() - t0

    if isinstance(result, dict):  # v4: две головы — raw и e2e (с пунктуацией)
        for name, r in result.items():
            show(name or args.model, r)
    else:
        show(args.model, result)

    print(f"\nраспознано за {t_asr:.1f} с — это {t_asr / dur:.2f}× от длины записи")


if __name__ == "__main__":
    main()
