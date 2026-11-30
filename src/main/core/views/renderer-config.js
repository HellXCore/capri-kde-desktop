'use strict';

// What the overlay is told, as a pure projection of the state: the config without its secrets
// (only the names of the providers with a key), the resolved language and assistant, the window's
// floor gap, and what she can do right now in the renderer's vocabulary. The session facts it
// reads are mirrored by the composition root before the snapshot is sent.

const { rendererCaps } = require('../availability');

/** @typedef {import('../config').Config} Config */
/** @typedef {import('../availability').Availability} Availability */

/**
 * The session facts this projection reads.
 * @typedef {Object} RendererSession
 * @property {string} platform
 * @property {string} lang          the resolved language
 * @property {string} langSetting   'auto' or a language
 * @property {number} floorGap
 * @property {{ id: string }} assistant
 * @property {Availability} features
 */

/**
 * @param {{ config: Config, session: RendererSession }} state
 * @returns {Record<string, any>}
 */
function viewRendererConfig(state) {
  const { apiKeys, ...cfg } = state.config; // the keys stay in main: the overlay only learns which are set
  const s = state.session;
  return {
    ...cfg,
    platform: s.platform,
    keys: Object.keys(apiKeys || {}),
    assistant: s.assistant.id,
    lang: s.lang,
    langSetting: s.langSetting,
    floorGap: s.floorGap,
    caps: rendererCaps(s.features),
  };
}

module.exports = { viewRendererConfig };