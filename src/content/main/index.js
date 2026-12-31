import { captureNatives } from './natives.js';
import { createBridgeChannel } from './bridge-channel.js';
import { createTargetResolver } from './target-resolver.js';
import { createListenerTracker } from './listener-tracker.js';
import { installPrototypeGuards } from './prototype-guards.js';
import { createKeyboardGuard, createShortcutMatchers, isModifierKey } from './keyboard-guard.js';
import { createReversionGuard } from './reversion-fallback.js';
import { installPasteGuards } from './paste-guard.js';

// H4 Security Fix: No global window sentinel (prevents pre-spoofing & fingerprinting).
// Dynamic re-injection deduplication is enforced atomically in the ISOLATED world by script-registrar.js.
const natives = captureNatives();

// SEC-01 Fix: Never install prototype wrappers or listeners inside opaque sandboxed
// (<iframe sandbox> without allow-same-origin, CSP: sandbox) or data: documents.
if (!natives.isOpaqueRestrictedFrame) {
  const state = { enabled: true };
  const guardState = {
    handshakeOpen: true,
    pasteWindowUntil: 0,
    pasteTarget: null,
    pasteWasSensitive: false,
    lastPastedFirstChar: '',
    inSyntheticCeInsert: false,
    inModifierKeydown: false,
    inEditableFocus: false,
    inRightClick: false,
    getProtectedClipboardTarget: () => null,
    getModifierHoldingTarget: () => null,
  };

  let onMainDisabled = () => {};
  let reattachWindowListeners = () => {};
  let reportUnblockedFn = () => {};
  const reportUnblocked = (technique, target) => reportUnblockedFn(technique, target);

  const targetResolver = createTargetResolver(natives);
  const listenerTracker = createListenerTracker(natives);
  const matchers = createShortcutMatchers(natives);

  // Install prototype guards BEFORE opening bridge handshake so pre-registered page
  // listeners during live-tab dynamic injection cannot read InputEvent.data or block propagation.
  installPrototypeGuards({
    natives,
    state,
    guardState,
    targetResolver,
    isPasteShortcut: matchers.isPasteShortcut,
    reportUnblocked,
    reattachWindowListeners: () => reattachWindowListeners(),
  });

  const bridge = createBridgeChannel(natives, state, guardState, () => {
    onMainDisabled();
  });
  reportUnblockedFn = bridge.reportUnblocked;
  const reattachBridgeListeners = bridge.reattachBridgeListeners;

  const keyboardGuard = createKeyboardGuard({
    natives,
    state,
    guardState,
    targetResolver,
    listenerTracker,
    matchers,
    reportUnblocked,
  });

  const reversionGuard = createReversionGuard({
    natives,
    state,
    guardState,
    targetResolver,
    isPasteShortcut: matchers.isPasteShortcut,
    isModifierKey,
    reportUnblocked,
  });

  const pasteGuard = installPasteGuards({
    natives,
    state,
    guardState,
    targetResolver,
    listenerTracker,
    keyboardGuard,
    reversionGuard,
    reportUnblocked,
  });

  onMainDisabled = () => {
    guardState.pasteWindowUntil = 0;
    guardState.pasteTarget = null;
    guardState.pasteWasSensitive = false;
    guardState.lastPastedFirstChar = '';
    guardState.inModifierKeydown = false;
    guardState.inEditableFocus = false;
    guardState.inRightClick = false;
    reversionGuard.cancelAll();
  };

  reattachWindowListeners = () => {
    reattachBridgeListeners();
    keyboardGuard.reattachWindowListeners();
    pasteGuard.reattachWindowListeners();
  };
}
