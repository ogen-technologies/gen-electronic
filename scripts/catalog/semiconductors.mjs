import { definition, pair, parameter, thermal, token } from "./shared.mjs";

export function semiconductors(ctx) {
  for (const voltage of [
    2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10,
    12, 15, 18, 24, 33,
  ]) {
    ctx.put(
      definition(
        {
          id: `zener-${token(voltage)}v`,
          name: `Diode Zener ${voltage} V · 0,5 W`,
          kind: "zener",
          category: "Diodes et Zener",
          packageName: "Axiale DO-35 générique · pas 7,62 mm",
          color: "#986747",
          width: 4,
          depth: 2,
          height: 2,
          pins: pair(7.62, ["A", "K"]),
          parameters: [
            parameter(
              "breakdownVoltage",
              "Tension Zener",
              "V",
              voltage,
              1,
              200,
            ),
            parameter("forwardVoltage", "Seuil direct", "V", 0.7, 0.1, 3),
            parameter(
              "dynamicResistance",
              "Résistance dynamique estimée",
              "Ω",
              5,
              0.01,
              1000,
            ),
            parameter("ratedPower", "Puissance indicative", "W", 0.5, 0.05, 10),
          ],
          thermal: thermal(300, 0.04, 175),
          electricalModel: "piecewise",
          description:
            "Zener unidirectionnelle : conduction directe A→K et avalanche inverse K→A, seuils et résistance dynamique estimés. Sans coude de faible courant, bruit, tolérance de tension, coefficient de température ou courbe constructeur.",
        },
        ["vishay-zener"],
      ),
    );
  }
  for (const [id, name, forwardVoltage, ratedCurrent, rd] of [
    ["signal-fast", "Diode silicium de signal · 150 mA", 0.65, 0.15, 2],
    ["rectifier-1a", "Diode de redressement silicium · 1 A", 0.7, 1, 0.1],
    ["rectifier-3a", "Diode de redressement silicium · 3 A", 0.8, 3, 0.08],
    ["schottky-signal", "Diode Schottky de signal · 200 mA", 0.25, 0.2, 1],
    ["schottky-1a", "Diode Schottky de puissance · 1 A", 0.35, 1, 0.1],
    ["schottky-5a", "Diode Schottky de puissance · 5 A", 0.4, 5, 0.05],
  ])
    ctx.variant(
      "diode",
      `diode-${id}`,
      {
        name,
        category: "Diodes et Zener",
        pins: pair(7.62, ["A", "K"]),
        parameters: [
          parameter(
            "forwardVoltage",
            "Seuil direct",
            "V",
            forwardVoltage,
            0.1,
            3,
          ),
          parameter(
            "ratedCurrent",
            "Courant nominal indicatif",
            "A",
            ratedCurrent,
            0.001,
            100,
          ),
          parameter(
            "dynamicResistance",
            "Résistance dynamique",
            "Ω",
            rd,
            0.001,
            100,
          ),
        ],
        description:
          "Diode générique à seuil direct et résistance dynamique. Courant nominal informatif ; sans avalanche inverse, capacité de jonction, recouvrement ou modèle constructeur.",
      },
      {},
      [id === "signal-fast" ? "vishay-signal-diode" : "vishay-rectifiers"],
    );
  for (const voltage of [1.8, 2.5, 3.3, 5, 6, 9, 12, 15, 24]) {
    ctx.variant(
      voltage >= 5 ? "regulator-7805" : "regulator-ldo",
      `regulator-${token(voltage)}v`,
      {
        name: `Régulateur linéaire ${voltage} V · ${voltage >= 5 ? "1 A" : "300 mA"}`,
        category: "Régulateurs et convertisseurs",
        packageName: "IN / GND / OUT · brochage générique à qualifier",
        description:
          "Régulateur linéaire générique : dropout, résistance de sortie, limitation et courant de repos ; pas de stabilité de boucle, condensateurs minimaux, protection inverse ou coupure thermique implicite.",
      },
      { outputVoltage: voltage, currentLimit: voltage >= 5 ? 1 : 0.3 },
      ["ti-regulator"],
    );
  }
  for (const voltage of [3.3, 5, 9, 12])
    ctx.variant(
      "buck-lm2596",
      `buck-${token(voltage)}v`,
      {
        name: `Abaisseur DC/DC ${voltage} V · 2 A · modèle moyen`,
        category: "Régulateurs et convertisseurs",
      },
      { outputVoltage: voltage, currentLimit: 2 },
      ["ti-buck"],
    );
  for (const [id, threshold, onResistance, current] of [
    ["logic-small", 1.5, 0.15, 1],
    ["logic-power", 1.8, 0.02, 10],
    ["standard-power", 4, 0.08, 10],
  ]) {
    ctx.variant(
      "mosfet-n",
      `mosfet-n-${id}`,
      {
        name: `MOSFET N ${id === "logic-small" ? "signal" : "puissance"} · seuil ${threshold} V`,
        category: "Transistors",
        description:
          "MOSFET N générique, grille à seuil et RDS(on) constant. Le seuil n’est pas une tension garantissant un RDS(on) constructeur ; sans diode de corps, charge de grille, avalanche ou SOA.",
      },
      { threshold, onResistance, ratedCurrent: current },
      ["infineon-mosfet"],
    );
  }
  for (const polarity of ["npn", "pnp"])
    for (const [id, gain, ratedCurrent, onResistance] of [
      ["signal", 150, 0.1, 1],
      ["driver", 80, 1, 0.2],
      ["power", 40, 5, 0.1],
    ]) {
      ctx.variant(
        `bjt-${polarity}`,
        `bjt-${polarity}-${id}`,
        {
          name: `Transistor ${polarity.toUpperCase()} · ${ratedCurrent} A · β ${gain}`,
          category: "Transistors",
        },
        { gain, ratedCurrent, onResistance },
        ["onsemi-bjt"],
      );
    }
  for (const voltage of [3, 5, 12, 24]) {
    const resistance = Number((voltage ** 2 / 0.36).toPrecision(6));
    ctx.variant(
      "relay",
      `relay-${voltage}v-spdt`,
      {
        name: `Relais inverseur SPDT · bobine ${voltage} V`,
        category: "Relais et actionneurs",
      },
      {
        resistance,
        pickupVoltage: voltage * 0.7,
        dropoutVoltage: voltage * 0.3,
      },
      ["omron-switches"],
    );
  }
  for (const [voltage, resistance, k] of [
    [3, 2, 0.006],
    [6, 3, 0.012],
    [12, 4, 0.02],
    [24, 8, 0.04],
  ]) {
    ctx.variant(
      "motor",
      `motor-dc-${voltage}v`,
      {
        name: `Moteur DC ${voltage} V · modèle R/L/FCEM`,
        category: "Relais et actionneurs",
      },
      { voltageRating: voltage, resistance, motorConstant: k },
      ["ti-motor"],
    );
  }
}
