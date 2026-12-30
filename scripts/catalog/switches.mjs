import {
  definition,
  dip,
  pair,
  parameter,
  pin,
  row,
  thermal,
  token,
  engineering,
} from "./shared.mjs";

const contacts = () => [
  parameter(
    "contactResistance",
    "Résistance de contact fermé",
    "Ω",
    0.05,
    0.001,
    100,
  ),
  parameter(
    "offResistance",
    "Résistance du contact ouvert",
    "Ω",
    1e12,
    1e6,
    1e12,
  ),
];
const limits =
  "Position réglée dans les propriétés et constante pendant chaque simulation. Aucun rebond, arc, usure, commande par firmware ou courant secteur qualifié. Empreinte et brochage génériques à contrôler.";
export function switches(ctx) {
  for (const [id, name, width, depth, height, closed] of [
    ["push-no", "Poussoir NO · normalement ouvert", 6, 6, 5, 0],
    ["push-nc", "Poussoir NF / NC · normalement fermé", 6, 6, 5, 1],
    ["toggle-spst", "Interrupteur à levier SPST · ON/OFF", 8, 6, 13, 1],
    ["slide-spst", "Interrupteur à glissière SPST", 8, 4, 6, 1],
    ["rocker-spst", "Interrupteur à bascule SPST", 15, 10, 14, 1],
    ["reed-no", "Contact reed / ILS NO", 14, 3, 3, 0],
    ["reed-nc", "Contact reed / ILS NF", 14, 3, 3, 1],
    ["key-spst", "Interrupteur à clé SPST", 12, 12, 20, 0],
    ["emergency-stop", "Arrêt à verrouillage · contact NF", 18, 18, 22, 1],
    ["tilt", "Contact d’inclinaison SPST", 8, 4, 4, 0],
  ]) {
    ctx.put(
      definition(
        {
          id: `switch-${id}`,
          name,
          kind: "switch",
          category: "Interrupteurs et poussoirs",
          width,
          depth,
          height,
          pins: pair(Math.max(2.54, width - 2), ["A", "B"]),
          color: "#555d68",
          parameters: [
            parameter(
              "closed",
              "Contact (0 ouvert / 1 fermé)",
              "",
              closed,
              0,
              1,
            ),
            ...contacts(),
          ],
          thermal: thermal(120, 0.2, 85),
          electricalModel: "functional",
          packageName: "Deux contacts · dimensions génériques",
          description: `Contact résistif SPST, deux bornes. ${id.includes("reed") ? "Champ magnétique représenté par le réglage manuel du contact. " : ""}${id === "emergency-stop" ? "Représentation électrique pédagogique du contact NF ; aucune fonction de sécurité ni certification du circuit. " : ""}${limits}`,
        },
        ["omron-switches", "ck-switches"],
      ),
    );
  }
  ctx.put(
    definition(
      {
        id: "switch-tactile-4pin",
        name: "Poussoir tactile NO · 6 × 6 · quatre broches",
        kind: "switch_tactile",
        category: "Interrupteurs et poussoirs",
        width: 6,
        depth: 6,
        height: 5,
        color: "#555d68",
        pins: [
          pin(1, "A1", -3.25, -2.25),
          pin(2, "A2", -3.25, 2.25),
          pin(3, "B1", 3.25, -2.25),
          pin(4, "B2", 3.25, 2.25),
        ],
        parameters: [
          parameter("closed", "Bouton (0 relâché / 1 appuyé)", "", 0, 0, 1),
          ...contacts(),
        ],
        electricalModel: "functional",
        packageName: "Tactile 6 × 6 mm · brochage générique A1/A2 et B1/B2",
        description: `A1–A2 et B1–B2 restent reliées ; l’appui ferme A–B. Les quatre broches représentent deux contacts, sans création de quatre interrupteurs indépendants. ${limits}`,
      },
      ["ck-tactile"],
    ),
  );
  for (const [id, name, centerOff, width, height] of [
    ["toggle-spdt", "Inverseur à levier SPDT · ON/ON", false, 8, 13],
    ["toggle-spdt-center-off", "Inverseur SPDT · ON/OFF/ON", true, 8, 13],
    ["slide-spdt", "Inverseur à glissière SPDT", false, 8, 6],
    ["microswitch-spdt", "Microrupteur / fin de course SPDT", false, 13, 8],
    ["push-spdt", "Poussoir inverseur SPDT · NO/NF", false, 9, 10],
  ])
    ctx.put(
      definition(
        {
          id: `switch-${id}`,
          name,
          kind: "switch_spdt",
          category: "Inverseurs et sélecteurs",
          width,
          depth: 6,
          height,
          color: "#576171",
          pins: row(["COM", "NO", "NC"], 2.54),
          parameters: [
            parameter(
              "position",
              centerOff
                ? "Position (0 NF / 1 NO / 2 ouvert)"
                : "Position (0 NF / 1 NO)",
              "",
              0,
              0,
              centerOff ? 2 : 1,
            ),
            ...contacts(),
          ],
          electricalModel: "functional",
          packageName: "SPDT · trois bornes COM/NO/NC · générique",
          description: `Un commun, deux directions exclusives : 0 relie COM à NC, 1 relie COM à NO${centerOff ? ", 2 ouvre les deux contacts" : ""}. Une direction inutilisée peut rester libre. ${limits}`,
        },
        ["omron-switches", "ck-switches"],
      ),
    );
  for (const centerOff of [false, true])
    ctx.put(
      definition(
        {
          id: `switch-toggle-dpdt${centerOff ? "-center-off" : ""}`,
          name: `Inverseur bipolaire DPDT · ${centerOff ? "ON/OFF/ON" : "ON/ON"}`,
          kind: "switch_dpdt",
          category: "Inverseurs et sélecteurs",
          width: 13,
          depth: 8,
          height: 16,
          color: "#576171",
          pins: [
            pin(1, "COM1", 0, -2.54),
            pin(2, "NO1", -5.08, -2.54),
            pin(3, "NC1", 5.08, -2.54),
            pin(4, "COM2", 0, 2.54),
            pin(5, "NO2", -5.08, 2.54),
            pin(6, "NC2", 5.08, 2.54),
          ],
          parameters: [
            parameter(
              "position",
              centerOff
                ? "Position (0 NF / 1 NO / 2 ouvert)"
                : "Position (0 NF / 1 NO)",
              "",
              0,
              0,
              centerOff ? 2 : 1,
            ),
            ...contacts(),
          ],
          electricalModel: "functional",
          packageName: "DPDT · deux pôles isolés · six bornes génériques",
          description: `Deux inverseurs mécaniquement liés et électriquement isolés. Aucun pont interne de croisement : câbler les six bornes pour inverser une polarité. ${limits}`,
        },
        ["ck-switches"],
      ),
    );
  ctx.put(
    definition(
      {
        id: "switch-rocker-dpst",
        name: "Interrupteur bipolaire DPST · ON/OFF",
        kind: "switch_dpst",
        category: "Interrupteurs et poussoirs",
        width: 20,
        depth: 13,
        height: 16,
        pins: [
          pin(1, "IN1", -5, -3),
          pin(2, "OUT1", 5, -3),
          pin(3, "IN2", -5, 3),
          pin(4, "OUT2", 5, 3),
        ],
        color: "#555d68",
        parameters: [
          parameter("closed", "Contacts (0 ouverts / 1 fermés)", "", 0, 0, 1),
          ...contacts(),
        ],
        electricalModel: "functional",
        packageName: "DPST · deux circuits isolés · générique",
        description: `Deux contacts SPST commandés simultanément, pôles isolés. Les quatre bornes doivent être connectées pour l’analyse. ${limits}`,
      },
      ["ck-switches"],
    ),
  );
  for (const count of [2, 4, 8])
    ctx.put(
      definition(
        {
          id: `switch-dip-${count}`,
          name: `Interrupteur DIP · ${count} voies indépendantes`,
          kind: `switch_dip${count}`,
          category: "Interrupteurs DIP",
          width: 8,
          depth: count * 2.54 + 2,
          height: 4,
          color: "#994b47",
          pins: dip([
            ...Array.from({ length: count }, (_, i) => `A${i + 1}`),
            ...Array.from({ length: count }, (_, i) => `B${count - i}`),
          ]),
          parameters: [
            ...Array.from({ length: count }, (_, i) =>
              parameter(
                `closed${i + 1}`,
                `Voie ${i + 1} (0 OFF / 1 ON)`,
                "",
                0,
                0,
                1,
              ),
            ),
            ...contacts(),
          ],
          electricalModel: "functional",
          packageName: `DIP${count * 2} · rangées 7,62 mm · pas 2,54 mm générique`,
          description: `${count} contacts indépendants A1–B1, A2–B2… ; numérotation DIP en sens inverse sur la seconde rangée. Aucune liaison entre voies. Connecter les deux bornes de chaque voie utilisée ; les voies entièrement libres sont admises. ${limits}`,
        },
        ["ck-dip"],
      ),
    );
  for (const count of [3, 6]) {
    const names = [
      "COM",
      ...Array.from({ length: count }, (_, i) => `T${i + 1}`),
    ];
    ctx.put(
      definition(
        {
          id: `switch-rotary-${count}`,
          name: `Sélecteur rotatif 1P${count}T · ${count} positions`,
          kind: `switch_rotary${count}`,
          category: "Inverseurs et sélecteurs",
          width: 18,
          depth: 18,
          height: 15,
          color: "#5f6873",
          pins: [
            pin(1, "COM", 0, 0),
            ...names
              .slice(1)
              .map((name, i) =>
                pin(
                  i + 2,
                  name,
                  7 * Math.cos((i * 2 * Math.PI) / count),
                  7 * Math.sin((i * 2 * Math.PI) / count),
                ),
              ),
          ],
          parameters: [
            parameter("position", `Position (1 à ${count})`, "", 1, 1, count),
            ...contacts(),
          ],
          electricalModel: "functional",
          packageName: `Rotatif ${count} directions · contacts génériques`,
          description: `Un commun vers une seule direction sélectionnée, de 1 à ${count}. Les autres directions peuvent rester libres. Transition entre positions et court-circuit de commutation exclus. ${limits}`,
        },
        ["ck-switches"],
      ),
    );
  }
  for (const resistance of [
    100, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 1000000,
  ])
    ctx.put(
      definition(
        {
          id: `potentiometer-${token(resistance)}ohm`,
          name: `Potentiomètre linéaire ${engineering(resistance, "Ω")}`,
          kind: "potentiometer",
          category: "Potentiomètres",
          width: 10,
          depth: 9,
          height: 10,
          color: "#426b96",
          pins: row(["A / CCW", "CURSEUR", "B / CW"], 2.54),
          parameters: [
            parameter(
              "resistance",
              "Résistance de piste A–B",
              "Ω",
              resistance,
              10,
              1e7,
            ),
            parameter(
              "position",
              "Curseur (0 côté A / 1 côté B)",
              "",
              0.5,
              0,
              1,
            ),
            parameter(
              "contactResistance",
              "Résistance résiduelle par segment",
              "Ω",
              1,
              0.001,
              100,
            ),
            parameter(
              "ratedPower",
              "Puissance de piste indicative",
              "W",
              0.5,
              0.01,
              5,
            ),
          ],
          thermal: thermal(150, 0.15, 125),
          electricalModel: "functional",
          packageName: "Trois bornes génériques · pas 2,54 mm",
          description:
            "Deux segments résistifs A–curseur et curseur–B, interpolation linéaire, résistance résiduelle finie aux extrémités. Curseur chargé pris en compte par le solveur ; borne d’extrémité inutilisée admise pour un rhéostat. Sans bruit, usure, loi logarithmique ou mouvement pendant le run.",
        },
        ["bourns-potentiometer"],
      ),
    );
}
