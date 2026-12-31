"""Repository-wide build-drift, metadata sync, lint, and static security invariant tests."""

from __future__ import annotations

import importlib.util
import json
import pathlib
import re
import subprocess
import sys
import tomllib

import pytest

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
SRC_DIR = ROOT_DIR / "src"
EXT_DIR = ROOT_DIR / "extension"


def test_extension_matches_fresh_build():
    """Built extension/ tracked in git must match a fresh production build from src/ byte-for-byte."""
    res = subprocess.run(
        [sys.executable, str(ROOT_DIR / "scripts" / "build.py"), "--check"],
        cwd=str(ROOT_DIR),
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"Build drift detected!\n{res.stdout}\n{res.stderr}"


def test_manifest_and_pyproject_versions_match():
    """pyproject.toml, src/manifest.json, and extension/manifest.json versions must stay in sync."""
    pyproject = tomllib.loads((ROOT_DIR / "pyproject.toml").read_text(encoding="utf-8"))
    src_manifest = json.loads((SRC_DIR / "manifest.json").read_text(encoding="utf-8"))
    ext_manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))

    assert pyproject["project"]["version"] == src_manifest["version"]
    assert src_manifest["version"] == ext_manifest["version"]


def test_esbuild_sha256_verification():
    """scripts/build.py must verify cached esbuild SHA-256 and reject mismatched digests."""
    build_py = ROOT_DIR / "scripts" / "build.py"
    spec = importlib.util.spec_from_file_location("mustpaste_build_inv", build_py)
    mod = importlib.util.module_from_spec(spec)
    assert spec is not None and spec.loader is not None
    spec.loader.exec_module(mod)

    esbuild_bin = mod.ensure_esbuild()
    assert esbuild_bin.exists()

    with pytest.raises(RuntimeError, match="SHA-256 verification failed"):
        mod.verify_sha256(b"tampered-binary", "0" * 64, "test-binary")


def _strip_js_comments(source: str) -> str:
    source = re.sub(r"/\*[\s\S]*?\*/", "", source)
    return re.sub(r"//[^\n]*", "", source)


def test_static_security_invariants():
    """Enforce key architectural & security invariants statically across src/ and extension/."""
    # 1. Zero dynamic .call( in src/content/main/*.js outside primitives.js bootstrap
    for js_file in (SRC_DIR / "content" / "main").glob("*.js"):
        if js_file.name == "primitives.js":
            continue
        code = _strip_js_comments(js_file.read_text(encoding="utf-8"))
        assert ".call(" not in code, f"Unexpected dynamic .call( in {js_file.name}"
        assert "Symbol.for" not in code, f"Global Symbol.for forbidden in {js_file.name}"

    # 2. Zero window.postMessage or non-empty .innerHTML = anywhere in src/
    non_empty_innerhtml = re.compile(r"\.innerHTML\s*=\s*(?!''|\"\")\S")
    for js_file in SRC_DIR.rglob("*.js"):
        code = _strip_js_comments(js_file.read_text(encoding="utf-8"))
        assert "postMessage(" not in code or js_file.name == "primitives.js", (
            f"Unexpected postMessage in {js_file.relative_to(ROOT_DIR)}"
        )
        assert not non_empty_innerhtml.search(code), (
            f"Non-empty .innerHTML assignment in {js_file.relative_to(ROOT_DIR)}"
        )

    # 3. No production test backdoors leaked into extension/background.js
    bg_bundle = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    assert "MustPasteRules" not in bg_bundle
    assert "MustPasteMigrations" not in bg_bundle

    # 4. Zero GEMINI.md files leaked into extension/
    leaked_docs = list(EXT_DIR.rglob("GEMINI.md"))
    assert leaked_docs == [], f"Documentation files leaked into extension/: {leaked_docs}"

    # 5. Zero static content_scripts in manifest.json (strict opt-in zero-injection)
    manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert "content_scripts" not in manifest

    # 6. Zero DOM-attribute nonce channel (data-mp-k) anywhere in src/
    for js_file in SRC_DIR.rglob("*.js"):
        code = _strip_js_comments(js_file.read_text(encoding="utf-8"))
        assert "data-mp-k" not in code, f"DOM-attribute nonce leaked back into {js_file.relative_to(ROOT_DIR)}"

    # 7. Zero chrome.storage access in renderer ISOLATED bridge (TRUSTED_CONTEXTS isolation)
    for js_file in (SRC_DIR / "content" / "bridge").rglob("*.js"):
        code = _strip_js_comments(js_file.read_text(encoding="utf-8"))
        assert "chrome.storage" not in code, (
            f"Renderer bridge script must not access chrome.storage: {js_file.relative_to(ROOT_DIR)}"
        )

    # 8. Core open-source engineering docs & CI workflow present
    for rel in ("README.md", "SECURITY.md", "CONTRIBUTING.md", "CHANGELOG.md", ".github/workflows/ci.yml"):
        assert (ROOT_DIR / rel).is_file(), f"Expected repository file missing: {rel}"


def test_ruff_lint_clean():
    """All Python files under scripts/, tests/, and test-suite/ must pass ruff lint cleanly."""
    res = subprocess.run(
        [sys.executable, "-m", "ruff", "check", "scripts", "tests", "test-suite"],
        cwd=str(ROOT_DIR),
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"ruff check failed:\n{res.stdout}\n{res.stderr}"
