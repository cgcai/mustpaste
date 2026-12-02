/**
 * Shared JSDoc domain typedefs for IDE & checkJs static type checking.
 * Emits zero runtime code when bundled.
 */

/**
 * @typedef {Object} RuleRecord
 * @property {string} id
 * @property {string} pattern
 * @property {boolean} enabled
 * @property {string} note
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {number} neutralizedCount
 * @property {number} matchCount
 * @property {number | null} lastMatchedAt
 * @property {number | null} lastNeutralizedAt
 */

/**
 * @typedef {Object} StorageSettings
 * @property {boolean} globalEnabled
 * @property {RuleRecord[]} rules
 */

/**
 * @typedef {Object} TabEvent
 * @property {string} technique
 * @property {string} tag
 * @property {number} ts
 */

/**
 * @typedef {Object} TabState
 * @property {string} url
 * @property {string} origin
 * @property {number} count
 * @property {TabEvent[]} events
 */

export {};
