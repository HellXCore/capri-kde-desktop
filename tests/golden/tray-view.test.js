'use strict';

// The tray menu projection, pinned as a golden: the whole top level for the default state, and the
// matrix the menu must answer — Claude/Codex/none, one and two monitors, windows available or not
// (the agent ready or degraded), the providers and their models, language auto. The template is
// plain data (no functions), so it is compared as it is; the menu key must change exactly when the
// projection's inputs change, and never for a config write the menu does not show.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS } = require('../../src/main/core/config');
const { TRAY, LANGS } = require('../../src/main/labels');
const { ASSISTANTS } = require('../../src/main/assistants');
const llm = require('../../src/main/llm');
const { availability } = require('../../src/main/core/availability');
const { viewTray, selectMenuKey } = require('../../src/main/core/views/tray');

const DICTS = {
  tray: TRAY,
  langs: LANGS,
  providers: Object.entries(llm.PROVIDERS).map(([id, p]) => ({ id, label: p.label })),
  assistants: Object.entries(ASSISTANTS).map(([id, a]) => ({ id, name: a.name })),
  claudeModes: llm.CLAUDE_MODES,
};

const CAPS = {
  tier: 1, backend: 'kwin', windows: true, pointer: true,
  apps: { list: true, close: true }, hotkey: true, screenshot: ['spectacle', 'portal'],
  overlay: { place: 'compositor', stacking: 'compositor', focus: 'compositor', input: 'toggle' },
};

const NOW = Date.parse('2026-11-29T12:00:00');

function state(over = {}) {
  return {
    config: { ...DEFAULTS, ...over.config },
    session: {
      lang: 'en', autoLang: 'en', langSetting: 'auto', port: 47823, home: '/home/u',
      assistant: { id: 'claude', name: 'Claude Code' }, hooksInstalled: true,
      displays: [{ id: 7, width: 1920, height: 1080 }], displayId: 7,
      chatModel: null, autostart: false, floorGap: 0, platform: 'linux',
      features: availability(CAPS, 'ready'),
      ...over.session,
    },
    ui: {
      chatModels: null, chatError: null, cloud: { at: 0, account: null, free: [] }, updateOffered: null,
      ...over.ui,
    },
  };
}

const view = (over, dicts = DICTS) => viewTray(state(over), dicts, NOW);
const labels = (menu) => menu.map((i) => (i.type === 'separator' ? '---' : i.label));
const find = (menu, label) => menu.find((i) => i.label === label);
const sub = (menu, label) => find(menu, label).submenu;
const checkedOf = (menu) => menu.filter((i) => i.checked).map((i) => i.label);

const ACTIONS = new Set([
  'command', 'demo', 'toggleVisible', 'settings', 'config', 'configChecked', 'soundsDir', 'goScreen',
  'provider', 'fetchModel', 'ollamaSignin', 'claudeFolder', 'forget', 'watchScreen', 'assistant',
  'render', 'autostart', 'hooks', 'cancelReminder', 'quit',
]);
const actionsIn = (items) => items.flatMap((i) => [
  ...(i.action ? [i.action] : []),
  ...(i.submenu ? actionsIn(i.submenu) : []),
]);

test('the default menu: the whole top level, in order (golden)', () => {
  const t = TRAY.en;
  assert.deepEqual(labels(view()), [
    t.online(47823), t.sync(0, t.stages[0]), '---',
    t.teleport, t.satellite, t.demo, t.help, t.report, t.talk, t.lookNow, t.reminders, t.custom,
    t.hide, t.settings, '---',
    t.size, t.sound, t.screen, t.chatModel, t.wander, t.possess, t.jealous, t.pcReact, t.lookAuto,
    t.rest, t.watch, t.initiative, t.motion, t.display, t.lang,
    `${t.startup} (${t.unavailable})`, '---', t.hooksOn, t.hooksRemove, '---', t.quit,
  ]);
});

test('the assistant watched: Claude, Codex (labels swapped), none (no report, no hooks)', () => {
  const t = TRAY.en;
  // Claude: its radio checked, the report and the hooks section present
  const claude = view();
  assert.deepEqual(checkedOf(sub(claude, t.watch)), ['Claude Code']);
  assert.ok(find(claude, t.report));
  assert.ok(find(claude, t.hooksOn));

  // Codex: its radio checked; the dictionary's strings name Codex, never Claude Code
  const codex = view({ session: { assistant: { id: 'codex', name: 'Codex' } } });
  assert.deepEqual(checkedOf(sub(codex, t.watch)), ['Codex']);
  const swapped = { ...DICTS, tray: { ...TRAY, en: { ...TRAY.en, teleport: 'Watch Claude Code' } } };
  assert.equal(find(view({}, swapped), 'Watch Claude Code').label, 'Watch Claude Code');
  assert.equal(find(view({ session: { assistant: { id: 'codex', name: 'Codex' } } }, swapped), 'Watch Codex').label, 'Watch Codex');

  // none: no report, no hooks section, the "watch none" radio checked
  const none = view({ config: { claude: false } });
  assert.equal(find(none, t.report), undefined);
  assert.equal(find(none, t.hooksOn), undefined);
  assert.equal(find(none, t.hooksOff), undefined);
  assert.deepEqual(checkedOf(sub(none, t.watch)), [t.watchNone]);
});

test('monitors: one screen disables the picker, two list them with the current one checked', () => {
  const t = TRAY.en;
  const one = sub(view(), t.screen);
  assert.equal(find(view(), t.screen).enabled, false);
  assert.deepEqual(checkedOf(one), ['1 — 1920×1080', t.follow]);

  const two = view({
    session: {
      displays: [{ id: 7, width: 1920, height: 1080 }, { id: 9, width: 1280, height: 720 }],
      displayId: 9,
    },
  });
  assert.equal(find(two, t.screen).enabled, true);
  const items = sub(two, t.screen);
  assert.deepEqual(labels(items), ['1 — 1920×1080', '2 — 1280×720', '---', t.follow]);
  assert.deepEqual(checkedOf(items), ['2 — 1280×720', t.follow]);
  assert.deepEqual(items[1].args, { id: 9 });
});

test('windows available or not: the agent ready vs degraded gates possession', () => {
  const t = TRAY.en;
  const ready = find(view(), t.possess);
  assert.deepEqual([ready.enabled, ready.checked], [true, true]); // DEFAULTS.possess is on

  const degraded = view({ session: { features: availability(CAPS, 'degraded') } });
  const off = find(degraded, `${t.possess} (${t.unavailable})`);
  assert.deepEqual([off.enabled, off.checked], [false, false]);
  // autostart has no implementation here: unavailable in every state
  assert.equal(find(degraded, `${t.startup} (${t.unavailable})`).enabled, false);
});

test('providers and models: the picked ones checked, cloud labelled, Claude Code its own rows', () => {
  const t = TRAY.en;
  const models = view({
    config: { provider: 'openai' },
    session: { chatModel: 'gemma3:4b' },
    ui: { chatModels: ['llama3.2', 'gemma3:4b'], cloud: { at: 0, account: null, free: ['gemma3:4b'] } },
  });
  const menu = sub(models, t.chatModel);
  assert.deepEqual(checkedOf(menu), ['OpenAI', `gemma3:4b · ${t.cloudFree}`]);

  // no models reached: the error, disabled and clipped
  const err = view({ ui: { chatModels: null, chatError: 'x'.repeat(120) } });
  const row = sub(err, t.chatModel).find((i) => i.enabled === false && i.label.startsWith('xxxx'));
  assert.equal(row.label.length, 80);

  // Ollama's free cloud models and the sign-in row; a model to fetch
  const cloud = view({
    ui: {
      chatModels: ['llama3.2'],
      cloud: { at: 0, account: { signin: 'https://ollama.com/signin' }, free: ['beam:cloud'] },
    },
  });
  const cm = sub(cloud, t.chatModel);
  assert.ok(cm.some((i) => i.label === `beam:cloud · ${t.cloudFree}` && i.action === 'fetchModel'));
  assert.ok(cm.some((i) => i.label === t.cloudSignin && i.action === 'ollamaSignin'));

  // Claude Code: its folder and its permission modes
  const agent = view({ config: { provider: 'claude' } });
  const am = sub(agent, t.chatModel);
  assert.ok(am.some((i) => i.label === 'Claude Code: /home/u' && i.action === 'claudeFolder'));
  const perms = am.find((i) => i.label === 'Claude Code permissions').submenu;
  assert.deepEqual(checkedOf(perms), ['default']);
  assert.deepEqual(perms.map((i) => i.args.patch), [{ claudeMode: 'default' }, { claudeMode: 'acceptEdits' }]);
});

test('language auto: the resolved language names the menu, Auto names what it gives', () => {
  const ru = view({ session: { lang: 'ru', autoLang: 'ru', langSetting: 'auto' } });
  assert.equal(find(ru, TRAY.ru.teleport).label, TRAY.ru.teleport);
  const langMenu = sub(ru, TRAY.ru.lang);
  assert.equal(langMenu[0].label, TRAY.ru.auto(TRAY.ru.langNames.ru));
  assert.deepEqual(checkedOf(langMenu), [TRAY.ru.auto(TRAY.ru.langNames.ru)]);
  assert.deepEqual(langMenu.slice(1).map((i) => i.label), LANGS.map((code) => TRAY[code].name));
  assert.deepEqual(langMenu[0].args, { patch: { lang: 'auto' } });

  const fr = view({ config: { lang: 'fr' }, session: { lang: 'fr', langSetting: 'fr' } });
  assert.deepEqual(checkedOf(sub(fr, TRAY.fr.lang)), [TRAY.fr.name]);
});

test('reminders: soonest first, today as a time, another day with its weekday; cancel names the id', () => {
  const t = TRAY.en;
  const today = NOW + 3600e3;
  const tomorrow = NOW + 86400e3;
  const menu = sub(view({
    config: {
      reminders: [
        { id: 'r2', at: tomorrow, text: 'call', made: NOW },
        { id: 'r1', at: today, text: 'tea', made: NOW },
      ],
    },
  }), t.reminders);
  const time = (at, opts) => new Intl.DateTimeFormat('en', opts).format(new Date(at));
  assert.deepEqual(menu.map((i) => i.label), [
    `${time(today, { hour: '2-digit', minute: '2-digit' })} · tea`,
    `${time(tomorrow, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · call`,
  ]);
  assert.deepEqual(menu[0].submenu[0].args, { id: 'r1' });
  assert.deepEqual(labels(sub(view(), t.reminders)), [t.noReminders]);
});

test('the menu key: still for what the menu does not show, moves for what it does', () => {
  const base = state();
  const key = selectMenuKey(base);
  const same = (over) => assert.equal(selectMenuKey(state(over)), key);
  const moves = (over) => assert.notEqual(selectMenuKey(state(over)), key);

  same({ config: { memories: ['cats'], volume: 0.9, persona: 'x', userName: 'Max' } });
  moves({ config: { scale: 0.8 } });
  moves({ config: { lang: 'fr' }, session: { lang: 'fr', langSetting: 'fr' } });
  moves({ config: { bond: { xp: 120 } } });
  moves({ config: { reminders: [{ id: 'r', at: NOW, text: 'tea', made: NOW }] } });
  moves({ session: { features: availability(CAPS, 'degraded') } });
  moves({ session: { hooksInstalled: false } });
  moves({ session: { displays: [{ id: 7, width: 1920, height: 1080 }, { id: 9, width: 1280, height: 720 }] } });
  moves({ ui: { chatModels: ['llama3.2'] } });
  moves({ ui: { updateOffered: '0.2.0' } });
});

test('pure data: no functions, nothing mutated, the same inputs give the same menu', () => {
  const s = state({ config: { provider: 'claude', reminders: [{ id: 'r', at: NOW, text: 'tea', made: NOW }] } });
  const before = JSON.stringify(s);
  const menu = viewTray(s, DICTS, NOW);
  assert.deepEqual(JSON.parse(JSON.stringify(menu)), menu);
  assert.deepEqual(viewTray(s, DICTS, NOW), menu);
  assert.equal(JSON.stringify(s), before);
});

test('every interactive item names a wired action; the whole vocabulary is reachable', () => {
  // the cloud rows only exist for Ollama, Claude Code's own rows only for it: both, together
  const rich = (provider) => view({
    config: {
      provider, claude: true,
      reminders: [{ id: 'r', at: NOW, text: 'tea', made: NOW }],
    },
    session: {
      hooksInstalled: false,
      displays: [{ id: 7, width: 1920, height: 1080 }, { id: 9, width: 1280, height: 720 }],
    },
    ui: {
      chatModels: ['llama3.2'], updateOffered: '0.2.0',
      cloud: { at: 0, account: { signin: 'https://ollama.com/signin' }, free: ['beam:cloud'] },
    },
  });
  const used = [...new Set([...actionsIn(rich('ollama')), ...actionsIn(rich('claude'))])];
  assert.ok(used.every((a) => ACTIONS.has(a)), `unknown action: ${used.filter((a) => !ACTIONS.has(a))}`);
  assert.deepEqual(used.sort(), [...ACTIONS].sort());
});

test('initiative: an unknown value in the config reads as normal', () => {
  const t = TRAY.en;
  for (const initiative of ['loud', undefined]) {
    const menu = sub(view({ config: { initiative } }), t.initiative);
    assert.deepEqual(checkedOf(menu), [t.initiativeNormal], String(initiative));
    assert.deepEqual(menu.map((i) => i.args.patch), [
      { initiative: 'quiet' }, { initiative: 'normal' }, { initiative: 'active' },
    ]);
  }
});