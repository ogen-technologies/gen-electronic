const { readFile, realpath, stat } = require("node:fs/promises");
const { resolve, relative, isAbsolute, extname } = require("node:path");

const ORIGIN = "genelectronic://app";
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json",
};
function allowedNavigation(uri) {
  try {
    const url = new URL(uri);
    return (
      url.protocol === "genelectronic:" &&
      url.host === "app" &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

async function readResource(root, uri) {
  if (!allowedNavigation(uri)) throw Error("Origine non autorisée.");
  const base = await realpath(root);
  const name =
    decodeURIComponent(new URL(uri).pathname).replace(/^\/+/, "") ||
    "index.html";
  const file = await realpath(resolve(base, name));
  const path = relative(base, file);
  if (
    !path ||
    path === ".." ||
    path.startsWith("../") ||
    path.startsWith("..\\") ||
    isAbsolute(path) ||
    !MIME[extname(file)]
  )
    throw Error("Ressource hors de l’application.");
  const info = await stat(file);
  if (!info.isFile() || info.size > 16_000_000)
    throw Error("Ressource invalide ou trop volumineuse.");
  return { body: await readFile(file), mime: MIME[extname(file)] };
}

function trustedSender(event, window) {
  return Boolean(
    window &&
      !window.isDestroyed() &&
      event.sender === window.webContents &&
      event.senderFrame === window.webContents.mainFrame &&
      allowedNavigation(event.senderFrame?.url),
  );
}

module.exports = {
  ORIGIN,
  CSP,
  readResource,
  allowedNavigation,
  trustedSender,
};
