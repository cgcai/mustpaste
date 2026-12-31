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
import hashlib
import io
import os
import pathlib
import platform
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
SRC_DIR = ROOT_DIR / "src"
TOOLS_DIR = ROOT_DIR / ".tools" / "esbuild"
ESBUILD_VERSION = "0.25.2"

# Pinned (pkg_name, member_path, tgz_sha256, bin_sha256) for esbuild 0.25.2
PLATFORM_PACKAGES: dict[tuple[str, str], tuple[str, str, str, str]] = {
    ("win32", "amd64"): (
        "win32-x64",
        "package/esbuild.exe",
        "c4d5fd874a44782032fc3bf5fe77d9cce5d8c5b1de51d9ae8ee68b40c2fc1ed2",
        "09a7a102650362264c1d3b846081824260e634c39035fcd1284e879e60f51650",
    ),
    ("win32", "x86_64"): (
        "win32-x64",
        "package/esbuild.exe",
        "c4d5fd874a44782032fc3bf5fe77d9cce5d8c5b1de51d9ae8ee68b40c2fc1ed2",
        "09a7a102650362264c1d3b846081824260e634c39035fcd1284e879e60f51650",
    ),
    ("win32", "arm64"): (
        "win32-arm64",
        "package/esbuild.exe",
        "cab0263ffb5cfc6b0609781ea0bf9565f0845c83802b86ab39e2107410911157",
        "3f7ef62e4e828b09d41ac90d37a433f7b6aed2c4671e90e53f6098ff953ee119",
    ),
    ("darwin", "arm64"): (
        "darwin-arm64",
        "package/bin/esbuild",
        "d51e19ba63fe86a6fb6b70596aa0ca32362676274a50cff6f4ef6e2de02f4e4a",
        "7db69914016b5a2d636a0c1b84d72e409b43f375c466c939582571d748124ffe",
    ),
    ("darwin", "x86_64"): (
        "darwin-x64",
        "package/bin/esbuild",
        "de2b564cb345ffaa6cd031a3c40920e8c3658a3321b25bf665355f44fff4a116",
        "dc17df5514d69ff668e31c7d090a3ab31dc33e0322a25bf665355f44fff4a116",
    ),
    ("linux", "x86_64"): (
        "linux-x64",
        "package/bin/esbuild",
        "52136a4b1f12f8b2567e0550b802f920593b012b22fec64f46c99df938466bba",
        "ef55c8c042fca209344c409e456fa4e9064b40afd497193e0d773701c8357818",
    ),
    ("linux", "amd64"): (
        "linux-x64",
        "package/bin/esbuild",
        "52136a4b1f12f8b2567e0550b802f920593b012b22fec64f46c99df938466bba",
        "ef55c8c042fca209344c409e456fa4e9064b40afd497193e0d773701c8357818",
    ),
    ("linux", "aarch64"): (
        "linux-arm64",
        "package/bin/esbuild",
        "87d512b94d322cc3f008dc4ec5d9d47e82001dbee692b825f332b157afdf0282",
        "62e6010a04e1e6572d465b08b336109ba7782c8f6d8c9decd453860ecc30b2ad",
    ),
    ("linux", "arm64"): (
        "linux-arm64",
        "package/bin/esbuild",
        "87d512b94d322cc3f008dc4ec5d9d47e82001dbee692b825f332b157afdf0282",
        "62e6010a04e1e6572d465b08b336109ba7782c8f6d8c9decd453860ecc30b2ad",
    ),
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


def verify_sha256(data: bytes | pathlib.Path, expected_hex: str, label: str) -> None:
    """Verify SHA-256 checksum of bytes or a file on disk; raise RuntimeError on mismatch."""
    h = hashlib.sha256()
    if isinstance(data, pathlib.Path):
        h.update(data.read_bytes())
    else:
        h.update(data)
    actual = h.hexdigest().lower()
    if actual != expected_hex.lower():
        raise RuntimeError(
            f"SHA-256 verification failed for {label}: expected {expected_hex}, got {actual}"
        )


def ensure_esbuild() -> pathlib.Path:
    arch = platform.machine().lower()
    key = (sys.platform, arch)
    if key not in PLATFORM_PACKAGES:
        raise RuntimeError(f"Unsupported platform for standalone esbuild: {key}")

    pkg_name, member_path, expected_tgz_sha256, expected_bin_sha256 = PLATFORM_PACKAGES[key]
    bin_name = "esbuild.exe" if sys.platform == "win32" else "esbuild"
    dest_dir = TOOLS_DIR / ESBUILD_VERSION
    dest_bin = dest_dir / bin_name
    if dest_bin.exists():
        verify_sha256(dest_bin, expected_bin_sha256, f"cached {dest_bin}")
        return dest_bin

    dest_dir.mkdir(parents=True, exist_ok=True)
    url = f"https://registry.npmjs.org/@esbuild/{pkg_name}/-/{pkg_name}-{ESBUILD_VERSION}.tgz"
    if not url.startswith("https://registry.npmjs.org/@esbuild/"):
        raise RuntimeError(f"Refusing unexpected esbuild download URL: {url}")
    print(f"Downloading standalone esbuild {ESBUILD_VERSION} ({pkg_name})...")
    with urllib.request.urlopen(url, timeout=30) as resp:  # noqa: S310
        raw = resp.read()

    verify_sha256(raw, expected_tgz_sha256, f"tarball {url}")

    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as tf:
        extracted = tf.extractfile(member_path)
        if extracted is None:
            raise RuntimeError(f"Expected binary {member_path} not found in {url}")
        bin_bytes = extracted.read()

    verify_sha256(bin_bytes, expected_bin_sha256, f"extracted {member_path}")

    fd, tmp_name = tempfile.mkstemp(prefix=".esbuild-", dir=str(dest_dir))
    tmp_path = pathlib.Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(bin_bytes)
        if sys.platform != "win32":
            tmp_path.chmod(stat.S_IRUSR | stat.S_IWUSR | stat.S_IXUSR)
        os.replace(tmp_path, dest_bin)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise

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


def _build_into(stage_dir: pathlib.Path, esbuild_bin: pathlib.Path, dev: bool) -> None:
    copy_static_assets(stage_dir)

    mode_flags = (
        ["--sourcemap=inline", "--define:__DEV__=true"]
        if dev
        else ["--minify", "--define:__DEV__=false"]
    )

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
                f"--outfile={stage_dir / rel_dst}",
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
                f"--outfile={stage_dir / rel_dst}",
            ],
        )


def build(out_dir: pathlib.Path, dev: bool = False, quiet: bool = False) -> None:
    esbuild_bin = ensure_esbuild()
    out_dir.mkdir(parents=True, exist_ok=True)

    # Stage into a temporary directory first so a failed build never leaves out_dir half-deleted.
    with tempfile.TemporaryDirectory(prefix=".mustpaste-stage-", dir=str(out_dir.parent)) as tmp:
        stage_dir = pathlib.Path(tmp)
        _build_into(stage_dir=stage_dir, esbuild_bin=esbuild_bin, dev=dev)
        clean_output_dir(out_dir)
        for child in stage_dir.iterdir():
            dst = out_dir / child.name
            if child.is_dir():
                shutil.copytree(child, dst)
            else:
                shutil.copy2(child, dst)

    if quiet:
        return

    mode_label = "dev (unminified + sourcemaps)" if dev else "production (minified)"
    print(
        f"Built MustPaste [{mode_label}] -> "
        f"{out_dir.relative_to(ROOT_DIR) if out_dir.is_relative_to(ROOT_DIR) else out_dir}"
    )
    total_bytes = 0
    for path in sorted(out_dir.rglob("*")):
        if path.is_file():
            sz = path.stat().st_size
            total_bytes += sz
            rel = path.relative_to(out_dir)
            print(f"  {str(rel):26s} {sz:>7,d} bytes")
    print(f"  {'TOTAL':26s} {total_bytes:>7,d} bytes")


def check_build(out_dir: pathlib.Path) -> bool:
    """Verify that `out_dir` matches a fresh production build from `src/` byte-for-byte."""
    with tempfile.TemporaryDirectory(prefix="mustpaste-check-") as tmp:
        tmp_dir = pathlib.Path(tmp)
        build(out_dir=tmp_dir, dev=False, quiet=True)

        expected_files = {
            p.relative_to(tmp_dir).as_posix(): p.read_bytes()
            for p in sorted(tmp_dir.rglob("*"))
            if p.is_file()
        }
        actual_files = {
            p.relative_to(out_dir).as_posix(): p.read_bytes()
            for p in sorted(out_dir.rglob("*"))
            if p.is_file()
        } if out_dir.exists() else {}

        diffs: list[str] = []
        for rel in sorted(set(expected_files) | set(actual_files)):
            if rel not in actual_files:
                diffs.append(f"  MISSING: {rel}")
            elif rel not in expected_files:
                diffs.append(f"  EXTRA:   {rel}")
            elif expected_files[rel] != actual_files[rel]:
                diffs.append(f"  CHANGED: {rel}")

        if diffs:
            print(f"Build drift detected in {out_dir} (run `uv run python scripts/build.py`):")
            for line in diffs:
                print(line)
            return False

        print(f"OK: {out_dir.relative_to(ROOT_DIR) if out_dir.is_relative_to(ROOT_DIR) else out_dir} matches src/ ({len(expected_files)} files).")
        return True


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the MustPaste Chrome extension.")
    parser.add_argument("--dev", action="store_true", help="Unminified build with inline sourcemaps")
    parser.add_argument("--out", default="extension", help="Output directory (default: extension)")
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify that the output directory matches a fresh production build from src/",
    )
    args = parser.parse_args()

    out_dir = pathlib.Path(args.out)
    if not out_dir.is_absolute():
        out_dir = ROOT_DIR / out_dir

    if args.check:
        sys.exit(0 if check_build(out_dir=out_dir) else 1)

    build(out_dir=out_dir, dev=args.dev)


if __name__ == "__main__":
    main()
