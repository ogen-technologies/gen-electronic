const { basename, extname, resolve } = require("node:path");

function projectArgument(args, cwd) {
  const file = args.find(
    (arg) =>
      typeof arg === "string" &&
      !arg.startsWith("-") &&
      /\.genelec$/i.test(arg),
  );
  return file ? resolve(cwd, file) : null;
}

function createDocuments({ request, dialogs, parent, notify }) {
  const queue = [];
  let active = false;
  const filters = [{ name: "Projet Gen Electronic", extensions: ["genelec"] }];
  function enqueue(path) {
    if (path && !queue.includes(path)) queue.push(path);
    if (queue.length) notify();
  }
  async function save(info, as) {
    let path;
    if (as || !info.bound) {
      const name =
        info.name
          .replace(/[^\p{L}\p{N}_ -]/gu, "_")
          .trim()
          .slice(0, 96) || "Projet";
      const chosen = await dialogs.showSaveDialog(parent(), {
        title: "Enregistrer le projet",
        defaultPath: name + ".genelec",
        filters,
        properties: ["showOverwriteConfirmation"],
      });
      if (chosen.canceled || !chosen.filePath) return null;
      path = chosen.filePath;
      // Keep overwrite confirmation attached to the exact destination approved in the dialog.
      if (extname(path).toLowerCase() !== ".genelec")
        throw Error("Choisissez un nom se terminant par .genelec.");
    }
    return request("desktopSave", { expectedRevision: info.revision, path });
  }
  async function run(action, revision) {
    if (active) throw Error("Une opération de fichier est en cours.");
    if (!["open", "openPending", "save", "saveAs"].includes(action))
      throw Error("Action de fichier inconnue.");
    active = true;
    try {
      let path = action === "openPending" ? queue.shift() : null;
      if (action === "openPending" && !path) return null;
      const info = await request("desktopInfo", {});
      if (revision !== info.revision)
        throw Error("Le projet a changé. Réessayez.");
      if (action === "save" || action === "saveAs")
        return await save(info, action === "saveAs");
      if (!path) {
        const chosen = await dialogs.showOpenDialog(parent(), {
          title: "Ouvrir un projet",
          properties: ["openFile"],
          filters: [...filters, { name: "Projet JSON", extensions: ["json"] }],
        });
        if (chosen.canceled || !chosen.filePaths.length) return null;
        path = chosen.filePaths[0];
      }
      if (info.dirty) {
        const answer = await dialogs.showMessageBox(parent(), {
          type: "question",
          message:
            "Enregistrer les modifications de « " +
            info.name +
            " » avant d’ouvrir « " +
            basename(path) +
            " » ?",
          buttons: ["Enregistrer", "Annuler", "Ignorer les modifications"],
          defaultId: 0,
          cancelId: 1,
        });
        if (answer.response === 1) return null;
        if (answer.response === 0 && !(await save(info, false))) return null;
      }
      return await request("desktopOpen", {
        expectedRevision: info.revision,
        path,
      });
    } finally {
      active = false;
      if (queue.length) notify();
    }
  }
  return { enqueue, pending: () => queue.length > 0, run };
}
module.exports = { createDocuments, projectArgument };
