import { captureNatives } from './natives.js';
import { createBridgeChannel } from './bridge-channel.js';
import { createTargetResolver } from './target-resolver.js';
import { createListenerTracker } from './listener-tracker.js';
import { installPrototypeGuards } from './prototype-guards.js';
import { createKeyboardGuard, isModifierKey, isPasteShortcut } from './keyboard-guard.js';
import { createReversionGuard } from './reversion-fallback.js';
import { installPasteGuards } from './paste-guard.js';

const SENTINEL = Symbol.for('mustpaste.installed.v1');

if (!window[SENTINEL]) {
  try {
    Object.defineProperty(window, SENTINEL, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false,
    });
  } catch (_) {
    window[SENTINEL] = true;
  }

  const natives = captureNatives();
  const state = { enabled: true };
  const { reportUnblocked } = createBridgeChannel(natives, state);
  const targetResolver = createTargetResolver(natives);
  const listenerTracker = createListenerTracker(natives);

  installPrototypeGuards({
    natives,
    state,
    targetResolver,
    isPasteShortcut,
    reportUnblocked,
  });

  const keyboardGuard = createKeyboardGuard({
    natives,
    state,
    targetResolver,
    listenerTracker,
    reportUnblocked,
  });

  const reversionGuard = createReversionGuard({
    natives,
    state,
    isPasteShortcut,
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
}
