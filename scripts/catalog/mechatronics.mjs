import { definition, parameter as p, row, thermal } from "./shared.mjs";
// Original modules: these footprints and generic models are not drop-in vendor replacements.
export function mechatronics(ctx) {
  const put = (id, name, kind, pins, parameters, refs, extra = {}) =>
    ctx.put(
      definition(
        {
          id,
          name,
          kind,
          pins: row(pins),
          parameters: [...new Map(parameters.map((s) => [s.key, s])).values()],
          category: "Robotique et environnement",
          width: 30,
          depth: 22,
          height: 12,
          color: "#277d73",
          packageName: "Module générique · brochage à vérifier",
          description:
            "Modèle fonctionnel couplé à la scène physique ; valeurs estimées, sans qualification constructeur.",
          ...extra,
        },
        refs,
      ),
    );
  const supply = (voltage = 5, min = 2) => [
    p("nominalVoltage", "Alimentation nominale", "V", voltage, 1, 48),
    p("minVoltage", "Seuil de fonctionnement", "V", min, 0.5, 48),
    p("supplyCurrent", "Consommation au repos", "A", 0.005, 0.000001, 1),
  ];
  for (const [columns, rows] of [
    [16, 2],
    [20, 4],
  ])
    for (const bus of ["parallel", "i2c"]) {
      put(
        `lcd-${columns}${rows}-${bus}`,
        `LCD${columns === 16 ? "1602" : "2004"} ${columns}×${rows} · ${bus === "i2c" ? "I²C PCF8574" : "HD44780 parallèle"}`,
        `lcd_${bus}`,
        bus === "i2c"
          ? ["VCC", "GND", "SDA", "SCL"]
          : [
              "VSS",
              "VDD",
              "VO",
              "RS",
              "RW",
              "E",
              "D0",
              "D1",
              "D2",
              "D3",
              "D4",
              "D5",
              "D6",
              "D7",
              "LED+",
              "LED-",
            ],
        [
          ...supply(5, 2.5),
          p("columns", "Colonnes", "", columns, columns, columns),
          p("rows", "Lignes", "", rows, rows, rows),
          ...(bus === "i2c"
            ? [p("address", "Adresse I²C (7 bits)", "", 39, 32, 63)]
            : [
                p(
                  "resistance",
                  "Résistance logique équivalente",
                  "Ω",
                  10000,
                  1000,
                  1e6,
                ),
                p(
                  "backlightResistance",
                  "Résistance rétroéclairage intégrée",
                  "Ω",
                  100,
                  20,
                  1000,
                ),
              ]),
        ],
        ["lcd-hd44780", ...(bus === "i2c" ? ["pcf8574"] : [])],
        {
          category: "Écrans et affichage",
          width: columns === 16 ? 80 : 98,
          depth: rows === 2 ? 36 : 60,
          height: 12,
          description:
            "LCD à commandes HD44780 : initialisation 4/8 bits, DDRAM, CGRAM, curseur et affichage. Écriture seule (RW=GND), temporisations respectées. Backpack I²C : P0=RS P1=RW P2=E P3=BL P4..7=D4..7. Module générique, alimentation 5 V ; logique de commande 3,3 V estimée.",
        },
      );
    }
  for (const height of [32, 64])
    put(
      `oled-128${height}-i2c`,
      `OLED 128×${height} · SSD1306 I²C`,
      "oled_i2c",
      ["VCC", "GND", "SDA", "SCL"],
      [
        ...supply(3.3, 2.5),
        p("address", "Adresse I²C (7 bits)", "", 60, 60, 61),
        p("pixelHeight", "Lignes de pixels", "px", height, height, height),
      ],
      ["ssd1306"],
      {
        category: "Écrans et affichage",
        width: 27,
        depth: height === 64 ? 27 : 12,
        height: 5,
        color: "#172f42",
        description:
          "OLED monochrome SSD1306, vraie GDDRAM, adressage horizontal/vertical/page, inversion et orientation. Programme natif Wire supporté ; défilement matériel explicitement refusé.",
      },
    );
  put(
    "led-matrix-max7219",
    "Matrice LED 8×8 · MAX7219 (GPIO)",
    "led_matrix",
    ["VCC", "GND", "DIN", "CLK", "LOAD"],
    [
      ...supply(5, 4.5),
      p("inputHigh", "Seuil des entrées série", "V", 3.5, 2, 4),
      p("ledCurrent", "Courant par LED", "A", 0.005, 0.0001, 0.02),
    ],
    ["max7219"],
    {
      category: "Écrans et affichage",
      width: 32,
      depth: 32,
      height: 14,
      color: "#b53238",
      description:
        "Registres MAX7219 pilotés par fronts GPIO (bit banging), shutdown, test, scan limit. Mode matrice sans décodage. SPI matériel et chaînage non pris en charge.",
    },
  );
  put(
    "logic-buffer-3v3-5v",
    "Adaptateur logique 3,3 → 5 V · 3 canaux HCT",
    "logic_buffer",
    ["VCC", "GND", "IN1", "IN2", "IN3", "OUT1", "OUT2", "OUT3"],
    [
      p("inputHigh", "Seuil TTL", "V", 2, 1.5, 2.5),
      p("outputResistance", "Impédance de sortie estimée", "Ω", 40, 10, 200),
    ],
    ["hct-buffer"],
    {
      category: "Logique et interfaces",
      description:
        "Module générique à trois buffers toujours activés, entrées TTL 3,3 V et sorties alimentées en 5 V. Puissance et courants de sortie conservés ; sans OE ni retard de propagation, brochage original distinct du SN74HCT125.",
    },
  );
  for (const commonAnode of [0, 1])
    for (const color of ["rouge", "vert"])
      put(
        `seven-segment-${commonAnode ? "anode" : "cathode"}-${color}`,
        `LED 7 segments ${color} · ${commonAnode ? "anode" : "cathode"} commune`,
        "seven_segment",
        ["a", "b", "c", "d", "e", "f", "g", "dp", "COM1", "COM2"],
        [
          p(
            "commonAnode",
            "Anode commune",
            "",
            commonAnode,
            commonAnode,
            commonAnode,
          ),
          p(
            "forwardVoltage",
            "Seuil LED",
            "V",
            color === "rouge" ? 1.9 : 2.1,
            1.2,
            4,
          ),
          p(
            "resistance",
            "Résistance série par segment (intégrée au modèle)",
            "Ω",
            150,
            10,
            10000,
          ),
        ],
        ["max7219"],
        {
          category: "Écrans et affichage",
          width: 12.7,
          depth: 19,
          height: 8,
          color: color === "rouge" ? "#ae333b" : "#39a767",
          description:
            "Afficheur générique, segments a..g et point décimal, deux communs liés. Chaque segment inclut la résistance réglable du modèle ; prévoir les résistances réelles au montage.",
        },
      );
  for (const [id, name, type, extra, refs] of [
    [
      "laser-receiver",
      "Récepteur de barrière laser",
      1,
      [p("manual", "Sortie sans placement", "", 1, 0, 1)],
      ["beam-receiver"],
    ],
    [
      "pir-hcsr501",
      "Détecteur de mouvement PIR · HC-SR501 générique",
      2,
      [
        p("range", "Portée", "m", 7, 0.1, 12),
        p("fieldOfView", "Champ de vision", "°", 110, 10, 160),
        p("holdTime", "Maintien après mouvement", "s", 5, 0.01, 200),
      ],
      ["pir-module"],
    ],
    [
      "distance-analog",
      "Télémètre analogique générique",
      3,
      [
        p("range", "Distance pleine échelle", "m", 2, 0.1, 10),
        p("minimumRange", "Distance minimale", "m", 0.05, 0.01, 0.5),
        p("distance", "Distance sans placement", "m", 1, 0.02, 10),
      ],
      ["pir-module"],
    ],
    [
      "soil-capacitive",
      "Humidité du sol · capacitif SEN0193 générique",
      4,
      [
        p("dryVoltage", "Calibration sol sec", "V", 2.8, 0, 3.3),
        p("wetVoltage", "Calibration sol humide", "V", 1.2, 0, 3.3),
      ],
      ["soil-sen0193"],
    ],
    [
      "water-float",
      "Contact flotteur de niveau · module logique",
      5,
      [p("threshold", "Niveau de déclenchement", "", 0.2, 0, 1)],
      ["water-flow"],
    ],
    [
      "water-flow-yfs201",
      "Débitmètre Hall · YF-S201 générique",
      6,
      [p("pulsesPerLitre", "Facteur de calibration", "imp/L", 450, 1, 5000)],
      ["water-flow"],
    ],
    [
      "rain-analog",
      "Capteur de pluie · module analogique",
      7,
      [p("rainScale", "Pleine échelle pluie", "mm/h", 10, 0.1, 500)],
      ["water-flow"],
    ],
    [
      "light-analog",
      "Capteur de lumière · module analogique",
      8,
      [],
      ["solar-panel"],
    ],
    [
      "temperature-tmp36",
      "Température analogique · TMP36 générique",
      9,
      [],
      ["tmp36"],
    ],
    [
      "mechanical-limit",
      "Fin de course · module logique",
      10,
      [p("range", "Distance de contact", "m", 0.01, 0.001, 0.1)],
      ["linear-actuators"],
    ],
  ])
    put(
      id,
      name,
      "world_sensor",
      ["VCC", "GND", "OUT"],
      [
        ...supply(
          [2, 6].includes(type) ? 5 : 3.3,
          [2, 6].includes(type) ? 4.5 : type === 9 ? 2.7 : 2,
        ),
        ...(type === 9
          ? [
              p(
                "supplyCurrent",
                "Consommation au repos",
                "A",
                0.00005,
                0.000001,
                1,
              ),
            ]
          : []),
        p("sensorType", "Type de capteur", "", type, type, type),
        p("outputHigh", "Niveau de sortie maximal", "V", 3.3, 0.5, 5),
        p("outputResistance", "Impédance de sortie", "Ω", 100, 1, 10000),
        p("manual", "Entrée sans liaison physique", "", 0, 0, 1),
        ...extra,
      ],
      refs,
      {
        category: "Capteurs de terrain",
        description: `${name}. Sortie électrique couplée à la scène, utilisable par digitalRead/analogRead. OUT 3,3 V par défaut ; les versions réelles 5 V nécessitent une adaptation. Paramètres et transfert génériques.`,
      },
    );
  put(
    "ultrasonic-hcsr04",
    "Ultrasons · HC-SR04 générique",
    "ultrasonic",
    ["VCC", "GND", "TRIG", "ECHO"],
    [
      ...supply(5, 4.5),
      p("supplyCurrent", "Consommation au repos", "A", 0.015, 0.001, 0.1),
      p("range", "Portée", "m", 4, 0.1, 10),
      p("minimumRange", "Zone aveugle", "m", 0.02, 0.01, 0.5),
      p("outputHigh", "Niveau ECHO", "V", 5, 3, 5),
      p("outputResistance", "Impédance de sortie", "Ω", 100, 10, 1000),
    ],
    ["ultrasonic-hcsr04"],
    {
      category: "Capteurs de terrain",
      description:
        "TRIG ≥10 µs, ECHO temporisé selon aller-retour acoustique et température. Objets opaques, rayon central ; pas de diffraction. ECHO 5 V : diviseur obligatoire pour ESP32.",
    },
  );
  for (const [id, name, voltage, resistance] of [
    ["laser-5v", "Module laser rouge 5 V", 5, 120],
    ["laser-3v3", "Module laser rouge 3,3 V", 3.3, 56],
  ])
    put(
      id,
      name,
      "laser",
      ["+", "-"],
      [
        p("forwardVoltage", "Seuil de conduction", "V", 2.2, 1, 4),
        p("resistance", "Résistance série", "Ω", resistance, 10, 10000),
        p("range", "Portée du modèle", "m", 5, 0.1, 20),
        p("beamRadius", "Tolérance d’alignement", "m", 0.02, 0.001, 0.2),
        p("nominalVoltage", "Tension nominale", "V", voltage, voltage, voltage),
      ],
      ["laser-module"],
      {
        category: "Optique et détection",
        width: 12,
        depth: 6,
        height: 6,
        color: "#b64541",
        description:
          "Émetteur générique limité en courant par résistance. Direction et obstruction du faisceau dans Scène. Paramètres optiques estimés ; aucun modèle de sécurité laser.",
      },
    );
  for (const voltage of [5, 12, 24])
    for (const type of ["pump", "valve"])
      put(
        `${type}-${voltage}v`,
        `${type === "pump" ? "Pompe à eau DC" : "Électrovanne normalement fermée"} ${voltage} V`,
        type,
        ["+", "-"],
        [
          p(
            "nominalVoltage",
            "Tension nominale",
            "V",
            voltage,
            voltage,
            voltage,
          ),
          p("minVoltage", "Tension d’ouverture", "V", voltage * 0.65, 0.5, 48),
          p(
            "resistance",
            "Résistance de charge",
            "Ω",
            voltage / (type === "pump" ? 0.5 : 0.25),
            0.1,
            1000,
          ),
          p(
            "flowRate",
            "Débit nominal à hauteur nulle",
            "L/min",
            type === "pump" ? 3 : 6,
            0.01,
            100,
          ),
        ],
        ["water-flow"],
        {
          category: "Hydraulique",
          width: type === "pump" ? 35 : 30,
          depth: 25,
          height: 30,
          thermal: thermal(30, 8, 80),
          description:
            "Charge électrique DC et transfert d’eau conservatif par liaison entre réservoirs/sol/toiture. Débit moyen, sans pression ni coup de bélier. Commande de puissance et diode de roue libre externes nécessaires en réel.",
        },
      );
  for (const stroke of [0.05, 0.1, 0.2, 0.3])
    put(
      `linear-actuator-${stroke * 1000}mm`,
      `Vérin DC 12 V · course ${stroke * 1000} mm`,
      "linear_actuator",
      ["M+", "M-"],
      [
        p("nominalVoltage", "Tension nominale", "V", 12, 3, 48),
        p("resistance", "Résistance de bobinage", "Ω", 6, 0.1, 100),
        p("stroke", "Course", "m", stroke, stroke, stroke),
        p("initialPosition", "Position initiale", "m", 0, 0, stroke),
        p("speed", "Vitesse à vide", "m/s", 0.015, 0.0001, 0.5),
        p("stallForce", "Force de blocage estimée", "N", 150, 1, 5000),
        p("loadForce", "Effort résistant", "N", 20, 0, 5000),
        p(
          "mechanicalTimeConstant",
          "Constante mécanique estimée",
          "s",
          0.05,
          0.001,
          10,
        ),
      ],
      ["linear-actuators"],
      {
        category: "Mécanique robotique",
        width: 60,
        depth: 18,
        height: 20,
        color: "#89959a",
        description:
          "Vérin DC réversible, force-vitesse linéaire estimée, course limitée, courant de blocage et contre-EMF. Peut déplacer un bloc dans Scène. Sans collision mécanique ni flexion.",
      },
    );
  for (const [id, name, travel, speed] of [
    ["servo-micro-180", "Micro-servomoteur 180° · SG90 générique", 180, 300],
    ["servo-metal-180", "Servomoteur métal 180° · MG996 générique", 180, 240],
    ["servo-270", "Servomoteur positionnel 270°", 270, 180],
  ])
    put(
      id,
      name,
      "servo",
      ["VCC", "GND", "PWM"],
      [
        ...supply(5, 4),
        p("travel", "Débattement", "°", travel, travel, travel),
        p("speed", "Vitesse maximale", "°/s", speed, 1, 1000),
        p("minPulse", "Impulsion minimale", "s", 0.0005, 0.0003, 0.001),
        p("maxPulse", "Impulsion maximale", "s", 0.0025, 0.002, 0.003),
        p("movingCurrent", "Courant de déplacement", "A", 0.25, 0.01, 3),
        p("initialPosition", "Angle initial", "°", 0, 0, travel),
      ],
      ["linear-actuators"],
      {
        category: "Mécanique robotique",
        width: 23,
        depth: 13,
        height: 29,
        color: "#286ca9",
        description:
          "Servo positionnel : largeur des vraies impulsions GPIO/LEDC → angle, vitesse limitée et consommation. Couplage de rotation à un bloc. Couple et inertie estimés.",
      },
    );
  for (const microsteps of [1, 8, 16, 32])
    put(
      `stepper-axis-${microsteps}`,
      `Axe pas-à-pas STEP/DIR · micro-pas 1/${microsteps}`,
      "stepper_driver",
      ["VM", "GND", "VDD", "STEP", "DIR", "SLEEP", "EN"],
      [
        ...supply(12, 6),
        p("stepsPerRevolution", "Pas entiers par tour", "", 200, 20, 1000),
        p(
          "microsteps",
          "Division de pas",
          "",
          microsteps,
          microsteps,
          microsteps,
        ),
        p("coilCurrent", "Courant moyen de maintien", "A", 0.4, 0.01, 3),
        p("initialPosition", "Angle initial", "°", 0, -360, 360),
      ],
      ["linear-actuators"],
      {
        category: "Mécanique robotique",
        width: 42,
        depth: 42,
        height: 45,
        color: "#474f57",
        description:
          "Assemblage moteur + driver générique, EN actif bas, SLEEP actif haut, fronts STEP et DIR. Angle cumulatif et charge électrique moyenne ; pas de pertes de pas ni de maillage mécanique.",
      },
    );
  put(
    "hbridge-module",
    "Pont en H · moteur/vérin réversible",
    "hbridge",
    ["VM", "GND", "VDD", "IN_A", "IN_B", "EN_PWM", "OUT_A", "OUT_B"],
    [p("onResistance", "Résistance de chaque demi-pont", "Ω", 0.2, 0.01, 10)],
    ["motor-bridge"],
    {
      category: "Mécanique robotique",
      width: 30,
      depth: 25,
      height: 12,
      thermal: thermal(50, 0.8, 150),
      description:
        "Un canal générique, impédance MOS et puissance conservées ; EN bas haute impédance, IN_A/IN_B direction, PWM via vraies broches. Brochage distinct du TB6612/L298 commercial.",
    },
  );
  for (const [voltage, power] of [
    [6, 1],
    [6, 3],
    [6, 6],
    [12, 10],
    [12, 20],
    [18, 30],
    [18, 50],
    [24, 100],
  ])
    put(
      `solar-panel-${voltage}v-${power}w`,
      `Panneau photovoltaïque ${voltage} V · ${power} W STC`,
      "solar_panel",
      ["PV+", "PV-"],
      [
        p(
          "openCircuitVoltage",
          "Tension à vide STC",
          "V",
          voltage * 1.22,
          1,
          60,
        ),
        p(
          "shortCircuitCurrent",
          "Courant de court-circuit STC",
          "A",
          (power / voltage) * 1.08,
          0.001,
          20,
        ),
        p(
          "diodeVoltage",
          "Tension de diode équivalente",
          "V",
          voltage * 0.065,
          0.05,
          5,
        ),
        p("shuntResistance", "Résistance shunt", "Ω", 10000, 10, 1e7),
        p(
          "voltageTempco",
          "Coefficient de tension",
          "V/K",
          -voltage * 0.0032,
          -0.2,
          0,
        ),
        p("irradiance", "Ensoleillement sans scène", "W/m²", 1000, 0, 1500),
      ],
      ["solar-panel"],
      {
        category: "Énergie solaire",
        width: 45,
        depth: 60,
        height: 3,
        color: "#284980",
        description:
          "Courbe I-V à une diode sans résistance série, paramètres STC estimés ; W indique la classe nominale, pas une puissance garantie. Irradiance et température de cellule couplées à la météo de Scène. Ombrage électrique de sous-chaînes non simulé.",
      },
    );
  for (const [id, name, voltage, limit, vin] of [
    ["liion-1s", "Li-ion 1S", 4.2, 1, 5],
    ["liion-2s", "Li-ion 2S", 8.4, 1, 12],
    ["liion-3s", "Li-ion 3S", 12.6, 2, 16],
    ["lifepo4-1s", "LiFePO₄ 1S", 3.65, 1, 5],
    ["lifepo4-4s", "LiFePO₄ 4S", 14.6, 2, 18],
    ["sla-12v", "plomb 12 V", 14.4, 1, 18],
  ])
    put(
      `solar-charger-${id}`,
      `Chargeur solaire CC/CV · ${name}`,
      "solar_charger",
      ["PV+", "PV-", "BAT+", "BAT-"],
      [
        p("chargeVoltage", "Consigne CV", "V", voltage, 1, 30),
        p("chargeCurrent", "Limite CC", "A", limit, 0.001, 10),
        p("inputRegulation", "Maintien de tension panneau", "V", vin, 1, 48),
        p("inputDroop", "Pente de réduction courant", "Ω", 1, 0.1, 100),
        p("dropoutVoltage", "Marge de conversion abaisseur", "V", 0.3, 0.05, 3),
        p("outputResistance", "Pente CV", "Ω", 0.1, 0.01, 10),
        p("efficiency", "Rendement", "", 0.9, 0.3, 1),
        p("quiescentCurrent", "Consommation entrée", "A", 0.0001, 0, 0.01),
      ],
      ["solar-charge"],
      {
        category: "Énergie solaire",
        width: 30,
        depth: 22,
        height: 9,
        thermal: thermal(40, 2, 110),
        description:
          "Convertisseur abaisseur moyen CC/CV : puissance d’entrée/sortie conservée avec rendement, blocage inverse et réduction de courant par tension panneau. Sans recherche MPPT dynamique, BMS, équilibrage ou terminaison électrochimique.",
      },
    );
}
