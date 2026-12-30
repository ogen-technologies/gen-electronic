import { definition, pair, pin, row } from "./shared.mjs";

export function connectors(ctx) {
  const add = (
    id,
    name,
    pins,
    width,
    depth,
    height,
    references = ["jst-connectors"],
  ) =>
    ctx.put(
      definition(
        {
          id,
          name,
          pins,
          width,
          depth,
          height,
          kind: "connector",
          category: "Connecteurs",
          electricalModel: "passive",
          color: "#65868c",
          packageName:
            "Connecteur générique · perçages et détrompage à qualifier",
          description:
            "Bornes indépendantes du graphe électrique, sans liaison implicite entre broches, résistance de contact ou blindage. Pas nominal indiqué dans le nom ; géométrie du corps et pastilles génériques à qualifier avant fabrication.",
        },
        references,
      ),
    );
  for (const count of [2, 3, 4, 5, 6, 8, 10, 12, 16, 20]) {
    add(
      `header-1x${count}`,
      `Barrette mâle 1 × ${count} · pas 2,54 mm`,
      row(Array.from({ length: count }, (_, i) => String(i + 1))),
      count * 2.54,
      2.54,
      3,
    );
    add(
      `socket-1x${count}`,
      `Barrette femelle 1 × ${count} · pas 2,54 mm`,
      row(Array.from({ length: count }, (_, i) => String(i + 1))),
      count * 2.54,
      2.54,
      8,
    );
  }
  for (const rows of [3, 4, 5, 8, 10, 20]) {
    const pins = Array.from({ length: rows * 2 }, (_, i) =>
      pin(
        i + 1,
        String(i + 1),
        (Math.floor(i / 2) - (rows - 1) / 2) * 2.54,
        i % 2 ? 1.27 : -1.27,
      ),
    );
    add(
      `header-2x${rows}`,
      `Barrette 2 × ${rows} · pas 2,54 mm`,
      pins,
      rows * 2.54,
      5.08,
      3,
    );
  }
  for (const pitch of [3.5, 5.08])
    for (const count of [2, 3, 4, 6, 8]) {
      add(
        `terminal-${count}p-${String(pitch).replace(".", "p")}`,
        `Bornier à vis ${count} pôles · pas ${pitch} mm`,
        row(
          Array.from({ length: count }, (_, i) => String(i + 1)),
          pitch,
        ),
        count * pitch + 1,
        7.5,
        10,
      );
    }
  // XH really is 2.50 mm, not a 2.54 mm pin header. PH is 2.00 mm.
  for (const [family, pitch] of [
    ["PH", 2],
    ["XH", 2.5],
  ])
    for (const count of [2, 3, 4, 5, 6]) {
      add(
        `wire-${family.toLowerCase()}-${count}p`,
        `Connecteur ${family} ${count} pôles · pas ${pitch} mm`,
        row(
          Array.from({ length: count }, (_, i) => String(i + 1)),
          pitch,
        ),
        (count - 1) * pitch + 5,
        5,
        7,
        [family === "PH" ? "jst-connectors" : "jst-xh"],
      );
    }
  add(
    "connector-battery-2p",
    "Raccordement de batterie · deux pôles +/−",
    pair(2, ["+", "−"], "power"),
    6,
    5,
    6,
  );
  add(
    "connector-battery-9v-snap",
    "Clip de pile 9 V · +/−",
    pair(12.7, ["+", "−"], "power"),
    25,
    14,
    5,
    ["energizer-9v"],
  );
  add(
    "holder-cr2032",
    "Support de pile CR2032 · deux contacts",
    pair(20, ["+", "−"], "power"),
    25,
    23,
    6,
    ["panasonic-primary"],
  );
  add(
    "holder-aa",
    "Support de pile AA · deux contacts",
    pair(50, ["+", "−"], "power"),
    58,
    18,
    16,
    ["energizer-aa"],
  );
  add(
    "holder-18650",
    "Support d’accumulateur 18650 · deux contacts",
    pair(65, ["+", "−"], "power"),
    76,
    22,
    20,
    ["murata-lithium-ion"],
  );
}
