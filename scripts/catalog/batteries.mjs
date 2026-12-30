import { definition, pair, parameter, thermal } from "./shared.mjs";

// Nominal values are distinct from the estimated OCV endpoints and DC resistance.
// capacity is stored in coulombs: 1 Ah = 3600 C. Dimensions describe the cell,
// not a qualified holder footprint. Cylinders lie horizontally along the X axis.
export function batteries(ctx) {
  const make = ({
    id,
    name,
    chemistry,
    nominal,
    full,
    empty,
    ah,
    resistance,
    size,
    shape = "cylinder",
    rechargeable = false,
    refs,
    note = "Capacité indicative de profil générique, dépendante du courant, de la température et de la tension d’arrêt.",
  }) => {
    const [width, depth, height] = size;
    ctx.put(
      definition(
        {
          id: `battery-${id}`,
          name: `${rechargeable ? "Accumulateur" : "Pile"} ${name} · ${nominal} V`,
          kind: "battery",
          category: rechargeable
            ? "Accumulateurs et batteries"
            : "Piles primaires",
          packageName: `${shape === "coin" ? "Bouton" : shape === "cylinder" ? "Cylindrique horizontal" : "Bloc / poche"} · ${width} × ${depth} × ${height} mm · raccordement générique`,
          color: rechargeable ? "#507e99" : "#a18142",
          width,
          depth,
          height,
          pins: pair(
            shape === "coin"
              ? width * 0.8
              : shape === "block"
                ? width * 0.5
                : width - 2,
            ["+", "−"],
            "power",
          ),
          parameters: [
            parameter(
              "nominalVoltage",
              "Tension nominale / OCV à 50 %",
              "V",
              nominal,
              0.1,
              100,
            ),
            parameter(
              "fullVoltage",
              "OCV estimée à pleine charge",
              "V",
              full,
              0.1,
              120,
            ),
            parameter(
              "emptyVoltage",
              "OCV estimée en fin de capacité",
              "V",
              empty,
              0.01,
              100,
            ),
            parameter(
              "capacity",
              "Capacité nominale (1 Ah = 3600 C)",
              "C",
              Number((ah * 3600).toPrecision(10)),
              0.001,
              3.6e7,
            ),
            parameter(
              "stateOfCharge",
              "État de charge initial (0 à 1)",
              "",
              1,
              0,
              1,
            ),
            parameter(
              "internalResistance",
              "Résistance interne DC estimée",
              "Ω",
              resistance,
              0.0001,
              1000,
            ),
            parameter(
              "rechargeable",
              "Rechargeable (0 non / 1 oui)",
              "",
              Number(rechargeable),
              Number(rechargeable),
              Number(rechargeable),
            ),
          ],
          thermal: thermal(
            Math.max(0.5, 150 / Math.sqrt(width * depth)),
            Math.max(0.2, width * depth * height * 0.0015),
            rechargeable ? 60 : 55,
          ),
          electricalModel: "functional",
          description: `${chemistry}. ${ah * 1000} mAh (${Number((ah * 3600).toPrecision(10))} C). ${note} Modèle original de Thévenin : OCV/SOC linéaire en deux segments, comptage coulombique implicite et pertes I²R ; résistance DC, OCV et thermique estimées. ${rechargeable ? "Charge acceptée dans le domaine 0–100 %, sans chargeur ni BMS implicite." : "Pile non rechargeable : une recharge forcée arrête l’analyse."} Le dépassement de capacité arrête l’analyse ; aucune protection physique n’est inventée. Sans vieillissement, relaxation, passivation, loi de Peukert ou emballement thermique. Dimensions de cellule nue ; contacts du support à qualifier.`,
        },
        [...refs, "ti-battery-gauging"],
      ),
    );
  };
  for (const [id, name, ah, resistance, length, diameter, ref] of [
    [
      "alkaline-aaaa",
      "AAAA / LR8D425 alcaline",
      0.6,
      0.4,
      42.5,
      8.3,
      "duracell-formats",
    ],
    [
      "alkaline-aaa",
      "AAA / LR03 alcaline",
      1.1,
      0.25,
      44.5,
      10.5,
      "energizer-aaa",
    ],
    ["alkaline-aa", "AA / LR6 alcaline", 2.5, 0.2, 50.5, 14.5, "energizer-aa"],
    [
      "alkaline-c",
      "C / LR14 alcaline",
      7.5,
      0.12,
      50,
      26.2,
      "duracell-formats",
    ],
    [
      "alkaline-d",
      "D / LR20 alcaline",
      15,
      0.1,
      61.5,
      34.2,
      "duracell-formats",
    ],
    [
      "alkaline-a23",
      "A23 / 8LR932 alcaline",
      0.055,
      20,
      28.5,
      10.3,
      "duracell-formats",
    ],
  ]) {
    const nominal = id.endsWith("a23") ? 12 : 1.5;
    make({
      id,
      name,
      chemistry: "Primaire alcaline Zn/MnO₂",
      nominal,
      full: nominal * 1.06,
      empty: nominal * 0.6,
      ah,
      resistance,
      size: [length, diameter, diameter],
      refs: [ref],
    });
  }
  make({
    id: "alkaline-9v",
    name: "9 V / 6LR61 alcaline",
    chemistry: "Primaire alcaline Zn/MnO₂, six éléments",
    nominal: 9,
    full: 9.6,
    empty: 5.4,
    ah: 0.5,
    resistance: 1.8,
    size: [26.5, 17.5, 48.5],
    shape: "block",
    refs: ["energizer-9v"],
  });
  for (const [id, name, ah, r, length, diameter] of [
    ["zinc-carbon-aa", "AA / R6 saline", 0.8, 0.5, 50.5, 14.5],
    ["zinc-carbon-aaa", "AAA / R03 saline", 0.35, 0.8, 44.5, 10.5],
    ["zinc-carbon-c", "C / R14 saline", 3, 0.3, 50, 26.2],
    ["zinc-carbon-d", "D / R20 saline", 6, 0.25, 61.5, 34.2],
  ])
    make({
      id,
      name,
      chemistry: "Primaire zinc-carbone / chlorure de zinc ; profil estimé",
      nominal: 1.5,
      full: 1.6,
      empty: 0.9,
      ah,
      resistance: r,
      size: [length, diameter, diameter],
      refs: ["duracell-formats"],
    });
  make({
    id: "zinc-carbon-9v",
    name: "9 V / 6F22 saline",
    chemistry: "Primaire zinc-carbone, six éléments ; profil estimé",
    nominal: 9,
    full: 9.6,
    empty: 5.4,
    ah: 0.3,
    resistance: 3,
    size: [26.5, 17.5, 48.5],
    shape: "block",
    refs: ["energizer-9v"],
  });
  for (const [format, mah, diameter, height, r] of [
    ["CR1216", 25, 12.5, 1.6, 40],
    ["CR1220", 35, 12.5, 2, 35],
    ["CR1616", 55, 16, 1.6, 30],
    ["CR1620", 75, 16, 2, 25],
    ["CR1632", 140, 16, 3.2, 20],
    ["CR2016", 90, 20, 1.6, 25],
    ["CR2025", 165, 20, 2.5, 20],
    ["CR2032", 225, 20, 3.2, 15],
    ["CR2330", 265, 23, 3, 12],
    ["CR2450", 620, 24.5, 5, 10],
    ["CR2477", 1000, 24.5, 7.7, 8],
  ])
    make({
      id: format.toLowerCase(),
      name: `${format} lithium`,
      chemistry: "Primaire lithium-dioxyde de manganèse Li/MnO₂",
      nominal: 3,
      full: 3.2,
      empty: 2,
      ah: mah / 1000,
      resistance: r,
      size: [diameter, diameter, height],
      shape: "coin",
      refs: ["panasonic-primary"],
      note: "Capacité nominale documentaire à faible drain et 20 °C jusqu’à 2 V ; résistance DC et courbe OCV estimées.",
    });
  make({
    id: "cr123a",
    name: "CR123A / CR17345 lithium",
    chemistry: "Primaire Li/MnO₂",
    nominal: 3,
    full: 3.2,
    empty: 2,
    ah: 1.5,
    resistance: 0.15,
    size: [34.5, 17, 17],
    refs: ["energizer-cr123"],
    note: "Capacité documentaire à 100 Ω et 21 °C jusqu’à 2 V. La PTC de la cellule de référence n’est pas reproduite.",
  });
  make({
    id: "cr2",
    name: "CR2 lithium",
    chemistry: "Primaire Li/MnO₂ ; profil estimé",
    nominal: 3,
    full: 3.2,
    empty: 2,
    ah: 0.75,
    resistance: 0.3,
    size: [27, 15.6, 15.6],
    refs: ["panasonic-primary"],
  });
  make({
    id: "lr44",
    name: "LR44 / AG13 alcaline",
    chemistry: "Primaire Zn/MnO₂",
    nominal: 1.5,
    full: 1.55,
    empty: 0.9,
    ah: 0.175,
    resistance: 10,
    size: [11.6, 11.6, 5.4],
    shape: "coin",
    refs: ["energizer-lr44"],
    note: "Capacité documentaire à 6,8 kΩ, 21 °C et arrêt 0,9 V ; l’impédance AC publiée ne qualifie pas la résistance DC du modèle.",
  });
  make({
    id: "sr44",
    name: "SR44 / 357 oxyde d’argent",
    chemistry: "Primaire zinc-oxyde d’argent Zn/Ag₂O",
    nominal: 1.55,
    full: 1.6,
    empty: 1.3,
    ah: 0.175,
    resistance: 5,
    size: [11.6, 11.6, 5.4],
    shape: "coin",
    refs: ["energizer-sr44"],
    note: "Capacité documentaire à 6,5 kΩ et 21 °C jusqu’à 1,3 V.",
  });
  make({
    id: "zinc-air-675",
    name: "675 / PR44 zinc-air",
    chemistry: "Primaire zinc-air Zn/O₂",
    nominal: 1.45,
    full: 1.5,
    empty: 1.05,
    ah: 0.55,
    resistance: 3,
    size: [11.6, 11.6, 5.4],
    shape: "coin",
    refs: ["rayovac-zinc-air"],
    note: "Capacité générique estimée. Modèle supposant une cellule déjà activée et suffisamment aérée ; diffusion d’oxygène et consommation après activation non simulées.",
  });
  for (const [id, name, ah, length, diameter, r] of [
    ["lisocl2-half-aa", "½ AA Li-SOCl₂", 1.2, 25.2, 14.6, 8],
    ["lisocl2-aa", "AA / LS14500 Li-SOCl₂", 2.6, 50.3, 14.6, 5],
  ])
    make({
      id,
      name,
      chemistry: "Primaire lithium-chlorure de thionyle Li-SOCl₂",
      nominal: 3.6,
      full: 3.67,
      empty: 2,
      ah,
      resistance: r,
      size: [length, diameter, diameter],
      refs: ["saft-primary"],
      note: "Capacité nominale de la famille LS ; paramètres DC/thermiques estimés. Passivation, retard de tension et réserve d’impulsion non modélisés.",
    });
  for (const [format, ah, length, diameter] of [
    ["aaa", 0.75, 44.5, 10.5],
    ["aa", 1.9, 50.4, 14.35],
    ["c", 4, 50, 26.2],
    ["d", 8, 61.5, 34.2],
  ]) {
    make({
      id: `nimh-${format}`,
      name: `${format.toUpperCase()} NiMH`,
      chemistry: "Secondaire nickel-hydrure métallique NiMH",
      nominal: 1.2,
      full: 1.4,
      empty: 1,
      ah,
      resistance: 0.04,
      size: [length, diameter, diameter],
      rechargeable: true,
      refs: ["panasonic-nimh"],
      note:
        format === "aa"
          ? "Capacité minimale documentaire du BK-3MCC : 1900 mAh. Résistance DC estimée ; une impédance AC à 1 kHz ne lui est pas substituée."
          : "Capacité, dimensions et résistance DC de profil générique estimées.",
    });
  }
  make({
    id: "nimh-9v",
    name: "PP3 NiMH · sept éléments",
    chemistry: "Secondaire NiMH, sept éléments en série",
    nominal: 8.4,
    full: 9.8,
    empty: 7,
    ah: 0.2,
    resistance: 1,
    size: [26.5, 17.5, 48.5],
    shape: "block",
    rechargeable: true,
    refs: ["panasonic-nimh"],
  });
  make({
    id: "nicd-aa",
    name: "AA NiCd",
    chemistry: "Secondaire nickel-cadmium NiCd ; profil générique estimé",
    nominal: 1.2,
    full: 1.4,
    empty: 1,
    ah: 0.6,
    resistance: 0.04,
    size: [50.5, 14.5, 14.5],
    rechargeable: true,
    refs: ["ti-battery-gauging"],
  });
  for (const [format, ah, length, diameter] of [
    ["14500", 0.8, 50, 14],
    ["16340", 0.65, 34, 16],
    ["18650", 3, 65, 18],
    ["21700", 4.1, 70, 21],
    ["26650", 4.5, 65, 26],
  ]) {
    make({
      id: `liion-${format}`,
      name: `${format} Li-ion`,
      chemistry:
        "Secondaire lithium-ion ; élément nu sans protection intégrée dans le modèle",
      nominal: 3.6,
      full: 4.2,
      empty: 3,
      ah,
      resistance: format === "18650" || format === "21700" ? 0.035 : 0.06,
      size: [length, diameter, diameter],
      rechargeable: true,
      refs: ["murata-lithium-ion"],
    });
  }
  for (const [mah, width, depth, height] of [
    [500, 30, 20, 5],
    [1000, 50, 30, 6],
    [2000, 60, 40, 8],
  ]) {
    make({
      id: `lipo-${mah}mah`,
      name: `LiPo 1S ${mah} mAh`,
      chemistry:
        "Secondaire lithium-ion polymère en poche, dimensions génériques estimées",
      nominal: 3.7,
      full: 4.2,
      empty: 3,
      ah: mah / 1000,
      resistance: (0.08 * 500) / mah,
      size: [width, depth, height],
      shape: "block",
      rechargeable: true,
      refs: ["ti-battery-gauging"],
    });
  }
  make({
    id: "lifepo4-18650",
    name: "18650 LiFePO₄",
    chemistry:
      "Secondaire lithium-fer-phosphate LFP, plateau OCV grossièrement approché",
    nominal: 3.2,
    full: 3.6,
    empty: 2.5,
    ah: 1.1,
    resistance: 0.04,
    size: [65, 18, 18],
    rechargeable: true,
    refs: ["murata-lithium-ion"],
  });
  make({
    id: "lifepo4-26650",
    name: "26650 LiFePO₄",
    chemistry:
      "Secondaire lithium-fer-phosphate LFP, plateau OCV grossièrement approché",
    nominal: 3.2,
    full: 3.6,
    empty: 2.5,
    ah: 3,
    resistance: 0.02,
    size: [66, 26, 26],
    rechargeable: true,
    refs: ["murata-lithium-ion"],
  });
  make({
    id: "lead-6v",
    name: "Plomb AGM / VRLA · 6 V 1,2 Ah",
    chemistry:
      "Secondaire plomb-acide étanche AGM, trois éléments ; profil estimé",
    nominal: 6,
    full: 6.4,
    empty: 5.25,
    ah: 1.2,
    resistance: 0.08,
    size: [97, 25, 54],
    shape: "block",
    rechargeable: true,
    refs: ["yuasa-lead"],
  });
  make({
    id: "lead-12v",
    name: "Plomb AGM / VRLA · 12 V 7 Ah",
    chemistry: "Secondaire plomb-acide étanche AGM, six éléments",
    nominal: 12,
    full: 12.8,
    empty: 10.5,
    ah: 7,
    resistance: 0.025,
    size: [151, 65, 97.5],
    shape: "block",
    rechargeable: true,
    refs: ["yuasa-lead"],
    note: "Capacité documentaire au régime 20 heures, dimensions hors-tout. Loi de Peukert, tension de charge flottante et dégradation non reproduites ; empreinte à deux raccordements de banc.",
  });
}
