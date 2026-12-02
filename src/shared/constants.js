export const SCHEMA_VERSION = 2;

export const SCRIPT_IDS = Object.freeze({
  MAIN: 'mustpaste-main',
  BRIDGE: 'mustpaste-bridge',
});

export const BRIDGE_SOURCE = Object.freeze({
  MAIN: 'mustpaste-main',
  BRIDGE: 'mustpaste-bridge',
});

export const BRIDGE_MSG = Object.freeze({
  SET_CONFIG: 'SET_CONFIG',
  PASTE_UNBLOCKED: 'PASTE_UNBLOCKED',
});

export const MSG = Object.freeze({
  FRAME_READY: 'FRAME_READY',
  GET_EFFECTIVE_STATE: 'GET_EFFECTIVE_STATE',
  PASTE_UNBLOCKED: 'PASTE_UNBLOCKED',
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
