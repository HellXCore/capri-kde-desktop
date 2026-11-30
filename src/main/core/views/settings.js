'use strict';

// What her settings window shows, built from the config and what main knows. Pure (no Electron,
// no label dictionaries of its own): the caller gathers the facts and hands the dictionaries in,
// so every row can be tested without an app. A row that can be changed has a `control` saying how
// (select, toggle, range, key, url) and which key of settings-patch.js it sends; main checks what
// comes back. Keys are never in here: only whether one is saved.

/** @typedef {import('../config').Config} Config */

/**
 * One language's labels (tray or settings): strings and a few templates. The dictionaries are
 * data (labels.js); only the shape the view reads is said here.
 * @typedef {Record<string, any>} Labels
 */
/** @typedef {Record<string, Labels>} Dictionary */
/** @typedef {{ id: string, name: string }} Assistant */
/** @typedef {{ id: string, label: string, keyed?: boolean }} Provider */
/** @typedef {{ id: number, width: number, height: number }} Screen */
/** @typedef {{ version: string, platform: string, arch: string, electron: string, session: string|null }} About */

/**
 * One row of a section: what it shows, and how it can be changed. A read-only row has no control;
 * a control-only row (the updater's) has no value of its own — the control draws it. The control's
 * fields depend on its type; the window reads the ones it knows.
 * @typedef {Object} Row
 * @property {string} id
 * @property {string} label
 * @property {string} [value]
 * @property {Record<string, any>} [control]
 */

/**
 * The dictionaries and the scale steps, handed in by the caller.
 * @typedef {Object} SettingsDicts
 * @property {Dictionary} tray
 * @property {Dictionary} settings
 * @property {string[]} langs
 * @property {number[]} scales
 */

/**
 * What the caller knows. Everything but the config and the resolved language may be absent:
 * the view says "none" / "not available" for what it was not told.
 * @typedef {Object} SettingsFacts
 * @property {Config} [cfg]                  the config, without its keys
 * @property {string} lang                   the language she speaks now
 * @property {string} langSetting            'auto' or a language
 * @property {string} autoLang             what 'auto' gives
 * @property {Assistant|null} [assistant]    the one she watches, or null
 * @property {Assistant[]} [assistants]
 * @property {boolean} [hooksInstalled]
 * @property {string} [provider]             the label of who answers her chat
 * @property {Provider[]} [providers]
 * @property {string|null} [model]           the model picked
 * @property {string[]|null} [models]        the provider's models, null when none reached
 * @property {Record<string, boolean>} [keys]     providers with a key saved
 * @property {Record<string, boolean>} [envKeys]  the same, set by the environment
 * @property {Record<string, boolean>} [features]
 * @property {boolean} [autostart]
 * @property {{ index: number, count: number, width: number, height: number }} [screen]
 * @property {Screen[]} [screens]
 * @property {string} [renderNow]            the display mode she was started with
 * @property {About} [about]
 * @property {Record<string, any>} [updates] the updater's view, or nothing
 */

const SECTIONS = ['general', 'behavior', 'ai', 'about'];
/** @type {Record<string, string>} */
const OS_NAMES = { linux: 'Linux' };

/**
 * @param {Labels} t @param {number} scale @returns {string}
 */
function sizeLabel(t, scale) {
  const named = [[t.small, 0.45], [t.medium, 0.6], [t.large, 0.8]].find(([, s]) => Math.abs(scale - s) < 0.01);
  return named ? named[0] : `${Math.round((Number(scale) || 0) * 100)} %`;
}

/**
 * @param {any[][]} pairs @param {any} value @param {any} fallback @returns {any}
 */
function pick(pairs, value, fallback) {
  return (pairs.find(([v]) => v === value) || [null, fallback])[1];
}

// a select from [value, label] pairs; `value` the one set now
/**
 * @param {string} key @param {any[][]} pairs @param {any} value @returns {Record<string, any>}
 */
function select(key, pairs, value) {
  return { type: 'select', key, value, options: pairs.map(([v, label]) => ({ value: v, label })) };
}

/**
 * @param {SettingsFacts} facts
 * @param {SettingsDicts} dicts
 */
function settingsView(facts, dicts) {
  const { tray: TRAY, settings: SETTINGS, langs: LANGS, scales: SCALES } = dicts;
  const features = /** @type {Record<string, boolean>} */ (facts.features || {});
  const about = /** @type {About} */ (facts.about || {});
  const { apiKeys: _never, ...cfg } = /** @type {Config} */ (facts.cfg || {}); // keys never reach the window, even if passed
  const lang = LANGS.includes(facts.lang) ? facts.lang : 'en';
  const s = SETTINGS[lang];
  const watched = facts.assistant;
  // the menu's labels, with Claude Code swapped for the assistant she watches, as the menu does
  /** @type {Labels} */
  const t = Object.fromEntries(Object.entries(TRAY[lang]).map(([key, value]) =>
    [key, typeof value === 'string' && watched && watched.id !== 'claude' ? value.replaceAll('Claude Code', watched.name) : value]));
  /** @type {(value: any) => string} */
  const onOff = (value) => (value ? s.on : s.off);
  /** @type {(feature: string, value: any) => any} */
  const unavailable = (feature, value) => (features[feature] ? value : t.unavailable);
  /** @type {(key: string, value: any, extra?: Record<string, any>) => Record<string, any>} */
  const toggle = (key, value, extra = {}) => ({ type: 'toggle', key, value: Boolean(value), ...extra });
  /** @type {(reason: string) => Record<string, any>} */
  const off = (reason) => ({ disabled: true, reason });

  const langSetting = facts.langSetting === 'auto' || !LANGS.includes(facts.langSetting) ? 'auto' : facts.langSetting;
  const autoLabel = t.auto(t.langNames[facts.autoLang] || facts.autoLang || '');
  const langPairs = [['auto', autoLabel], ...LANGS.map((code) => [code, TRAY[code].name])];

  const scale = Number(cfg.scale) || 0.6;
  const scalePairs = [[0.45, t.small], [0.6, t.medium], [0.8, t.large]];
  const scaleNow = SCALES.find((v) => Math.abs(v - scale) < 0.01);
  if (scaleNow === undefined) scalePairs.push([scale, sizeLabel(t, scale)]); // set by hand: kept as it is
  const volume = Math.round((cfg.volume ?? 0.7) * 100);

  const sc = facts.screen;
  /** @type {Screen[]} */
  const screens = facts.screens || [];
  const current = sc && screens[sc.index];
  const renderPairs = [['auto', t.displayAuto], ['gl', t.displayGl], ['software', t.displaySoftware]];
  const render = cfg.render || 'auto';
  const motionPairs = [['auto', t.motionAuto], ['full', t.motionFull], ['reduced', t.motionReduced]];
  const restPairs = [['corner', t.restCorner], ['taskbar', t.restTaskbar]];
  const initiativePairs = [['quiet', t.initiativeQuiet], ['normal', t.initiativeNormal], ['active', t.initiativeActive]];
  const initiative = initiativePairs.some(([v]) => v === cfg.initiative) ? cfg.initiative : 'normal';

  /** @type {Provider[]} */
  const providers = facts.providers || [];
  /** @type {Assistant[]} */
  const assistants = facts.assistants || [];
  const providerNow = providers.find((p) => p.id === cfg.provider);
  const models = facts.models?.length ? facts.models : null;
  const hasKey = Boolean(facts.keys?.[cfg.provider]);
  const envKey = Boolean(facts.envKeys?.[cfg.provider]);

  /** @type {Record<string, Row[]>} */
  const rows = {
    general: [
      { id: 'lang', label: t.lang, value: pick(langPairs, langSetting, autoLabel), control: select('lang', langPairs, langSetting) },
      {
        id: 'autostart',
        label: t.startup,
        value: unavailable('autostart', onOff(facts.autostart)),
        control: toggle('autostart', features.autostart && facts.autostart, features.autostart ? {} : off(t.unavailable)),
      },
      { id: 'scale', label: t.size, value: sizeLabel(t, scale), control: select('scale', scalePairs, scaleNow ?? scale) },
      { id: 'muted', label: t.mute, value: onOff(cfg.muted), control: toggle('muted', cfg.muted) },
      { id: 'volume', label: s.volume, value: `${volume} %`, control: { type: 'range', key: 'volume', value: volume, min: 0, max: 100, step: 5 } },
      {
        id: 'screen',
        label: t.screen,
        value: sc ? `${sc.index + 1} / ${sc.count} — ${sc.width}×${sc.height}` : s.none,
        control: current
          ? {
            ...select('displayId', screens.map((d, i) => [d.id, `${i + 1} — ${d.width}×${d.height}`]), current.id),
            ...(screens.length < 2 && off(s.oneScreen)),
          }
          : undefined,
      },
      { id: 'follow', label: t.follow, value: onOff(cfg.follow !== false), control: toggle('follow', cfg.follow !== false) },
      {
        id: 'render',
        label: t.display,
        value: pick(renderPairs, render, t.displayAuto),
        control: {
          ...select('render', renderPairs, render),
          // read only when she starts: said always, and when the one picked isn't the one running
          note: s.restartNote,
          restart: Boolean(facts.renderNow) && facts.renderNow !== render ? { label: s.restartNeeded, button: s.restartNow } : undefined,
        },
      },
    ],
    behavior: [
      { id: 'motion', label: t.motion, value: pick(motionPairs, cfg.motion, t.motionAuto), control: select('motion', motionPairs, cfg.motion || 'auto') },
      { id: 'rest', label: t.rest, value: pick(restPairs, cfg.rest, t.restCorner), control: select('rest', restPairs, cfg.rest || 'corner') },
      {
        id: 'initiative',
        label: t.initiative,
        value: pick(initiativePairs, initiative, t.initiativeNormal),
        control: { ...select('initiative', initiativePairs, initiative), note: s.initiativeNote },
      },
      { id: 'wander', label: t.wander, value: onOff(cfg.wander), control: toggle('wander', cfg.wander) },
      {
        id: 'possess',
        label: t.possess,
        value: unavailable('windowTracking', onOff(cfg.possess)),
        control: toggle('possess', features.windowTracking && cfg.possess, features.windowTracking ? {} : off(t.unavailable)),
      },
      { id: 'jealous', label: t.jealous, value: onOff(cfg.jealous !== false), control: toggle('jealous', cfg.jealous !== false) },
      { id: 'pcReact', label: t.pcReact, value: onOff(cfg.pcReact !== false), control: toggle('pcReact', cfg.pcReact !== false) },
      {
        id: 'watchScreen',
        label: t.lookAuto,
        value: onOff(Boolean(cfg.watchScreen)),
        control: toggle('watchScreen', cfg.watchScreen, cfg.lookAsked ? {} : { note: s.watchAsks }),
      },
    ],
    ai: [
      {
        id: 'assistant',
        label: t.watch,
        value: watched ? watched.name : t.watchNone,
        control: select('assistant', [...assistants.map((a) => [a.id, a.name]), ['none', t.watchNone]], watched ? watched.id : 'none'),
      },
      ...(watched ? [{ id: 'hooks', label: `${s.hooks} ${watched.name}`, value: onOff(facts.hooksInstalled) }] : []),
      {
        id: 'provider',
        label: s.provider,
        value: facts.provider || s.none,
        control: providers.length ? select('provider', providers.map((p) => [p.id, p.label]), cfg.provider) : undefined,
      },
      ...(providerNow?.keyed ? [{
        id: 'apiKey',
        label: s.key,
        value: hasKey ? s.keySet : s.keyNone,
        control: { type: 'key', provider: cfg.provider, has: hasKey, env: envKey, ...(!hasKey && !envKey && { note: s.keyNeeded }) },
      }] : []),
      ...(cfg.provider === 'custom' ? [{
        id: 'customUrl', label: s.url, value: cfg.customUrl || s.none, control: { type: 'url', key: 'customUrl', value: cfg.customUrl || '' },
      }] : []),
      {
        id: 'model',
        label: s.model,
        value: facts.model || s.none,
        control: models ? select('chatModel', models.map((m) => [m, m]), facts.model) : undefined,
      },
    ],
    about: [
      { id: 'version', label: s.version, value: about.version || s.none },
      ...(facts.updates ? [{ id: 'update', label: s.updates, control: { type: 'update', status: facts.updates } }] : []),
      {
        id: 'system',
        label: s.system,
        value: [OS_NAMES[about.platform] || about.platform, about.arch, about.session].filter(Boolean).join(' · ') || s.none,
      },
      { id: 'electron', label: s.electron, value: about.electron || s.none },
      { id: 'license', label: s.license, value: 'PolyForm Noncommercial 1.0.0' },
    ],
  };
  // plain data for IPC: no undefined left behind
  for (const list of Object.values(rows)) {
    for (const row of list) {
      if (!row.control) delete row.control;
      else if (row.control.restart === undefined) delete row.control.restart;
    }
  }

  // what the window says, in her language (plain strings)
  const text = Object.fromEntries([
    'saved', 'saveFailed', 'invalid', 'moving', 'asks', 'keyPlaceholder', 'keySave', 'keySaved', 'keyEmpty', 'keyFormat',
    'keyRejected', 'keyEnv', 'urlSave', 'urlInvalid', 'reset', 'resetTitle', 'resetWhat', 'resetKeeps', 'resetConfirm',
    'cancel', 'resetDone', 'menuNote',
    ...Object.keys(s).filter((key) => key.startsWith('upd')),
  ].map((key) => [key, s[key]]));

  return {
    lang,
    title: s.title,
    nav: s.nav,
    close: s.close,
    openMenu: s.openMenu,
    text,
    // the note on what's still only in her menu, with a button to open it: at the top of General
    sections: SECTIONS.map((id) => ({ id, title: s[id], fromMenu: id === 'general', rows: rows[id] })),
  };
}

module.exports = { settingsView, SECTIONS };