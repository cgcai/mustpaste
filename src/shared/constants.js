export const SCHEMA_VERSION = 2;

export const SCRIPT_IDS = Object.freeze({
  MAIN: 'mustpaste-main',
  BRIDGE: 'mustpaste-bridge',
});

export const HANDSHAKE_EVENT = '__mp_ch_init__';
export const HANDSHAKE_READY_EVENT = '__mp_ch_rdy__';

export const ALLOWED_TECHNIQUES = Object.freeze(
  new Set([
    'paste',
    'paste-event',
    'beforeinput-event',
    'textinput-event',
    'keydown-shortcut',
    'keypress-shortcut',
    'keyup-clear-guard',
    'modifier-trap',
    'rightclick-guard',
    'clipboard-wipe-guard',
    'contextmenu-event',
    'value-reversion-fallback',
    'contenteditable-fallback',
    'preventDefault-paste',
    'preventDefault-beforeinput',
    'preventDefault-textInput',
    'preventDefault-keydown',
    'preventDefault-keypress',
    'preventDefault-contextmenu',
    'preventDefault-mousedown',
    'returnValue-paste',
    'returnValue-beforeinput',
    'returnValue-textInput',
    'returnValue-keydown',
    'returnValue-keypress',
    'returnValue-contextmenu',
    'returnValue-mousedown',
  ])
);

export const LIMITS = Object.freeze({
  MAX_PATTERN_LENGTH: 512,
  MAX_NOTE_LENGTH: 200,
  MAX_RULES: 2000,
  MAX_TELEMETRY_PER_SEC: 20,
  MAX_IMPORT_FILE_BYTES: 2 * 1024 * 1024,
  MAX_EXTRA_FIELDS_BYTES: 1024,
  MAX_SYNC_ITEMS: 512,
});

export const TIMING = Object.freeze({
  REVERSION_CHECK_DELAY_MS: 60,
  REVERSION_CHECK_MID_MS: 180,
  REVERSION_CHECK_LONG_MS: 320,
  MODIFIER_SNAPSHOT_TTL_MS: 5000,
  PASTE_KEY_TTL_MS: 250,
  KEYUP_GUARD_TTL_MS: 800,
  BLOB_REVOKE_DELAY_MS: 1000,
});

export const MSG = Object.freeze({
  FRAME_READY: 'FRAME_READY',
  GET_EFFECTIVE_STATE: 'GET_EFFECTIVE_STATE',
  PASTE_UNBLOCKED: 'PASTE_UNBLOCKED',
  REFRESH_CONFIG: 'REFRESH_CONFIG',
  GET_POPUP_STATE: 'GET_POPUP_STATE',
  GET_DASHBOARD_STATE: 'GET_DASHBOARD_STATE',
  OPEN_DASHBOARD: 'OPEN_DASHBOARD',
  SET_GLOBAL_ENABLED: 'SET_GLOBAL_ENABLED',
  ADD_RULE: 'ADD_RULE',
  UPDATE_RULE: 'UPDATE_RULE',
  TOGGLE_RULE: 'TOGGLE_RULE',
  REMOVE_RULE: 'REMOVE_RULE',
  ENABLE_MATCHING_FOR_TAB: 'ENABLE_MATCHING_FOR_TAB',
  DISABLE_FOR_TAB: 'DISABLE_FOR_TAB',
  RESET_ALL_RULE_STATS: 'RESET_ALL_RULE_STATS',
  RESET_TAB_STATS: 'RESET_TAB_STATS',
  EXPORT_DATA: 'EXPORT_DATA',
  IMPORT_DATA: 'IMPORT_DATA',
  RUN_MIGRATIONS: 'RUN_MIGRATIONS',
});

export const STORAGE_KEYS = Object.freeze({
  SCHEMA_VERSION: 'schemaVersion',
  GLOBAL_ENABLED: 'globalEnabled',
  RULES: 'rules',
  BACKUPS: 'storageBackups',
  LAST_EXT_VERSION: 'lastExtensionVersion',
  MIGRATED_AT: 'migratedAt',
  TAB_STATES: 'tabStates',
  SYNC_META: 'sync_rules_meta',
  SYNC_CHUNK_PREFIX: 'sync_rules_',
});

export const MAX_EVENTS_PER_TAB = 30;
export const MAX_BACKUPS = 3;
