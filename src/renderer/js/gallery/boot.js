// Loads the gallery's code, so that data that does not pass the checks (the app stops on it too) is
// shown on the page with the list of what is wrong, instead of a blank page and a console error.

const banner = document.getElementById('banner');

function show(err, title) {
  banner.hidden = false;
  banner.className = '';
  banner.textContent = `${title}\n${err?.problems ? err.message : (err?.stack ?? String(err))}`;
}

try {
  const { start } = await import('./app.js');
  await start();
} catch (err) {
  show(err, err?.name === 'PackError' ? 'The animation data does not pass its checks:' : 'The gallery could not start:');
}
