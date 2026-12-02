# MustPaste — Root Architecture & Agent Ground Rules

MustPaste is an **opt-in** Manifest V3 Chrome extension that defeats web-form paste blocking (`Ctrl+V`, `Cmd+V`, `Ctrl+Shift+V`, `Shift+Insert`, right-click Paste) only on URLs matching user-configured rules.

## Architectural Goals
- **True Opt-In Zero-Injection Default:** No static `content_scripts` in `src/manifest.json` and zero default rules. Non-matching sites receive **zero JS and zero CSS**.
- **Clean Modular Source → Reproducible Production Bundle:** All human/agent-edited code lives in ES modules under `src/`. `scripts/build.py` compiles and minifies `src/` into git-tracked `extension/` using a pinned SHA-256 standalone `esbuild` binary (zero Node.js required).
- **Defense-in-Depth for Sensitive Websites:** Because MustPaste injects into banking, auth, and enterprise forms, every trust boundary (`MAIN` ↔ `ISOLATED` ↔ Background ↔ Extension UI) is explicitly hardened against XSS, prototype tampering, privilege escalation, and secret leakage.
- **Update-Safe User Data Preservation:** Monotonic non-destructive storage migrations (`schemaVersion: 2`), rolling backups (`storageBackups`), chunked `chrome.storage.sync` mirror, and JSON Export/Import.

## Repository Map
- `src/shared/` — Pure domain logic (patterns, rule model, URL utils, tag sanitizer, constants, JSDoc types).
- `src/content/` — `MAIN`-world paste-protection engine + `ISOLATED`-world config/telemetry bridge (see `src/content/GEMINI.md`).
- `src/background/` — MV3 service worker: serialized stores, dynamic script registrar, 4 focused services, `Map`-based router (see `src/background/GEMINI.md`).
- `src/ui/` — Site-scoped Popup & full-page Rules Dashboard (see `src/ui/GEMINI.md`).
- `extension/` — Built minified output tracked in git so Chrome can load it out-of-the-box.
- `scripts/build.py` — Zero-Node build & `--check` drift-verification script with pinned SHA-256 `esbuild` digests.
- `tests/` & `test-suite/` — Pure JS unit tests, repo invariant checks, security hardening tests, and 29-trap Chromium E2E suite (see `tests/GEMINI.md`).

## Ground Rules for Agents
1. **Never edit `extension/` directly.** Edit `src/`, then run `uv run python scripts/build.py`. Always verify zero drift with `uv run python scripts/build.py --check`.
2. **Never add static `content_scripts` to `src/manifest.json`.** Script injection must remain strictly dynamic via `chrome.scripting`.
3. **Keep toolchain Node-free.** Use Python + `uv` (`pyproject.toml`) and the pinned `esbuild` binary in `scripts/build.py`. If upgrading `ESBUILD_VERSION`, update all 6 platform `tgz_sha256` and `bin_sha256` checksums.
4. **Keep versions in sync.** `pyproject.toml` `[project].version` must match `src/manifest.json` `"version"`.
5. **No production test globals.** Never attach `self.MustPaste*` or `window[Symbol.for(...)]` backdoors in production bundles.
6. **Never weaken security or invariant tests** in `tests/test_repo_invariants.py` or `tests/test_sec_*.py` to make a change pass.
7. **Required pre-commit verification:**
   ```bash
   uv run python scripts/build.py
   uv run python scripts/build.py --check
   uv run ruff check scripts tests test-suite
   uv run pytest -v
   ```
