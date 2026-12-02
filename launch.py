"""Prepare and serve the locked Elsewhere voxel game on localhost."""

import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile


HERE = Path(__file__).resolve().parent
MODELS = "vosk-model-small-cn-0.22"
MODEL_URL = f"https://alphacephei.com/vosk/models/{MODELS}.zip"
MODEL_SHA = "3af8b0e7e0f835ae9d414ce5df580237a3cfb08d586c9fbbb0f7ff29ad5b14ba"
GAME_FILES = (
    "index.html", "game.css", "game.mjs", "scene.mjs", "voice.mjs",
    "voice-worklet.mjs", "world-state.mjs", "world-store.mjs",
)


def prepare_voice(stage, archive):
    destination = stage / "speech-runtime"
    destination.mkdir()
    with tempfile.TemporaryDirectory(prefix="elsewhere-speech-") as voice_root:
        scratch = Path(voice_root).resolve()
        if archive is None:
            archive = scratch / "model.zip"
            subprocess.run(["curl", "-fsSL", "--max-time", "145", MODEL_URL, "-o", archive], check=True)
        with archive.open("rb") as model:
            if hashlib.file_digest(model, "sha256").hexdigest() != MODEL_SHA:
                raise ValueError("Vosk 模型来源校验失败")
        with zipfile.ZipFile(archive) as source:
            for member in source.namelist():
                if not (scratch / member).resolve().is_relative_to(scratch):
                    raise ValueError("Vosk 模型归档包含无效路径")
            source.extractall(scratch)
        with tarfile.open(destination / "vosk-cn.tar.gz", "w:gz") as bundle:
            bundle.add(scratch / MODELS, arcname=MODELS)
        subprocess.run(
            ["npm", "install", "--prefix", scratch, "--ignore-scripts", "--no-audit",
             "--no-fund", "--no-package-lock", "--save-exact", "vosk-browser@0.0.8"],
            check=True,
        )
        shutil.copyfile(scratch / "node_modules/vosk-browser/dist/vosk.js", destination / "vosk.js")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("engine", type=Path, help="Engine Git containing the locked commit")
    parser.add_argument("core", type=Path, help="Extracted locked CI Core artifact")
    parser.add_argument("shaders", type=Path, help="Locked shader manifest")
    parser.add_argument("--speech-model", type=Path, help="Optional cached verified Chinese model zip")
    parser.add_argument("--port", type=int, default=29341, help="Keep the same origin when reopening a save")
    parser.add_argument("--stage-only", action="store_true")
    args = parser.parse_args()
    stage = Path(subprocess.check_output(
        [sys.executable, HERE / "runtime/stage.py", args.engine, args.core, args.shaders],
        text=True,
    ).splitlines()[-1])
    for name in GAME_FILES:
        shutil.copyfile(HERE / name, stage / name)
    try:
        prepare_voice(stage, args.speech_model)
    except (OSError, ValueError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        print(f"中文语音准备失败，游戏可使用文字入口。{error}", file=sys.stderr)
    print(stage, flush=True)
    if args.stage_only:
        return
    print(f"http://127.0.0.1:{args.port}/", flush=True)
    os.chdir(stage)
    os.execvpe("node", ["node", "serve.mjs"], {**os.environ, "EW_PROBE_PORT": str(args.port)})


if __name__ == "__main__":
    main()
