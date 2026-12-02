import { captureNatives } from './natives.js';
import { createBridgeChannel } from './bridge-channel.js';
import { createTargetResolver } from './target-resolver.js';
import { createListenerTracker } from './listener-tracker.js';
import { installPrototypeGuards } from './prototype-guards.js';
import { createKeyboardGuard, createShortcutMatchers, isModifierKey } from './keyboard-guard.js';
import { createReversionGuard } from './reversion-fallback.js';
import { installPasteGuards } from './paste-guard.js';

// H4 Security Fix: No global Symbol.for sentinel on window (prevents pre-spoofing & fingerprinting).
// Dynamic re-injection deduplication is enforced atomically in the ISOLATED world by script-registrar.js.
const natives = captureNatives();
const state = { enabled: true };
const { reportUnblocked } = createBridgeChannel(natives, state);
const targetResolver = createTargetResolver(natives);
const listenerTracker = createListenerTracker(natives);
const matchers = createShortcutMatchers(natives);

installPrototypeGuards({
  natives,
  state,
  targetResolver,
  isPasteShortcut: matchers.isPasteShortcut,
  reportUnblocked,
});

const keyboardGuard = createKeyboardGuard({
  natives,
  state,
  targetResolver,
  listenerTracker,
  matchers,
  reportUnblocked,
});

const reversionGuard = createReversionGuard({
  natives,
  state,
  isPasteShortcut: matchers.isPasteShortcut,
  isModifierKey,
  reportUnblocked,
});

installPasteGuards({
  natives,
  state,
  targetResolver,
  listenerTracker,
  keyboardGuard,
  reversionGuard,
  reportUnblocked,
});
