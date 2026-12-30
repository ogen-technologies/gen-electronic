// Original generic parameter variants. No manufacturer model or footprint qualification is implied.
import { readFileSync, writeFileSync } from "node:fs";
import { enrichCatalog } from "./catalog/index.mjs";
const path = new URL("../data/catalog/components.json", import.meta.url);
const catalog = JSON.parse(readFileSync(path, "utf8"));
const put = (part) => {
  const i = catalog.findIndex((d) => d.id === part.id);
  if (i < 0) catalog.push(part);
  else catalog[i] = part;
};
const base = (id) => structuredClone(catalog.find((d) => d.id === id));
const param = (key, label, unit, initial, min, max) => ({
  key,
  label,
  unit,
  initial,
  min,
  max,
});
const tvs = base("tvs");
Object.assign(tvs, {
  electricalModel: "piecewise",
  description:
    "TVS bidirectionnelle générique : écrêtage symétrique par seuil et résistance dynamique. Modèle non qualifié.",
  parameters: [
    param("breakdownVoltage", "Seuil d’avalanche", "V", 15, 1, 400),
    param("dynamicResistance", "Résistance dynamique", "Ω", 0.5, 0.01, 100),
    param("ratedPower", "Puissance nominale continue", "W", 1, 0.05, 100),
  ],
  thermal: {
    resistance: 65,
    capacity: 0.12,
    maxTemperature: 175,
    fidelity: "estimated",
  },
});
put(tvs);
const ptc = base("ptc");
Object.assign(ptc, {
  electricalModel: "estimated",
  description:
    "PTC réarmable générique, résistance dépendante de la température et thermique RC. Transition lissée, sans courbe fabricant.",
  parameters: [
    param("resistance", "Résistance à froid", "Ω", 0.2, 0.01, 100),
    param("tripTemperature", "Température de transition", "°C", 90, 40, 180),
    param("transitionWidth", "Largeur de transition", "K", 5, 0.5, 30),
    param(
      "tripMultiplier",
      "Facteur de résistance à chaud",
      "",
      1000,
      10,
      100000,
    ),
  ],
  thermal: {
    resistance: 100,
    capacity: 0.2,
    maxTemperature: 150,
    fidelity: "estimated",
  },
});
put(ptc);
const motor = base("motor");
Object.assign(motor, {
  electricalModel: "functional",
  description:
    "Moteur DC à aimants permanents : bobinage R/L, force contre-électromotrice, inertie, frottement et charge mécanique constante. Unités SI.",
  parameters: [
    param("resistance", "Résistance de bobinage", "Ω", 4, 0.05, 1000),
    param("inductance", "Inductance de bobinage", "H", 0.002, 0.000001, 1),
    param("motorConstant", "Constante couple / FCEM", "N·m/A", 0.02, 0.0001, 2),
    param("inertia", "Inertie du rotor", "kg·m²", 0.00002, 0.0000001, 1),
    param("friction", "Frottement visqueux", "N·m·s", 0.00001, 0.00000001, 1),
    param("loadTorque", "Couple résistant constant", "N·m", 0, 0, 10),
    param("voltageRating", "Tension nominale", "V", 12, 1, 100),
  ],
  thermal: {
    resistance: 15,
    capacity: 8,
    maxTemperature: 120,
    fidelity: "estimated",
  },
});
put(motor);
const thermal = (resistance, capacity, maxTemperature) => ({
  resistance,
  capacity,
  maxTemperature,
  fidelity: "estimated",
});
const profile = (id, properties) => {
  const d = base(id);
  Object.assign(d, properties);
  put(d);
};
const regulatorParameters = (voltage, dropout) => [
  param("outputVoltage", "Tension régulée", "V", voltage, 0.5, 48),
  param("dropoutVoltage", "Marge minimale entrée-sortie", "V", dropout, 0, 10),
  param("outputResistance", "Résistance de sortie", "Ω", 0.05, 0.001, 10),
  param("currentLimit", "Limite de courant", "A", 1, 0.001, 30),
  param("quiescentCurrent", "Courant de repos", "A", 0.005, 0, 1),
];
for (const [id, voltage, dropout] of [
  ["regulator-7805", 5, 2],
  ["regulator-ldo", 3.3, 0.3],
]) {
  profile(id, {
    electricalModel: "functional",
    parameters: regulatorParameters(voltage, dropout),
    pins: [
      { id: "1", name: "IN", x: -2.54, y: 0, role: "power" },
      { id: "2", name: "GND", x: 0, y: 0, role: "power" },
      { id: "3", name: "OUT", x: 2.54, y: 0, role: "power" },
    ],
    thermal: thermal(40, 0.5, 150),
    description:
      "Régulateur linéaire fonctionnel : marge de tension, résistance de sortie, limitation et courant de repos. Courants conservés entre entrée, sortie et masse ; pas de modèle constructeur ni arrêt thermique.",
  });
}
profile("buck-lm2596", {
  kind: "buck",
  name: "Abaisseur DC · modèle moyen",
  electricalModel: "functional",
  packageName: "Module générique · quatre connexions",
  pins: [
    { id: "1", name: "IN+", x: -5.08, y: -2.54, role: "power" },
    { id: "2", name: "IN−", x: -5.08, y: 2.54, role: "power" },
    { id: "3", name: "OUT+", x: 5.08, y: -2.54, role: "power" },
    { id: "4", name: "OUT−", x: 5.08, y: 2.54, role: "power" },
  ],
  width: 15,
  depth: 10,
  parameters: [
    ...regulatorParameters(5, 0.5),
    param("efficiency", "Rendement", "", 0.9, 0.05, 1),
    param("undervoltage", "Seuil de sous-tension", "V", 1, 0.1, 100),
  ],
  thermal: thermal(25, 1, 125),
  description:
    "Convertisseur abaisseur à modèle moyen : puissance entrée/sortie selon rendement, marge, courant limité et sous-tension. Il ne reproduit ni un LM2596 précis, ni sa fréquence de découpage ou ses ondulations.",
});
for (const [id, polarity] of [
  ["bjt-npn", 1],
  ["bjt-pnp", -1],
]) {
  profile(id, {
    electricalModel: "piecewise",
    pins: [
      { id: "1", name: "B", x: -2.54, y: 0, role: "input" },
      { id: "2", name: "C", x: 0, y: 0, role: "passive" },
      { id: "3", name: "E", x: 2.54, y: 0, role: "passive" },
    ],
    parameters: [
      param("polarity", "Polarité (+1 NPN / −1 PNP)", "", polarity, -1, 1),
      param("gain", "Gain courant β", "", 100, 1, 1000),
      param("baseVoltage", "Seuil base-émetteur", "V", 0.65, 0.1, 2),
      param(
        "baseResistance",
        "Résistance dynamique de base",
        "Ω",
        10,
        0.1,
        10000,
      ),
      param("saturationVoltage", "Tension de saturation", "V", 0.1, 0, 2),
      param(
        "onResistance",
        "Résistance dynamique de saturation",
        "Ω",
        0.2,
        0.01,
        100,
      ),
      param("ratedCurrent", "Courant nominal", "A", 0.2, 0.001, 100),
    ],
    thermal: thermal(180, 0.08, 150),
    description:
      "BJT générique B-C-E par morceaux : courant de base, gain, coupure et saturation. Courants de bornes conservés. Brochage générique à vérifier ; sans charges stockées, effet Early ou avalanche.",
  });
}
profile("bridge", {
  electricalModel: "piecewise",
  parameters: [
    param("forwardVoltage", "Seuil par diode", "V", 0.7, 0.1, 3),
    param(
      "dynamicResistance",
      "Résistance dynamique par diode",
      "Ω",
      0.1,
      0.001,
      10,
    ),
    param("ratedCurrent", "Courant nominal", "A", 2, 0.01, 100),
  ],
  pins: [
    { id: "1", name: "AC1", x: -3.81, y: 0, role: "passive" },
    { id: "2", name: "AC2", x: -1.27, y: 0, role: "passive" },
    { id: "3", name: "+", x: 1.27, y: 0, role: "power" },
    { id: "4", name: "−", x: 3.81, y: 0, role: "power" },
  ],
  thermal: thermal(50, 0.5, 150),
  description:
    "Pont de Graetz générique à quatre diodes par morceaux. Redressement des deux alternances et dissipation des quatre jonctions ; sans recouvrement inverse ni parasites.",
});
profile("relay", {
  electricalModel: "functional",
  parameters: [
    param("resistance", "Résistance de bobine", "Ω", 70, 1, 100000),
    param("inductance", "Inductance de bobine", "H", 0.05, 0.00001, 10),
    param("pickupVoltage", "Tension d’attraction", "V", 3.5, 0.1, 100),
    param("dropoutVoltage", "Tension de relâchement", "V", 1.5, 0.01, 100),
    param("operateTime", "Délai d’attraction", "s", 0.005, 0.0001, 1),
    param("releaseTime", "Délai de relâchement", "s", 0.003, 0.0001, 1),
    param(
      "contactResistance",
      "Résistance des contacts",
      "Ω",
      0.05,
      0.001,
      100,
    ),
  ],
  pins: [
    { id: "1", name: "A1", x: -5.08, y: -3.81, role: "passive" },
    { id: "2", name: "A2", x: -5.08, y: 3.81, role: "passive" },
    { id: "3", name: "COM", x: 5.08, y: 0, role: "passive" },
    { id: "4", name: "NO", x: 5.08, y: -3.81, role: "passive" },
    { id: "5", name: "NC", x: 5.08, y: 3.81, role: "passive" },
  ],
  thermal: thermal(65, 1, 125),
  description:
    "Relais inverseur générique : bobine R/L, attraction et relâchement avec hystérésis et délais. Contacts résistifs, sans rebond ni arc électrique.",
});
profile("opamp", {
  electricalModel: "functional",
  parameters: [
    param("openLoopGain", "Gain en boucle ouverte", "", 100000, 1, 10000000),
    param("inputResistance", "Résistance différentielle", "Ω", 1e8, 1000, 1e12),
    param("outputResistance", "Résistance de sortie", "Ω", 25, 0.1, 1000),
    param("lowHeadroom", "Marge au rail inférieur", "V", 0.01, 0, 10),
    param("highHeadroom", "Marge au rail supérieur", "V", 1.5, 0, 10),
    param("currentLimit", "Courant de sortie maximal", "A", 0.02, 0.0001, 10),
    param("quiescentCurrent", "Courant de repos", "A", 0.001, 0, 1),
  ],
  thermal: thermal(100, 0.2, 150),
  pins: base("opamp").pins.map((p) => ({
    ...p,
    name: { 2: "IN−", 3: "IN+", 4: "V−", 6: "OUT", 7: "V+" }[p.id] ?? "NC",
    role:
      { 2: "input", 3: "input", 4: "power", 6: "output", 7: "power" }[p.id] ??
      "passive",
  })),
  description:
    "Amplificateur opérationnel générique DIP8 : gain, résistance différentielle, saturation aux rails et courant limité. Broches actives 2/3/4/6/7 ; sans bande passante, slew rate ou compensation.",
});
profile("optocoupler", {
  name: "Optocoupleur à phototransistor",
  electricalModel: "functional",
  packageName: "DIP4 générique · à qualifier",
  width: 7,
  depth: 5,
  pins: [
    { id: "1", name: "A", x: -3.81, y: -1.27, role: "passive" },
    { id: "2", name: "K", x: -3.81, y: 1.27, role: "passive" },
    { id: "3", name: "E", x: 3.81, y: 1.27, role: "passive" },
    { id: "4", name: "C", x: 3.81, y: -1.27, role: "passive" },
  ],
  parameters: [
    param("forwardVoltage", "Seuil de la LED", "V", 1.2, 0.1, 4),
    param("dynamicResistance", "Résistance dynamique LED", "Ω", 20, 0.1, 1000),
    param("ctr", "Rapport courant CTR", "", 0.5, 0, 10),
    param(
      "responseTime",
      "Constante de réponse optique",
      "s",
      0.00001,
      1e-9,
      1,
    ),
    param("saturationVoltage", "Tension de saturation C-E", "V", 0.1, 0, 2),
    param("onResistance", "Résistance en saturation", "Ω", 20, 0.1, 10000),
  ],
  thermal: thermal(150, 0.12, 125),
  description:
    "Optocoupleur générique à LED et phototransistor : CTR, réponse optique du premier ordre et saturation. Les deux côtés restent électriquement isolés ; chaque îlot doit avoir une référence pour l’analyse. Sans qualification d’isolement, dispersion constructeur ou vieillissement.",
});
profile("timer", {
  name: "Temporisateur 555 · modèle fonctionnel",
  electricalModel: "functional",
  packageName: "DIP8 générique · à qualifier",
  width: 7,
  depth: 10,
  pins: Array.from({ length: 8 }, (_, i) => ({
    id: String(i + 1),
    name: ["GND", "TRIG", "OUT", "RESET", "CTRL", "THRES", "DISCH", "VCC"][i],
    x: i < 4 ? -3.81 : 3.81,
    y: (i < 4 ? i : 7 - i) * 2.54 - 3.81,
    role: [0, 7].includes(i) ? "power" : i === 2 ? "output" : "input",
  })),
  parameters: [
    param("minimumSupply", "Tension minimale du modèle", "V", 4.5, 1, 20),
    param("resetVoltage", "Seuil de remise à zéro", "V", 0.7, 0.1, 2),
    param(
      "dividerResistance",
      "Résistance du diviseur interne",
      "Ω",
      5000,
      100,
      1e6,
    ),
    param("inputResistance", "Résistance des entrées", "Ω", 1e9, 1e6, 1e12),
    param("highDrop", "Chute de sortie haute", "V", 1.2, 0, 5),
    param("outputResistance", "Résistance de sortie", "Ω", 20, 0.1, 1000),
    param("currentLimit", "Limite du courant de sortie", "A", 0.2, 0.001, 1),
    param("dischargeResistance", "Résistance de décharge", "Ω", 20, 0.1, 1000),
    param("quiescentCurrent", "Courant de repos", "A", 0.003, 0, 0.1),
  ],
  thermal: thermal(100, 0.2, 125),
  description:
    "555 générique : diviseur, seuils de déclenchement/fin, bascule mémorisée, RESET prioritaire, sortie limitée et transistor de décharge. Commutation évaluée au pas temporel depuis le dernier état convergé. Fixer un pas suffisamment fin ; pas de modèle transistoriel, de délais de propagation ou de qualification NE555 implicite.",
});
const label = (value, unit) =>
  value >= 1e6
    ? `${value / 1e6} M${unit}`
    : value >= 1000
      ? `${value / 1000} k${unit}`
      : `${value} ${unit}`;
for (const resistance of [
  10, 22, 47, 100, 220, 330, 470, 680, 1000, 2200, 3300, 4700, 6800, 10000,
  22000, 47000, 100000, 220000, 470000, 1000000,
]) {
  const d = base("resistor");
  d.id = `resistor-${resistance}ohm`;
  d.name = `Résistance ${label(resistance, "Ω")} · ¼ W`;
  d.parameters.find((p) => p.key === "resistance").initial = resistance;
  put(d);
}
for (const [ohm, power] of [
  [0.1, 5],
  [1, 5],
  [4.7, 5],
  [10, 10],
  [12, 25],
  [22, 10],
  [47, 10],
  [100, 5],
]) {
  const d = base("resistor-power");
  d.id = `power-${ohm.toString().replace(".", "p")}ohm-${power}w`;
  d.name = `Résistance ${ohm} Ω · ${power} W`;
  d.parameters.find((p) => p.key === "resistance").initial = ohm;
  d.parameters.find((p) => p.key === "ratedPower").initial = power;
  put(d);
}
for (const [capacitance, name] of [
  [1e-11, "10 pF"],
  [2.2e-11, "22 pF"],
  [4.7e-11, "47 pF"],
  [1e-10, "100 pF"],
  [1e-9, "1 nF"],
  [1e-8, "10 nF"],
  [1e-7, "100 nF"],
  [1e-6, "1 µF"],
  [4.7e-6, "4,7 µF"],
]) {
  const d = base("capacitor");
  d.id = `ceramic-${name.replaceAll(" ", "").replace("µ", "u").replace(",", "p")}`;
  d.name = `Condensateur céramique ${name}`;
  d.parameters.find((p) => p.key === "capacitance").initial = capacitance;
  put(d);
}
for (const [capacitance, name] of [
  [1e-5, "10"],
  [2.2e-5, "22"],
  [4.7e-5, "47"],
  [0.0001, "100"],
  [0.00022, "220"],
  [0.00047, "470"],
  [0.001, "1000"],
  [0.0022, "2200"],
]) {
  const d = base("electrolytic");
  d.id = `electrolytic-${name}uf`;
  d.name = `Électrolytique ${name} µF · 50 V`;
  d.parameters.find((p) => p.key === "capacitance").initial = capacitance;
  put(d);
}
for (const [inductance, name] of [
  [1e-6, "1"],
  [1e-5, "10"],
  [4.7e-5, "47"],
  [1e-4, "100"],
  [4.7e-4, "470"],
  [1e-3, "1000"],
]) {
  const d = base("inductor");
  d.id = `inductor-${name}uh`;
  d.name = `Inductance ${name} µH`;
  d.parameters.find((p) => p.key === "inductance").initial = inductance;
  put(d);
}
for (const [color, name, vf] of [
  ["#54d8a0", "verte", 2.1],
  ["#5398f3", "bleue", 3],
  ["#edd66a", "jaune", 2.05],
  ["#e7efed", "blanche", 3.2],
]) {
  const d = base("led");
  d.id = `led-${name}`;
  d.name = `LED ${name} · 5 mm`;
  d.color = color;
  d.parameters.find((p) => p.key === "forwardVoltage").initial = vf;
  put(d);
}
for (const current of [0.1, 0.25, 0.5, 1, 2, 3, 5, 10]) {
  const d = base("fuse");
  d.id = `fuse-${current.toString().replace(".", "p")}a`;
  d.name = `Fusible ${current} A · 5 × 20`;
  d.parameters.find((p) => p.key === "ratedCurrent").initial = current;
  d.description +=
    " Le seuil I²t initial doit être remplacé par une courbe du composant choisi.";
  put(d);
}
for (const voltage of [5, 12, 24, 33, 48]) {
  const d = base("tvs");
  d.id = `tvs-${voltage}v`;
  d.name = `TVS bidirectionnelle · seuil ${voltage} V`;
  d.parameters.find((p) => p.key === "breakdownVoltage").initial = voltage;
  put(d);
}
enrichCatalog(catalog);
const output = JSON.stringify(catalog, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (readFileSync(path, "utf8") !== output)
    throw Error("Catalogue périmé : exécuter node scripts/extend-catalog.mjs");
} else writeFileSync(path, output);
console.log(
  `${catalog.length} définitions, dont ${catalog.filter((d) => d.kind === "battery").length} piles/accumulateurs et ${catalog.filter((d) => d.kind.startsWith("switch")).length} interrupteurs.`,
);
