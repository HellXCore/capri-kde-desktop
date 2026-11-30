'use strict';

// The tray menu as plain data: a pure projection of the state and the label dictionaries. Every
// interactive item names an action and its fixed arguments; the Electron adapter binds the names
// to real handlers, so nothing here touches the app, the config repository or the clock. The menu
// key lists exactly the inputs the projection reads: the adapter rebuilds only when it changes.

/** @typedef {import('../config').Config} Config */
/** @typedef {import('../availability').Availability} Availability */

/**
 * One language's tray labels: strings, a few templates (functions), the stage and language names.
 * The dictionaries are data (labels.js); only the shape the views read is said here.
 * @typedef {Record<string, any>} Labels
 */
/** @typedef {Record<string, Labels>} Dictionary */
/** @typedef {{ id: number, width: number, height: number }} Screen */
/** @typedef {{ id: string, name: string }} Assistant */
/** @typedef {{ id: string, label: string }} Provider */
/** @typedef {{ id: string, at: number, text: string }} Reminder */

/**
 * The dictionaries and the lists the menu offers, handed in by the composition root.
 * @typedef {Object} TrayDicts
 * @property {Dictionary} tray
 * @property {string[]} langs
 * @property {Provider[]} providers
 * @property {Assistant[]} assistants
 * @property {string[]} claudeModes
 */

/**
 * The session facts the menu reads, mirrored into the store by the composition root.
 * @typedef {Object} TraySession
 * @property {string} lang            the language she speaks now
 * @property {string} autoLang        what 'auto' gives
 * @property {string} langSetting     'auto' or a language
 * @property {number} port
 * @property {string} home
 * @property {Assistant} assistant    the one she watches
 * @property {boolean} hooksInstalled
 * @property {boolean} autostart
 * @property {string|null} chatModel  the model picked
 * @property {Screen[]} displays
 * @property {number} displayId
 * @property {Availability} features
 */

/**
 * @typedef {Object} TrayUi
 * @property {string[]|null} chatModels
 * @property {string|null} chatError
 * @property {string|null} updateOffered
 * @property {{ at: number, account: { name?: string, signin?: string }|null, free: string[] }} cloud
 */

/**
 * @typedef {Object} TrayState
 * @property {Config} config
 * @property {TraySession} session
 * @property {TrayUi} ui
 */

/**
 * One menu item as data: what Electron's template takes, plus the action the adapter binds.
 * @typedef {Object} MenuItem
 * @property {string} [label]
 * @property {string} [type]
 * @property {boolean} [checked]
 * @property {boolean} [enabled]
 * @property {string} [accelerator]
 * @property {MenuItem[]} [submenu]
 * @property {string} [action]
 * @property {Record<string, any>} [args]
 */

const STAGES = [0, 100, 300, 550, 850]; // bond xp thresholds, the stages bond.js counts

/** @type {(label: string, action: string, args?: Record<string, any>) => MenuItem} */
const item = (label, action, args) => ({ label, action, ...(args && { args }) });
/** @type {(label: string, checked: boolean, action: string, args?: Record<string, any>) => MenuItem} */
const radio = (label, checked, action, args) => ({ label, type: 'radio', checked, action, ...(args && { args }) });
/** @type {(label: string, checked: boolean, key: string) => MenuItem} */
const toggle = (label, checked, key) => ({ label, type: 'checkbox', checked, action: 'configChecked', args: { key } });
/** @type {(label: string, checked: boolean, p: Record<string, any>) => MenuItem} */
const patch = (label, checked, p) => radio(label, checked, 'config', { patch: p });

/**
 * @param {Config} cfg @param {TraySession} s @param {Labels} t @param {number} now
 * @returns {MenuItem}
 */
function remindersSection(cfg, s, t, now) {
  /** @param {number} at */
  const when = (at) => {
    const d = new Date(at);
    const sameDay = d.toDateString() === new Date(now).toDateString();
    return new Intl.DateTimeFormat(s.lang, sameDay
      ? { hour: '2-digit', minute: '2-digit' }
      : { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
  };
  /** @type {Reminder[]} */
  const reminders = [...(cfg.reminders || [])].sort((a, b) => a.at - b.at);
  return {
    label: t.reminders,
    submenu: reminders.length
      ? reminders.map((r) => ({
        label: `${when(r.at)} · ${(r.text || '…').slice(0, 50)}`,
        submenu: [item(t.cancelReminder, 'cancelReminder', { id: r.id })],
      }))
      : [{ label: t.noReminders, enabled: false }],
  };
}

/**
 * @param {Config} cfg @param {TraySession} s @param {Labels} t @returns {MenuItem}
 */
function screenSection(cfg, s, t) {
  return {
    label: t.screen,
    enabled: s.displays.length > 1,
    submenu: [
      ...s.displays.map((d, i) => radio(`${i + 1} — ${d.width}×${d.height}`, d.id === s.displayId, 'goScreen', { id: d.id })),
      { type: 'separator' },
      toggle(t.follow, cfg.follow !== false, 'follow'),
    ],
  };
}

/**
 * @param {Config} cfg @param {TraySession} s @param {TrayUi} ui @param {Labels} t
 * @param {TrayDicts} dicts @returns {MenuItem}
 */
function modelSection(cfg, s, ui, t, dicts) {
  const { chatModels, chatError, cloud } = ui;
  return {
    label: t.chatModel,
    submenu: [
      item(t.aiSetup, 'command', { name: 'setupChat' }),
      { type: 'separator' },
      ...dicts.providers.map((p) => radio(p.label, cfg.provider === p.id, 'provider', { id: p.id })),
      { type: 'separator' },
      ...(chatModels?.length
        ? chatModels.map((name) => radio(
          cloud.free.includes(name) ? `${name} · ${t.cloudFree}` : name,
          name === s.chatModel, 'config', { patch: { chatModel: name } }))
        : [{ label: (chatError || t.noOllama).slice(0, 80), enabled: false }]),
      ...(cfg.provider === 'ollama' && chatModels ? [
        ...cloud.free.filter((name) => !chatModels.includes(name))
          .map((name) => radio(`${name} · ${t.cloudFree}`, false, 'fetchModel', { name })),
        ...(cloud.account?.signin ? [item(t.cloudSignin, 'ollamaSignin')] : []),
      ] : []),
      { type: 'separator' },
      ...(cfg.provider === 'claude' ? [
        item(`Claude Code: ${cfg.claudeCwd || s.home}`, 'claudeFolder'),
        {
          label: 'Claude Code permissions',
          submenu: dicts.claudeModes.map((mode) => patch(mode, cfg.claudeMode === mode, { claudeMode: mode })),
        },
      ] : []),
      item(t.forget, 'forget'),
      item(t.apiKey, 'command', { name: 'setupKey' }),
    ],
  };
}

/**
 * @param {Config} cfg @param {TraySession} s @param {Labels} t @param {TrayDicts} dicts
 * @returns {MenuItem}
 */
function watchSection(cfg, s, t, dicts) {
  return {
    label: t.watch,
    submenu: [
      ...dicts.assistants.map((a) => radio(a.name, cfg.claude && s.assistant.id === a.id, 'assistant', { id: a.id })),
      radio(t.watchNone, !cfg.claude, 'config', { patch: { claude: false } }),
    ],
  };
}

/**
 * @param {TraySession} s @param {Labels} t @param {TrayDicts} dicts @returns {MenuItem}
 */
function langSection(s, t, dicts) {
  const options = [
    [t.auto(t.langNames[s.autoLang]), 'auto'],
    ...dicts.langs.map((code) => [dicts.tray[code].name, code]),
  ];
  return { label: t.lang, submenu: options.map(([label, code]) => patch(label, s.langSetting === code, { lang: code })) };
}

/**
 * The whole menu, as data. `now` is the clock the reminder labels are formatted against (injected).
 * @param {TrayState} state @param {TrayDicts} dicts @param {number} now @returns {MenuItem[]}
 */
function viewTray(state, dicts, now) {
  const cfg = state.config;
  const s = state.session;
  const ui = state.ui;
  const f = s.features;
  const raw = dicts.tray[s.lang] || dicts.tray.en;
  const watched = s.assistant;
  // the menu's labels, with Claude Code swapped for the assistant she watches, as the menu does
  /** @type {Labels} */
  const t = Object.fromEntries(Object.entries(raw).map(([key, value]) =>
    [key, typeof value === 'string' && watched.id !== 'claude' ? value.replaceAll('Claude Code', watched.name) : value]));
  const xp = cfg.bond?.xp || 0;
  const stage = STAGES.filter((at) => xp >= at).length - 1;
  const initiative = ['quiet', 'active'].includes(cfg.initiative) ? cfg.initiative : 'normal';

  return [
    { label: t.online(s.port), enabled: false },
    { label: t.sync(Math.min(100, Math.floor(xp / 10)), t.stages[stage]), enabled: false },
    { type: 'separator' },
    item(t.teleport, 'command', { name: 'teleport' }),
    item(t.satellite, 'command', { name: 'satellite' }),
    item(t.demo, 'demo'),
    item(t.help, 'command', { name: 'welcome' }),
    ...(cfg.claude ? [item(t.report, 'command', { name: 'report' })] : []),
    item(t.talk, 'command', { name: 'chat' }),
    item(t.lookNow, 'command', { name: 'look' }),
    remindersSection(cfg, s, t, now),
    item(t.custom, 'command', { name: 'customize' }),
    { label: cfg.visible ? t.hide : t.show, accelerator: 'Ctrl+Alt+C', action: 'toggleVisible' },
    ...(ui.updateOffered ? [item(t.updateAvailable(ui.updateOffered), 'settings', { section: 'about' })] : []),
    item(t.settings, 'settings'),
    { type: 'separator' },
    {
      label: t.size,
      submenu: [[t.small, 0.45], [t.medium, 0.6], [t.large, 0.8]]
        .map(([label, scale]) => patch(label, Math.abs(cfg.scale - scale) < 0.01, { scale })),
    },
    { label: t.sound, submenu: [toggle(t.mute, cfg.muted, 'muted'), { type: 'separator' }, item(t.soundsDir, 'soundsDir')] },
    screenSection(cfg, s, t),
    modelSection(cfg, s, ui, t, dicts),
    toggle(t.wander, cfg.wander, 'wander'),
    {
      label: f.windowTracking ? t.possess : `${t.possess} (${t.unavailable})`,
      enabled: f.windowTracking, type: 'checkbox', checked: f.windowTracking && cfg.possess,
      action: 'configChecked', args: { key: 'possess' },
    },
    toggle(t.jealous, cfg.jealous !== false, 'jealous'),
    toggle(t.pcReact, cfg.pcReact !== false, 'pcReact'),
    { label: t.lookAuto, type: 'checkbox', checked: Boolean(cfg.watchScreen), action: 'watchScreen' },
    {
      label: t.rest,
      submenu: [['corner', t.restCorner], ['taskbar', t.restTaskbar]]
        .map(([rest, label]) => patch(label, cfg.rest === rest, { rest })),
    },
    watchSection(cfg, s, t, dicts),
    {
      label: t.initiative,
      submenu: [['quiet', t.initiativeQuiet], ['normal', t.initiativeNormal], ['active', t.initiativeActive]]
        .map(([value, label]) => patch(label, initiative === value, { initiative: value })),
    },
    {
      label: t.motion,
      submenu: [['auto', t.motionAuto], ['full', t.motionFull], ['reduced', t.motionReduced]]
        .map(([motion, label]) => patch(label, cfg.motion === motion, { motion, motionAsked: true })),
    },
    {
      label: t.display,
      submenu: [['auto', t.displayAuto], ['gl', t.displayGl], ['software', t.displaySoftware]]
        .map(([render, label]) => radio(label, cfg.render === render, 'render', { value: render })),
    },
    langSection(s, t, dicts),
    {
      label: f.autostart ? t.startup : `${t.startup} (${t.unavailable})`,
      type: 'checkbox', enabled: f.autostart, checked: f.autostart && s.autostart, action: 'autostart',
    },
    ...(cfg.claude ? [
      { type: 'separator' },
      s.hooksInstalled ? { label: t.hooksOn, enabled: false } : item(t.hooksOff, 'hooks', { op: 'install' }),
      ...(s.hooksInstalled ? [item(t.hooksRemove, 'hooks', { op: 'uninstall' })] : []),
    ] : []),
    { type: 'separator' },
    item(t.quit, 'quit'),
  ];
}

/**
 * Everything the projection reads, in one comparable value. The dictionaries are constant for the
 * process; the reminder labels' day boundary refreshes on the next menu-affecting change, as before.
 * @param {TrayState} state @returns {string}
 */
function selectMenuKey(state) {
  const cfg = state.config;
  const s = state.session;
  const ui = state.ui;
  /** @type {Reminder[]} */
  const reminders = cfg.reminders || [];
  return JSON.stringify([
    s.lang, s.autoLang, s.langSetting, s.assistant, s.hooksInstalled, s.autostart,
    s.displays, s.displayId, s.chatModel, s.features, s.port, s.home,
    cfg.visible, cfg.scale, cfg.muted, cfg.wander, cfg.possess, cfg.jealous,
    cfg.pcReact, cfg.watchScreen, cfg.rest, cfg.claude, cfg.initiative, cfg.motion,
    cfg.render, cfg.follow, cfg.provider, cfg.claudeCwd, cfg.claudeMode,
    reminders.map((r) => [r.id, r.at, r.text]),
    cfg.bond?.xp ?? 0,
    ui.chatModels, ui.chatError, ui.cloud?.free ?? [], ui.cloud?.account?.signin ?? null,
    ui.updateOffered,
  ]);
}

module.exports = { viewTray, selectMenuKey };