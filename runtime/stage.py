"""Assemble the pinned browser game in an isolated temporary directory."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile


ENGINE = "aca315b7e93a50ce3266c2432e82171bde1073e0"
MODELING = "77f74892193cbf5fc4f57b839b5450b6a0fb60bb"
RAPIER_SHA = "0d52f44b7d393d58f6fecc63ff89f766b8905b03576c21659eb2a95ceedf4bdf"
MODELING_WASM_SHA = "6a4ad6bb370935b410ffcab0e2155704b3c919a07c064e255fa9220200073460"
WGPU_SHA = "15261ad444f07d5d96147850c2c66c371df713a90bccfcb1db2b14d0aa5689a8"
SHADER_SHA = "e84af8f3dea78daea1c8de97147b2116084fccc6581c58238db6e5d30cdb6da7"
DOORWAY_SHA = "61294e53caaaa35a29c11099db4e3d83be7b9a567b29af12c64045fde2d33774"
HERE = Path(__file__).resolve().parent


def asset_digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def choose_entry(entry):
    if isinstance(entry, str):
        return entry
    if isinstance(entry, dict):
        for key in ("browser", "import", "default"):
            selected = choose_entry(entry.get(key))
            if selected:
                return selected
    return None


def import_map(core, git):
    mappings = {}
    for directory in sorted((core / "packages").iterdir()):
        package = git("show", f"{ENGINE}:packages/{directory.name}/package.json", check=False)
        if package.returncode:
            continue
        manifest = json.loads(package.stdout)
        exports = manifest.get("exports", {})
        if isinstance(exports, str):
            exports = {".": exports}
        for key, entry in exports.items():
            target = choose_entry(entry)
            if not target or not target.startswith("./"):
                continue
            target = target[2:]
            name = manifest["name"] + ("" if key == "." else key[1:])
            prefix = "/core/packages/" + directory.name + "/"
            if "*" in key and "*" in target:
                head, tail = target.split("*")
                for match in directory.glob(target):
                    file = match.relative_to(directory).as_posix()
                    mappings[name.replace("*", file.removeprefix(head).removesuffix(tail))] = prefix + file
            elif (directory / target).is_file():
                mappings[name] = prefix + target
    return mappings


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--sdk", type=Path, help="Stage from the fixed locally installed SDK")
    args.add_argument("engine", nargs="?", type=Path, help="Git checkout containing the locked Engine object")
    args.add_argument("core", nargs="?", type=Path, help="Extracted core-build-a1 artifact")
    args.add_argument("shaders", nargs="?", type=Path, help="hello/character/dist/shaders/manifest.json from app-dist-0-a1")
    inputs = args.parse_args()
    if inputs.sdk is not None:
        if any((inputs.engine, inputs.core, inputs.shaders)):
            args.error("--sdk excludes the legacy CI profile inputs")
        subprocess.run(
            ["node", HERE.parent / "tools/build/stage.ts", inputs.sdk.resolve()], check=True,
        )
        return

    if not all((inputs.engine, inputs.core, inputs.shaders)):
        args.error("provide --sdk or all three legacy CI profile inputs")
    core = inputs.core.resolve()

    def git(*command, check=True):
        return subprocess.run(
            ["git", "-C", str(inputs.engine), *command], capture_output=True, text=True, check=check
        )

    def require(condition, description):
        if not condition:
            raise SystemExit(description)

    manifest = json.loads((core / "engine-prerequisite-build-manifest.json").read_text())
    require(manifest["engineSha"] == ENGINE, "CI core Engine SHA differs")
    require(git("rev-parse", f"{ENGINE}:packages/modeling").stdout.strip() == MODELING, "Modeling gitlink differs")
    require(asset_digest(core / "packages/physics-rapier3d/pkg/rapier.wasm") == RAPIER_SHA, "Rapier WASM differs")
    require(asset_digest(core / "packages/modeling-kernel-wasm/dist/modeling_kernel.wasm") == MODELING_WASM_SHA,
            "Modeling WASM differs")
    require(asset_digest(core / "packages/wgpu-wasm/pkg/wgpu_wasm_bg.wasm") == WGPU_SHA, "WGPU WASM differs")
    require(asset_digest(inputs.shaders) == SHADER_SHA, "Shader manifest differs")
    require(asset_digest(HERE / "doorway.meshbin") == DOORWAY_SHA, "Modeling reference asset differs")

    stage = Path(tempfile.mkdtemp(prefix="elsewhere-voxel-"))
    for path in ("serve.mjs", "external-map.json", "doorway.meshbin"):
        shutil.copyfile(HERE / path, stage / path)
    (stage / "shaders").mkdir()
    shutil.copyfile(inputs.shaders, stage / "shaders/manifest.json")
    (stage / "core-path.txt").write_text(str(core) + "\n")
    (stage / "import-map.json").write_text(json.dumps(import_map(core, git), indent=2))
    helper = git("show", f"{ENGINE}:scripts/test/ready-render-frame.mjs").stdout
    (stage / "ready-render-frame.mjs").write_text(helper)
    subprocess.run(
        ["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock", "--save-exact",
         "@noble/hashes@2.4.0", "@deepseek-ai/cordis@4.0.4", "@deepseek-ai/cosmokit@1.8.6",
         "earcut@3.2.4", "uuidv7@1.2.1", "acorn@8.16.0", "clipper2-ts@2.0.1-18", "esbuild@0.28.2"],
        cwd=stage, check=True,
    )
    patch = git("show", f"{ENGINE}:patches/@deepseek-ai__cordis@4.0.4-native-service-read.patch").stdout
    subprocess.run(["patch", "-s", "-p1"], input=patch, text=True, cwd=stage / "node_modules/@deepseek-ai/cordis", check=True)
    subprocess.run(
        ["node", "node_modules/esbuild/bin/esbuild",
         "node_modules/@deepseek-ai/cordis/lib/index.js", "--bundle", "--platform=browser", "--format=esm", "--outfile=cordis.mjs"],
        cwd=stage, check=True,
    )
    print(stage)


if __name__ == "__main__":
    main()
