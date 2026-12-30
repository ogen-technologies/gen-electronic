const { open, rename, unlink } = require("node:fs/promises");
const { join, dirname } = require("node:path");
const { randomUUID } = require("node:crypto");

function decodeExport(name, encoded) {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 200 ||
    /[\\/\x00-\x1f]/.test(name) ||
    [".", ".."].includes(name)
  )
    throw Error("Nom de fichier invalide.");
  if (
    typeof encoded !== "string" ||
    encoded.length > Math.ceil(16_000_000 / 3) * 4 ||
    encoded.length % 4 !== 0
  )
    throw Error("Export invalide ou supérieur à 16 Mo.");
  const data = Buffer.from(encoded, "base64");
  if (data.toString("base64") !== encoded)
    throw Error("Données d’export invalides.");
  if (data.length > 16_000_000) throw Error("Export limité à 16 Mo.");
  return data;
}

async function writeExport(target, data) {
  const temporary = join(dirname(target), `.genelec-${randomUUID()}`);
  let file;
  try {
    file = await open(temporary, "wx", 0o600);
    await file.writeFile(data);
    await file.sync();
    await file.close();
    file = null;
    await rename(temporary, target);
  } finally {
    await file?.close();
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

module.exports = { decodeExport, writeExport };
