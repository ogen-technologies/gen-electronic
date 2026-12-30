function windowState(window) {
  return { maximized: window.isMaximized(), fullscreen: window.isFullScreen() };
}
function controlWindow(window, action) {
  if (!window || window.isDestroyed()) throw Error("Fenêtre indisponible.");
  switch (action) {
    case "minimize":
      window.minimize();
      break;
    case "maximize":
      window.isMaximized() ? window.unmaximize() : window.maximize();
      break;
    case "close":
      window.close();
      return;
    default:
      throw Error("Commande de fenêtre inconnue.");
  }
  return windowState(window);
}
module.exports = { windowState, controlWindow };
