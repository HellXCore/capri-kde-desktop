'use strict';

// She looks at your screen: a picture of the screen she's on, kept in memory a moment for her AI
// to look at (never written anywhere), what her AI says about it, where that AI runs, and how hard
// the processor works. The capture, the image codec and the screens are handed in.

const { randomUUID } = require('node:crypto');

/** @typedef {import('../types').Store} Store */
/** @typedef {import('../types').Clock} Clock */
/** @typedef {import('../types').ConfigRepo} ConfigRepo */

/**
 * @param {{
 *   store: Store, clock: Clock, config: ConfigRepo,
 *   captureScreen: (o: { display: import('../../core/ports').DisplayInfo, multi: boolean }) => Promise<Buffer | null>,
 *   llm: any, ollama: any, chat: any, nativeImage: any,
 *   host: {
 *     shellDisplay: () => any, // the target screen in the shell's own shape (DisplayInfo on the port)
 *     displays: () => any[],
 *     cpus: () => Array<{ times: { user: number, nice: number, sys: number, idle: number, irq: number } }>,
 *   },
 * }} deps
 */
function createLook({ store, captureScreen, clock, config, llm, ollama, chat, nativeImage, host }) {
  const snaps = new Map(); // id -> the picture, base64 JPEG
  /** @type {Array<{ idle: number, total: number }> | null} */
  let cpuBefore = null;

  // 1280 px wide at most: enough to read, light to send.
  async function snapScreen() {
    const raw = await captureScreen({ display: host.shellDisplay(), multi: host.displays().length > 1 });
    if (!raw) throw new Error('no picture of the screen');
    // The agent shell resolves a PNG Buffer (port contract); the legacy one a nativeImage. Normalise here.
    const shot = Buffer.isBuffer(raw) ? nativeImage.createFromBuffer(raw) : raw;
    const { width } = shot.getSize();
    return (width > 1280 ? shot.resize({ width: 1280 }) : shot).toJPEG(72).toString('base64');
  }

  async function snap() {
    try {
      const id = randomUUID();
      snaps.set(id, await snapScreen());
      clock.setTimeout(() => snaps.delete(id), 120000);
      return { ok: true, id };
    } catch (err) {
      return { ok: false, error: /** @type {any} */ (err).message };
    }
  }

  // What her AI says about that picture, as her (`persona`), asked `prompt`. With a code when it
  // can't: 'noai' (nothing to ask), 'novision' (that model can't look at pictures).
  /** @param {{ id: string, persona: string, prompt: string, history?: any[] }} request */
  async function say({ id, persona, prompt, history = [] }) {
    const image = snaps.get(id);
    snaps.delete(id);
    if (!image) return { ok: false, error: 'the picture is gone' };
    const cfg = config.load();
    if (!store.get().ui.chatModels?.length) await chat.refreshModels();
    const model = chat.pickModel(cfg);
    if (!model) return { ok: false, code: 'noai' };
    if (cfg.provider === 'claude') return { ok: false, code: 'novision', model: 'Claude Code' };
    if (cfg.provider === 'ollama' && !(await ollama.canSee(model))) return { ok: false, code: 'novision', model };
    const user = cfg.provider === 'ollama'
      ? { role: 'user', content: prompt, images: [image] }
      : { role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image}` } }] };
    // asked in her chat: the conversation so far comes before it (text only)
    const before = (Array.isArray(history) ? history : []).filter((m) => typeof m?.content === 'string' && ['user', 'assistant'].includes(m.role));
    const messages = [{ role: 'system', content: persona }, ...before, user];
    for (let attempt = 0; ; attempt++) {
      try {
        const text = await llm.chat(cfg.provider, chat.llmConfig(cfg), { model, messages }, () => {}, AbortSignal.timeout(120000));
        return { ok: true, text, model };
      } catch (err) {
        const e = /** @type {any} */ (err);
        if (e.code === 'busy' && attempt === 0) {
          await new Promise((r) => clock.setTimeout(r, 1500));
          continue;
        }
        const novision = /image|vision|multimodal|modalit|image_url|content.*(part|type)/i.test(e.message);
        return { ok: false, error: e.message, code: novision ? 'novision' : e.code || null, model };
      }
    }
  }

  // Where her AI runs, for what she tells you before she looks.
  function where() {
    const cfg = config.load();
    const model = chat.pickModel(cfg);
    const provider = cfg.provider === 'ollama' && ollama.isCloud(model) ? 'Ollama' : llm.PROVIDERS[cfg.provider]?.label || cfg.provider;
    return { local: llm.isLocal(cfg.provider, cfg, model), provider, model };
  }

  // How hard the processor works, in %, since the last time she asked.
  function cpu() {
    const now = host.cpus().map(({ times: t }) => ({ idle: t.idle, total: t.user + t.nice + t.sys + t.idle + t.irq }));
    const before = cpuBefore;
    cpuBefore = now;
    if (!before) return null;
    let idle = 0, total = 0;
    now.forEach((c, i) => {
      idle += c.idle - (before[i]?.idle || 0);
      total += c.total - (before[i]?.total || 0);
    });
    return total > 0 ? Math.round(100 * (1 - idle / total)) : null;
  }

  return { snap, say, where, cpu };
}

module.exports = { createLook };