'use strict';

// The host's own picture of the screen (Electron's desktopCapturer): the last method of the
// screenshot stack, for desktops where none of the agent's tools can take one (X11, Tier 2).
// The port's shape in, PNG bytes or null out — the same contract shell.os.screenshot keeps.
// `multi` (every screen in one picture) is the tool methods' business: like the portal method,
// the host fallback pictures the display she is on. The Electron pieces are handed in, so this
// runs under node --test with fakes.

const { dipToPx } = require('../core/geometry');

/** @typedef {import('../core/ports').DisplayInfo} DisplayInfo */
/** @typedef {{ id: string, display_id?: string, thumbnail: { isEmpty(): boolean, toPNG(): Buffer } }} ScreenSource */

/**
 * @param {{
 *   desktopCapturer?: { getSources(o: { types: string[], thumbnailSize: { width: number, height: number } }): Promise<ScreenSource[]> },
 *   screen?: { getAllDisplays(): Array<{ id: number }> },
 * }} o
 * @returns {{ capture(o: { display: DisplayInfo, multi?: boolean }): Promise<Buffer | null> }}
 */
function createCapturer({ desktopCapturer, screen }) {
  /** @param {{ display: DisplayInfo }} o */
  async function capture({ display }) {
    if (!desktopCapturer) return null;
    // the thumbnail is asked for in the display's own pixels; a DIP-sized one comes back blurry
    const px = dipToPx(display.bounds, [display]);
    /** @type {ScreenSource[]} */
    let sources = [];
    try {
      sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: Math.max(1, Math.round(px.w)), height: Math.max(1, Math.round(px.h)) },
      });
    } catch {
      return null; // intentional: capture is not available here; the caller says "no picture"
    }
    // a screen source names its display; where it does not (display_id left empty), the sources
    // come in the screen's own order
    const at = (screen?.getAllDisplays() || []).findIndex((d) => d.id === display.id);
    const mine = sources.find((s) => s.display_id && String(s.display_id) === String(display.id))
      ?? (at >= 0 ? sources[at] : null);
    if (!mine || mine.thumbnail.isEmpty()) return null;
    const png = mine.thumbnail.toPNG();
    return png.length ? png : null;
  }

  return { capture };
}

module.exports = { createCapturer };