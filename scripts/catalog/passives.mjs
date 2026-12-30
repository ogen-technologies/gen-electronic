import {
  definition,
  engineering,
  pair,
  parameter,
  thermal,
  token,
} from "./shared.mjs";

const E24 = [
  10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56,
  62, 68, 75, 82, 91,
];
const E12 = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82];
const resistanceDescription =
  "Résistance générique de série E24. Loi d’Ohm, pertes Joule et coefficient de température ; puissance et thermique estimées, sans courbe de surcharge constructeur.";
export function passives(ctx) {
  // Full E24 coverage from 1 Ω to 9.1 MΩ, keeping legacy identifiers where they exist.
  for (let decade = -1; decade <= 5; decade++) {
    for (const mantissa of E24) {
      const resistance = Number((mantissa * 10 ** decade).toPrecision(8));
      ctx.variant(
        "resistor",
        `resistor-${token(resistance)}ohm`,
        {
          name: `Résistance ${engineering(resistance, "Ω")} · ¼ W · E24`,
          category: "Résistances",
          packageName: "Axiale · corps 6,3 × 2,5 mm · pas 7,62 mm générique",
          description: resistanceDescription,
          width: 6.3,
          depth: 2.5,
          height: 2.5,
          pins: pair(7.62),
          thermal: thermal(250, 0.08, 155),
        },
        { resistance, ratedPower: 0.25 },
        ["vishay-e-series"],
      );
    }
  }
  // Separate physical sizes and power ratings; the -smd suffix preserves existing ECAD semantics.
  for (const [size, width, depth, height, power] of [
    ["0603", 1.6, 0.8, 0.45, 0.1],
    ["0805", 2, 1.25, 0.5, 0.125],
    ["1206", 3.2, 1.6, 0.55, 0.25],
  ]) {
    for (let decade = 0; decade <= 4; decade++)
      for (const m of E12) {
        const resistance = m * 10 ** decade;
        ctx.variant(
          "resistor-smd",
          `resistor-${size}-${token(resistance)}ohm-smd`,
          {
            name: `Résistance ${engineering(resistance, "Ω")} · ${size} · ${power} W`,
            category: "Résistances CMS",
            packageName: `${size} impérial · corps ${width} × ${depth} mm · pads génériques`,
            description: resistanceDescription,
            width,
            depth,
            height,
            pins: pair(width),
            thermal: thermal(
              (450 * 0.125) / power,
              (0.006 * power) / 0.125,
              155,
            ),
          },
          { resistance, ratedPower: power },
          ["vishay-e-series", "vishay-chip-resistors"],
        );
      }
  }
  for (const resistance of [0.001, 0.005, 0.01, 0.02, 0.05, 0.1, 0.22, 0.47]) {
    ctx.variant(
      "shunt",
      `shunt-${token(resistance)}ohm-2512-smd`,
      {
        name: `Shunt ${engineering(resistance, "Ω")} · 2512 · 2 W`,
        category: "Résistances CMS",
        packageName: "2512 impérial · corps 6,3 × 3,2 mm · pads génériques",
        width: 6.3,
        depth: 3.2,
        height: 0.6,
        pins: pair(6.3),
        description:
          "Shunt générique deux bornes, 2 W estimés. Sans connexions Kelvin, inductance parasite ni dérive qualifiée.",
      },
      { resistance, ratedPower: 2, tempco: 50 },
      ["vishay-chip-resistors"],
    );
  }
  for (const power of [1, 5, 10])
    for (const resistance of [0.1, 0.47, 1, 4.7, 10, 22, 47, 100, 1000]) {
      const width = power === 1 ? 9 : power === 5 ? 22 : 35;
      ctx.variant(
        "resistor-power",
        `power-${token(resistance)}ohm-${power}w`,
        {
          name: `Résistance de puissance ${engineering(resistance, "Ω")} · ${power} W`,
          category: "Résistances de puissance",
          width,
          depth: power === 1 ? 4 : 9,
          height: power === 1 ? 4 : 9,
          pins: pair(width + 5),
          packageName: "Bobinée / ciment générique · dimensions estimées",
          thermal: thermal(120 / Math.sqrt(power), 0.3 * power, 200),
          description:
            "Charge résistive bobinée générique, pertes Joule et thermique RC. Puissance indicative à qualifier avec le montage, sans inductance parasite ni surcharge impulsionnelle.",
        },
        { resistance, ratedPower: power },
        ["vishay-e-series"],
      );
    }
  for (let decade = -12; decade <= -8; decade++)
    for (const m of E12) {
      const capacitance = Number((m * 10 ** decade).toPrecision(8));
      const dielectric = capacitance <= 1e-9 ? "C0G" : "X7R";
      ctx.variant(
        "capacitor",
        `ceramic-${token(capacitance)}f`,
        {
          name: `Céramique ${engineering(capacitance, "F")} · ${dielectric} · 50 V`,
          category: "Condensateurs céramiques",
          packageName: "Radial générique · pas 5,08 mm",
          description: `Condensateur ${dielectric} générique, C et ESR constantes. Sans biais DC, fuite, dispersion, vieillissement, ni dépendance au diélectrique ; tension nominale informative.`,
          pins: pair(5.08),
          width: 5,
          depth: 3,
          height: 6,
        },
        { capacitance, voltageRating: 50, esr: 0.05 },
        ["vishay-e-series", "avx-ceramic"],
      );
    }
  for (const [size, width, depth] of [
    ["0603", 1.6, 0.8],
    ["0805", 2, 1.25],
    ["1206", 3.2, 1.6],
  ]) {
    for (const capacitance of [
      1e-10, 1e-9, 1e-8, 1e-7, 2.2e-7, 4.7e-7, 1e-6, 2.2e-6, 4.7e-6, 1e-5,
    ]) {
      const voltage =
        capacitance >= 4.7e-6 ? 10 : capacitance >= 1e-6 ? 16 : 50;
      ctx.variant(
        "capacitor-smd",
        `ceramic-${size}-${token(capacitance)}f-smd`,
        {
          name: `MLCC ${engineering(capacitance, "F")} · ${size} · ${voltage} V`,
          category: "Condensateurs CMS",
          width,
          depth,
          height: 0.8,
          pins: pair(width),
          packageName: `${size} impérial · C/ESR génériques`,
          description:
            "MLCC générique X7R/X5R, C et ESR constantes. Perte de capacité sous biais DC, température, microphonie et vieillissement exclus ; empreinte à qualifier.",
        },
        { capacitance, voltageRating: voltage, esr: 0.02 },
        ["avx-ceramic"],
      );
    }
  }
  for (const voltageRating of [16, 25, 50])
    for (const capacitance of [
      1e-6, 4.7e-6, 1e-5, 2.2e-5, 4.7e-5, 1e-4, 2.2e-4, 4.7e-4, 1e-3, 2.2e-3,
      4.7e-3,
    ]) {
      const diameter = capacitance < 1e-4 ? 5 : capacitance < 1e-3 ? 8 : 12.5;
      ctx.variant(
        "electrolytic",
        `electrolytic-${token(capacitance)}f-${voltageRating}v`,
        {
          name: `Électrolytique ${engineering(capacitance, "F")} · ${voltageRating} V`,
          category: "Condensateurs électrolytiques",
          width: diameter,
          depth: diameter,
          height: diameter * 1.8,
          pins: pair(diameter < 8 ? 2 : 5, ["+", "−"]),
          packageName: "Radial polarisé · dimensions et ESR estimées",
          description:
            "Électrolytique aluminium polarisé, C et ESR constantes. Aucun courant d’ondulation qualifié, courant de fuite, vieillissement, échauffement d’inversion ou rupture calculé.",
        },
        {
          capacitance,
          voltageRating,
          esr: Math.max(0.02, Math.min(2, 0.1 * Math.sqrt(1e-4 / capacitance))),
        },
        ["vishay-e-series"],
      );
    }
  for (const capacitance of [
    1e-9, 4.7e-9, 1e-8, 4.7e-8, 1e-7, 2.2e-7, 4.7e-7, 1e-6, 2.2e-6, 4.7e-6,
  ]) {
    ctx.variant(
      "capacitor",
      `film-${token(capacitance)}f-100v`,
      {
        name: `Film ${engineering(capacitance, "F")} · 100 V`,
        category: "Condensateurs film",
        packageName: "Film radial générique · pas 7,5 mm",
        width: 10,
        depth: 5,
        height: 8,
        pins: pair(7.5),
        description:
          "Condensateur film non polarisé générique. C et ESR constantes ; aucune certification secteur X/Y, tenue d’impulsion ou auto-cicatrisation simulée.",
      },
      { capacitance, voltageRating: 100, esr: 0.03 },
      ["vishay-e-series"],
    );
  }
  for (const capacitance of [0.1, 0.47, 1, 5, 10, 25]) {
    ctx.variant(
      "capacitor",
      `supercapacitor-${token(capacitance)}f`,
      {
        name: `Supercondensateur ${capacitance} F · 2,7 V`,
        category: "Supercondensateurs",
        packageName: "EDLC radial générique · dimensions estimées",
        width: 12.5,
        depth: 12.5,
        height: 22,
        pins: pair(5, ["+", "−"]),
        parameters: [
          parameter("capacitance", "Capacité", "F", capacitance, 1e-6, 10000),
          parameter("voltageRating", "Tension nominale", "V", 2.7, 1, 100),
          parameter("esr", "Résistance série", "Ω", 0.3, 0.001, 100),
        ],
        description:
          "Supercondensateur EDLC estimé, démarrage déchargé, C et ESR constantes. Sans fuite, redistribution de charge, auto-décharge, équilibrage ou protection de surtension.",
      },
      {},
      ["vishay-e-series"],
    );
  }
  for (const inductance of [
    1e-6, 2.2e-6, 3.3e-6, 4.7e-6, 1e-5, 2.2e-5, 3.3e-5, 4.7e-5, 1e-4, 2.2e-4,
    3.3e-4, 4.7e-4, 1e-3, 2.2e-3, 4.7e-3, 1e-2,
  ]) {
    ctx.variant(
      "inductor",
      `inductor-${token(inductance)}h`,
      {
        name: `Inductance ${engineering(inductance, "H")} · 0,5 A`,
        category: "Inductances",
        packageName: "Bobine radiale générique · DCR estimée",
        pins: pair(5.08),
        description:
          "Inductance R/L linéaire à courant initial nul ; résistance de cuivre estimée, sans saturation, pertes de noyau ou couplage magnétique.",
      },
      {
        inductance,
        resistance: Math.max(0.02, Math.sqrt(inductance * 1000)),
        ratedCurrent: 0.5,
      },
      ["vishay-e-series"],
    );
  }
  for (const resistance of [1000, 4700, 10000, 47000, 100000])
    for (const beta of [3435, 3950]) {
      ctx.variant(
        "ntc",
        `ntc-${token(resistance)}ohm-b${beta}`,
        {
          name: `NTC ${engineering(resistance, "Ω")} · B${beta}`,
          category: "Capteurs résistifs",
          packageName: "Thermistance radiale générique",
          description:
            "NTC générique : loi bêta référencée à 25 °C, autoéchauffement et thermique concentrée estimés. Dispersion et courbe fabricant non importées.",
        },
        { resistance, beta },
        ["vishay-e-series"],
      );
    }
  ctx.put(
    definition(
      {
        id: "photoresistor",
        name: "Photorésistance LDR · éclairement réglable",
        kind: "photoresistor",
        category: "Capteurs résistifs",
        packageName: "LDR radiale générique · disque 5 mm",
        color: "#ad8b52",
        width: 5,
        depth: 3,
        height: 6,
        pins: pair(2.54),
        parameters: [
          parameter("resistance", "Résistance à 10 lux", "Ω", 10000, 10, 1e8),
          parameter("illuminance", "Éclairement", "lx", 10, 0, 100000),
          parameter("gamma", "Exposant de sensibilité", "", 0.7, 0.1, 2),
          parameter(
            "darkResistance",
            "Résistance d’obscurité",
            "Ω",
            1e6,
            10,
            1e12,
          ),
        ],
        thermal: thermal(200, 0.05, 100),
        description:
          "Photorésistance générique estimée : R = min(Robscurité, R10 × (10 / lux)^gamma). Éclairement fixe réglable, obscurité traitée explicitement. Aucun délai, spectre, bruit ou modèle fabricant.",
      },
      ["renesas-photoresistor"],
    ),
  );
}
