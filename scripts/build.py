"""Build and minification pipeline for MustPaste Chrome extension.

Compiles clean ES modules under `src/` into a loadable MV3 Chrome extension
(default output: `extension/`) using a pinned standalone `esbuild` Go binary
cached in `.tools/esbuild/` — zero Node.js installation required.

Usage:
    uv run python scripts/build.py                 # Production build (minified -> extension/)
    uv run python scripts/build.py --dev           # Unminified + inline sourcemaps
    uv run python scripts/build.py --out dist      # Alternate output directory
"""

from __future__ import annotations

import argparse
import io
import os
import pathlib
import platform
import shutil
import stat
import subprocess
import sys
import tarfile
import urllib.request

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
SRC_DIR = ROOT_DIR / "src"
TOOLS_DIR = ROOT_DIR / ".tools" / "esbuild"
ESBUILD_VERSION = "0.25.2"

PLATFORM_PACKAGES: dict[tuple[str, str], tuple[str, str]] = {
    ("win32", "amd64"): ("win32-x64", "package/esbuild.exe"),
    ("win32", "x86_64"): ("win32-x64", "package/esbuild.exe"),
    ("win32", "arm64"): ("win32-arm64", "package/esbuild.exe"),
    ("darwin", "arm64"): ("darwin-arm64", "package/bin/esbuild"),
    ("darwin", "x86_64"): ("darwin-x64", "package/bin/esbuild"),
    ("linux", "x86_64"): ("linux-x64", "package/bin/esbuild"),
    ("linux", "amd64"): ("linux-x64", "package/bin/esbuild"),
    ("linux", "aarch64"): ("linux-arm64", "package/bin/esbuild"),
    ("linux", "arm64"): ("linux-arm64", "package/bin/esbuild"),
}

JS_ENTRYPOINTS = [
    ("content/main/index.js", "content-main.js"),
    ("content/bridge/index.js", "content-bridge.js"),
    ("background/index.js", "background.js"),
    ("ui/popup/index.js", "popup.js"),
    ("ui/dashboard/index.js", "dashboard.js"),
]

CSS_ENTRYPOINTS = [
    ("content/styles/content-style.css", "content-style.css"),
    ("ui/popup/popup.css", "popup.css"),
    ("ui/dashboard/dashboard.css", "dashboard.css"),
]

STATIC_FILES = [
    ("manifest.json", "manifest.json"),
    ("ui/popup/popup.html", "popup.html"),
    ("ui/dashboard/dashboard.html", "dashboard.html"),
]


def ensure_esbuild() -> pathlib.Path:
    arch = platform.machine().lower()
    key = (sys.platform, arch)
    if key not in PLATFORM_PACKAGES:
        raise RuntimeError(f"Unsupported platform for standalone esbuild: {key}")

    pkg_name, member_path = PLATFORM_PACKAGES[key]
    bin_name = "esbuild.exe" if sys.platform == "win32" else "esbuild"
    dest_dir = TOOLS_DIR / ESBUILD_VERSION
    dest_bin = dest_dir / bin_name
    if dest_bin.exists():
        return dest_bin

    dest_dir.mkdir(parents=True, exist_ok=True)
    url = f"https://registry.npmjs.org/@esbuild/{pkg_name}/-/{pkg_name}-{ESBUILD_VERSION}.tgz"
    print(f"Downloading standalone esbuild {ESBUILD_VERSION} ({pkg_name})...")
    with urllib.request.urlopen(url, timeout=30) as resp:
        raw = resp.read()

    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as tf:
        extracted = tf.extractfile(member_path)
        if extracted is None:
            raise RuntimeError(f"Expected binary {member_path} not found in {url}")
        dest_bin.write_bytes(extracted.read())

    if sys.platform != "win32":
        dest_bin.chmod(dest_bin.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    return dest_bin


def clean_output_dir(out_dir: pathlib.Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    for child in out_dir.iterdir():
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()


def copy_static_assets(out_dir: pathlib.Path) -> None:
    for rel_src, rel_dst in STATIC_FILES:
        src_path = SRC_DIR / rel_src
        dst_path = out_dir / rel_dst
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_path, dst_path)

    src_icons = SRC_DIR / "icons"
    dst_icons = out_dir / "icons"
    if src_icons.exists():
        shutil.copytree(src_icons, dst_icons, dirs_exist_ok=True)


def run_esbuild(esbuild_bin: pathlib.Path, args: list[str]) -> None:
    cmd = [str(esbuild_bin), *args]
    res = subprocess.run(cmd, cwd=str(ROOT_DIR), capture_output=True, text=True)
    if res.returncode != 0:
        sys.stderr.write(res.stdout)
        sys.stderr.write(res.stderr)
        raise RuntimeError(f"esbuild failed with exit code {res.returncode}: {' '.join(args)}")


def build(out_dir: pathlib.Path, dev: bool = False) -> None:
    esbuild_bin = ensure_esbuild()
    clean_output_dir(out_dir)
    copy_static_assets(out_dir)

    mode_flags = ["--sourcemap=inline"] if dev else ["--minify"]

    for rel_src, rel_dst in JS_ENTRYPOINTS:
        run_esbuild(
            esbuild_bin,
            [
                str(SRC_DIR / rel_src),
                "--bundle",
                "--format=iife",
                "--target=chrome120",
                "--charset=utf8",
                *mode_flags,
                f"--outfile={out_dir / rel_dst}",
            ],
        )

    for rel_src, rel_dst in CSS_ENTRYPOINTS:
        run_esbuild(
            esbuild_bin,
            [
                str(SRC_DIR / rel_src),
                "--bundle",
                "--charset=utf8",
                *([] if dev else ["--minify"]),
                f"--outfile={out_dir / rel_dst}",
            ],
        )

    mode_label = "dev (unminified + sourcemaps)" if dev else "production (minified)"
    print(f"Built MustPaste [{mode_label}] -> {out_dir.relative_to(ROOT_DIR) if out_dir.is_relative_to(ROOT_DIR) else out_dir}")
    total_bytes = 0
    for path in sorted(out_dir.rglob("*")):
        if path.is_file():
            sz = path.stat().st_size
            total_bytes += sz
            rel = path.relative_to(out_dir)
            print(f"  {str(rel):26s} {sz:>7,d} bytes")
    print(f"  {'TOTAL':26s} {total_bytes:>7,d} bytes")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the MustPaste Chrome extension.")
    parser.add_argument("--dev", action="store_true", help="Unminified build with inline sourcemaps")
    parser.add_argument("--out", default="extension", help="Output directory (default: extension)")
    args = parser.parse_args()

    out_dir = pathlib.Path(args.out)
    if not out_dir.is_absolute():
        out_dir = ROOT_DIR / out_dir

    build(out_dir=out_dir, dev=args.dev)


if __name__ == "__main__":
    main()
