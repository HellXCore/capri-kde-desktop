'use strict';

// How her window is drawn, set before Electron starts (her menu › Display). On some PCs her
// see-through window shows up black (NVIDIA with FXAA, MFAA or HDR on, for one): drawing it
// through OpenGL, or without the graphics card, often fixes it.

function applyRender({ app, configRepo, store, dev }) {
  const { render } = configRepo.load();
  store.update('session', { render: render || 'auto' }); // her settings say when a restart is due
  if (render === 'gl') app.commandLine.appendSwitch('use-angle', 'gl');
  if (render === 'software') {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('enable-unsafe-swiftshader'); // her drawing still needs WebGL, done on the CPU
  }
  // --dev: what Chromium ended up drawing with. One line for the three features that decide
  // whether her window draws at all; the full report only when one of them is off.
  if (dev) app.whenReady().then(() => setTimeout(() => {
    const gpu = app.getGPUFeatureStatus();
    const brief = (key) => String(gpu[key] || 'unknown').replace(/^enabled.*$/, 'on').replace(/^disabled_/, 'off:');
    console.log(`[capri] render: ${render} (compositing ${brief('gpu_compositing')}, webgl ${brief('webgl')}, raster ${brief('rasterization')})`);
    if (!/^enabled/.test(String(gpu.webgl)) || !/^enabled/.test(String(gpu.gpu_compositing))) {
      console.log('[capri] gpu:', JSON.stringify(gpu));
    }
  }, 4000));
}

module.exports = { applyRender };