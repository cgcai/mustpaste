# `tests/` — Testing Strategy & Agent Ground Rules

MustPaste uses a balanced, multi-layer automated test pyramid powered by `pytest` + Playwright bundled Chromium (`uv run pytest -v`).

## Test Suite Layout
- `test_unit_js.py` — Fast (<1s) pure JS unit tests bundling `src/shared/*`, `rule-query.js`, and `text-utils.js` via `esbuild` into a single headless blank page.
- `test_repo_invariants.py` — Build-drift check (`scripts/build.py --check`), version sync (`pyproject.toml` == `manifest.json`), `esbuild` SHA-256 verification, static security invariants, and `ruff` lint check.
- `test_baseline_blocks.py` — Proves all 29 traps (`T01`–`T24b`) genuinely block real paste without MustPaste.
- `test_mustpaste_unblocks.py` — Proves MustPaste defeats all 29 traps when opted in.
- `test_adversarial_traps.py` — Proves 29 advanced adversarial traps (`A01`–`A29`) block in baseline Chromium and are defeated by MustPaste.
- `test_no_regressions.py` — Proves normal typing, shortcuts, phone formatters, form events, cursor paste, and non-form paste remain intact.
- `test_opt_in_zero_injection.py` — Proves zero script registration on default install and true zero JS/CSS injection on non-matching hosts (`127.0.0.2`).
- `test_popup_and_settings.py` & `test_dashboard.py` — End-to-end UI, collision detection, keyboard UX, and CRUD flows.
- `test_sec_content_main.py`, `test_sec_bridge_router.py`, `test_sec_import_patterns.py`, `test_sec_cross_origin_campaign.py` — Isolated security hardening, banking/cross-origin isolation, & storage concurrency suites.
- `test_upgrade_preservation.py` — v0/v1→v2 migrations, rolling backups, `chrome.storage.sync` recovery, and Export/Import.

## Ground Rules for Agents
1. **Always use Playwright's bundled Chromium (`channel="chromium"`, headless persistent context).** Never switch to branded Chrome (which removed `--load-extension`).
2. **Always test the production minified build (`extension/`).** Run `uv run python scripts/build.py` before running `pytest`.
3. **Prefer Playwright web-first assertions (`expect(locator).to_have_value(...)`, `to_have_text(...)`, `to_be_visible()`) over `wait_for_timeout(...)`.** Only use short settle waits (`wait_ms=150`) for negative assertions (proving a trap stayed blocked or zero spoofed telemetry fired).
4. **Keep tests isolated and order-independent.** Clean up extension rules in `finally` blocks; never rely on another test's leftover storage state.
5. **No production test backdoors.** Add pure logic tests to `test_unit_js.py`, and trigger migrations in E2E tests via authorized extension-page RPC (`{ type: 'RUN_MIGRATIONS', reason }`) — opening `dashboard.html` *before* seeding legacy storage so its initial refresh does not race the seed.
6. **Keep Python lint-clean.** Run `uv run ruff check scripts tests test-suite` (also enforced inside `test_repo_invariants.py`).
