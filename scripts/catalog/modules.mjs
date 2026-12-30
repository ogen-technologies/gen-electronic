import { definition, dip, parameter, pin, row } from "./shared.mjs";

// Actual IC pin names where cited; generic breakout/module dimensions are explicitly identified.
// A new MCU must never inherit the ESP32 PWM bench merely because it is a microcontroller.
export function modules(ctx) {
  const geometry = (properties, refs) =>
    ctx.put(
      definition(
        {
          category: "Circuits et modules · implantation",
          kind: "module",
          electricalModel: "geometry",
          color: "#3b6260",
          ...properties,
          description: `${properties.description} Implantation et connexions uniquement ; le moteur refuse sa simulation. Aucun firmware, bus, protocole ou comportement analogique n’est exécuté.`,
        },
        refs,
      ),
    );
  geometry(
    {
      id: "ic-74hc595",
      name: "74HC595 · registre à décalage 8 bits",
      width: 6.35,
      depth: 19.3,
      height: 4,
      pins: dip([
        "QB",
        "QC",
        "QD",
        "QE",
        "QF",
        "QG",
        "QH",
        "GND",
        "QH’",
        "SRCLR",
        "SRCLK",
        "RCLK",
        "OE",
        "SER",
        "QA",
        "VCC",
      ]),
      packageName: "DIP16 · brochage SN74HC595 · pastilles génériques",
      description:
        "Registre série-parallèle à verrou de sortie et sortie trois états.",
    },
    ["ti-shift-register"],
  );
  geometry(
    {
      id: "ic-ads1115-smd",
      name: "ADS1115 · CAN 16 bits I²C",
      width: 3,
      depth: 3,
      height: 1.1,
      pins: dip(
        [
          "ADDR",
          "ALERT/RDY",
          "GND",
          "AIN0",
          "AIN1",
          "AIN2",
          "AIN3",
          "VDD",
          "SDA",
          "SCL",
        ],
        4.4,
      ).map((p) => ({ ...p, y: (p.y / 2.54) * 0.5 })),
      packageName: "VSSOP10 · pas 0,5 mm · pads génériques",
      description:
        "Convertisseur analogique-numérique ADS1115 à quatre entrées, alimentation et broches de sélection d’adresse.",
    },
    ["ti-adc"],
  );
  geometry(
    {
      id: "ic-ina219-smd",
      name: "INA219 · moniteur de courant I²C",
      width: 3,
      depth: 3,
      height: 1.1,
      pins: dip(["IN+", "IN−", "GND", "VS", "SCL", "SDA", "A0", "A1"], 4.4).map(
        (p) => ({ ...p, y: (p.y / 2.54) * 0.65 }),
      ),
      packageName: "MSOP8 · pas 0,65 mm · pads génériques",
      description:
        "Moniteur différentiel de shunt INA219. Le shunt externe n’est pas ajouté automatiquement.",
    },
    ["ti-current-monitor"],
  );
  geometry(
    {
      id: "ic-ds3231-smd",
      name: "DS3231 · horloge RTC I²C et entrée pile",
      width: 7.5,
      depth: 10.3,
      height: 2.65,
      pins: dip(
        [
          "32KHZ",
          "VCC",
          "INT/SQW",
          "RST",
          "NC5",
          "NC6",
          "NC7",
          "NC8",
          "NC9",
          "NC10",
          "NC11",
          "NC12",
          "GND",
          "VBAT",
          "SDA",
          "SCL",
        ],
        9.4,
      ).map((p) => ({ ...p, y: (p.y / 2.54) * 1.27 })),
      packageName: "SO16 large · pas 1,27 mm · pads génériques",
      description:
        "Horloge compensée à entrée VBAT indépendante ; broches NC conservées et nommées.",
    },
    ["adi-rtc"],
  );
  geometry(
    {
      id: "sensor-bme280-smd",
      name: "BME280 · pression / humidité / température",
      kind: "sensor",
      width: 2.5,
      depth: 2.5,
      height: 0.93,
      pins: [
        pin(1, "GND", -1, -0.975),
        pin(2, "CSB", -1, -0.325),
        pin(3, "SDI/SDA", -1, 0.325),
        pin(4, "SCK/SCL", -1, 0.975),
        pin(5, "GND", 1, 0.975),
        pin(6, "VDDIO", 1, 0.325),
        pin(7, "SDO", 1, -0.325),
        pin(8, "VDD", 1, -0.975),
      ],
      packageName: "LGA8 · corps 2,5 × 2,5 × 0,93 mm · pads génériques",
      description:
        "Capteur BME280, brochage du circuit nu et alimentations distinctes VDD/VDDIO.",
    },
    ["bosch-bme280"],
  );
  for (const [id, name, names, refs, description] of [
    [
      "breakout-ads1115",
      "Module CAN ADS1115 · interface générique",
      [
        "VDD",
        "GND",
        "SCL",
        "SDA",
        "ADDR",
        "ALERT",
        "AIN0",
        "AIN1",
        "AIN2",
        "AIN3",
      ],
      ["ti-adc"],
      "Breakout générique ADS1115 : nom et ordre des bornes propres à ce modèle, sans correspondance promise avec une carte du commerce.",
    ],
    [
      "breakout-ina219",
      "Module de mesure INA219 · interface générique",
      ["VCC", "GND", "SCL", "SDA", "VIN+", "VIN−"],
      ["ti-current-monitor"],
      "Interface générique de mesure de courant et de tension. Ni shunt ni résistance de contact simulés.",
    ],
    [
      "breakout-bme280",
      "Module capteur BME280 · I²C/SPI générique",
      ["VCC", "GND", "SCL", "SDA", "CSB", "SDO"],
      ["bosch-bme280"],
      "Module générique BME280. Régulateur et adaptation de niveau de cartes commerciales non implicites.",
    ],
    [
      "breakout-ds3231",
      "Module RTC DS3231 · interface générique",
      ["VCC", "GND", "SCL", "SDA", "SQW", "32KHZ", "VBAT"],
      ["adi-rtc"],
      "Module RTC générique avec entrée VBAT accessible ; aucune pile ou recharge automatiquement connectée.",
    ],
  ])
    geometry(
      {
        id,
        name,
        pins: row(names),
        width: names.length * 2.54 + 3,
        depth: 15,
        height: 5,
        packageName: "Module original · pas 2,54 mm · implantation générique",
        description,
      },
      refs,
    );
  geometry(
    {
      id: "raspberry-pi-pico",
      name: "Raspberry Pi Pico · RP2040 · implantation",
      kind: "module",
      width: 21,
      depth: 51,
      height: 4,
      pins: dip(
        [
          "GP0",
          "GP1",
          "GND",
          "GP2",
          "GP3",
          "GP4",
          "GP5",
          "GND",
          "GP6",
          "GP7",
          "GP8",
          "GP9",
          "GND",
          "GP10",
          "GP11",
          "GP12",
          "GP13",
          "GND",
          "GP14",
          "GP15",
          "GP16",
          "GP17",
          "GND",
          "GP18",
          "GP19",
          "GP20",
          "GP21",
          "GND",
          "GP22",
          "RUN",
          "GP26/ADC0",
          "GP27/ADC1",
          "AGND",
          "GP28/ADC2",
          "ADC_VREF",
          "3V3_OUT",
          "3V3_EN",
          "GND",
          "VSYS",
          "VBUS",
        ],
        17.78,
      ),
      packageName: "Module 40 broches · rangées 17,78 mm · pas 2,54 mm",
      description:
        "Pico RP2040 : brochage des 40 connexions latérales, points SWD supplémentaires exclus. Empreinte générique des rangées traversantes.",
    },
    ["raspberry-pi-pico"],
  );
  for (const frequency of [32768, 4e6, 8e6, 12e6, 16e6, 20e6])
    ctx.variant(
      "crystal",
      `crystal-${frequency}hz`,
      {
        name: `Quartz ${frequency === 32768 ? "32,768 kHz" : `${frequency / 1e6} MHz`} · implantation`,
        category: "Quartz et horloges",
        parameters: [
          parameter(
            "frequency",
            "Fréquence nominale informative",
            "Hz",
            frequency,
            1000,
            1e8,
          ),
        ],
        description:
          "Quartz générique, implantation seule. Fréquence indiquée à titre informatif ; modèle motionnel RLC, capacité de charge et ESR fabricant requis pour simuler une oscillation.",
      },
      {},
      ["adi-rtc"],
    );
}
