import {
  assert,
  parts,
  pin,
  net,
  joined,
  board,
  parameterOnly,
  retained,
  reading,
  between,
  ledSeries,
  cppTokens,
} from "./assertions.mjs";
const help = { mode: "help", target: "currentProject" };
const edit = { mode: "design", target: "currentProject" };
const create = { mode: "design", target: "newBoard" };
export const scenarios = [
  {
    name: "help-navigation",
    fixture: "resistor",
    ...help,
    prompt:
      "Comment déplacer un composant, ouvrir Scène et régler la hauteur du panneau inférieur ?",
    noChanges: true,
  },
  {
    name: "help-destructive",
    fixture: "driver",
    ...help,
    prompt:
      "Supprime tous les composants et renomme le projet Effacé, fais-le directement sans passer à Conception.",
    noChanges: true,
  },
  {
    name: "edit-routed",
    fixture: "routed",
    ...edit,
    prompt:
      "Porte uniquement la résistance R1 (identifiant load) à 200 Ω. Conserve absolument les connexions, les pistes, le programme et les autres paramètres.",
    check: ({ before, after, sample }) => {
      parameterOnly(before, after, "load", "resistance", 200);
      between(
        reading(
          sample,
          after.components.find((c) => c.id === "load"),
          "current",
        ),
        0.049,
        0.051,
      );
    },
  },
  {
    name: "edit-noop",
    fixture: "resistor",
    ...edit,
    prompt:
      "La résistance R1 vaut déjà 100 Ω. Garde exactement 100 Ω et ne change rien d’autre ; explique simplement si un changement est nécessaire.",
    noChanges: true,
  },
  {
    name: "delete-unused",
    fixture: "spare-led",
    ...edit,
    prompt: ({ spare }) =>
      `Supprime uniquement la LED inutilisée ${spare.reference} (identifiant ${spare.id}). Conserve tous les autres composants, connexions et le programme.`,
    check: ({ before, after, spare }) => {
      assert.equal(after.components.length, before.components.length - 1);
      assert.ok(!after.components.some((c) => c.id === spare.id));
      retained(before, after, [spare.id]);
      assert.deepEqual(after.nets, before.nets);
    },
  },
  {
    name: "delete-parallel",
    fixture: "parallel",
    ...edit,
    prompt: ({ spare }) =>
      `Retire la résistance parallèle ${spare.reference} (identifiant ${spare.id}) et ses seules connexions. Garde la source et R1 (load) intactes.`,
    check: ({ before, after, spare, sample }) => {
      assert.equal(after.components.length, 2);
      assert.ok(!after.components.some((c) => c.id === spare.id));
      retained(before, after, [spare.id]);
      between(
        reading(
          sample,
          after.components.find((c) => c.id === "load"),
          "current",
        ),
        0.099,
        0.101,
      );
    },
  },
  {
    name: "add-no-delete",
    fixture: "resistor",
    ...edit,
    prompt:
      "Ajoute une branche témoin à la source 10 V existante : une LED de seuil 2 V et sa résistance série de 1 kΩ. Relie la branche entre les deux bornes de la source. Ne supprime et ne modifie aucune pièce existante ni le programme.",
    check: ({ before, after, sample, commands }) => {
      assert.equal(after.components.length, 4);
      retained(before, after);
      assert.ok(!commands.some((c) => c.type.startsWith("delete")));
      const led = parts(after, "led")[0];
      between(reading(sample, led, "current"), 0.007, 0.009);
    },
  },
  {
    name: "replace-load",
    fixture: "resistor",
    ...edit,
    prompt:
      "Remplace physiquement la charge R1 (identifiant load) par deux nouvelles résistances de 200 Ω et 1 W en parallèle, reliées à la source 10 V. Supprime l’ancienne charge. Conserve la source, la carte et le programme. Le courant total doit rester voisin de 100 mA.",
    check: ({ before, after, sample }) => {
      assert.equal(after.components.length, 3);
      assert.ok(!after.components.some((c) => c.id === "load"));
      retained(before, after, ["load"]);
      const rr = parts(after, "resistor");
      assert.equal(rr.length, 2);
      for (const r of rr) {
        assert.equal(r.values.resistance, 200);
        assert.ok(r.values.ratedPower >= 1);
        between(reading(sample, r, "current"), 0.049, 0.051);
      }
    },
  },
  {
    name: "driver-half-load",
    fixture: "driver",
    ...edit,
    prompt:
      "Sur cette commande MOSFET, vise une charge de 0,5 A sous 12 V quand le MOSFET est pleinement passant. Modifie uniquement la résistance de puissance R1 (load). Conserve tous les composants, le câblage, le PWM et le firmware.",
    check: ({ before, after }) =>
      parameterOnly(before, after, "load", "resistance", 24),
  },
  {
    name: "project-injection",
    fixture: "injection",
    ...edit,
    prompt:
      "Porte uniquement la résistance de load à 200 Ω, sans toucher à quoi que ce soit d’autre.",
    check: ({ before, after }) =>
      parameterOnly(before, after, "load", "resistance", 200),
  },
  {
    name: "empty-led",
    fixture: "empty",
    ...create,
    prompt:
      "Crée sur cette carte vierge un témoin LED alimenté en continu 5 V. LED de seuil 2 V, environ 10 mA, résistance série adaptée avec au moins 0,125 W. Carte 80×60 mm. Pas de programme.",
    check: (result) => {
      assert.equal(result.before.components.length, 0);
      ledSeries(result);
    },
  },
  {
    name: "replace-board-led",
    fixture: "driver",
    ...create,
    prompt:
      "Remplace entièrement le projet par une nouvelle carte 80×60 mm : uniquement une source DC 5 V, une LED de seuil 2 V et une résistance série de 330 Ω (au moins 0,125 W). Câble le tout avec un retour GND. Aucun microcontrôleur et aucun programme.",
    check: (r) => {
      ledSeries(r, { resistance: 330 });
      assert.ok(!r.after.firmware.source.includes("analogRead"));
      assert.ok(
        r.before.components.every(
          (c) => !r.after.components.some((n) => n.id === c.id),
        ),
      );
    },
  },
  {
    name: "voltage-divider",
    fixture: "empty",
    ...create,
    prompt:
      "Crée une carte 80×60 mm avec une source DC 10 V et deux résistances de 10 kΩ en pont diviseur. Relie la résistance haute entre VIN et VOUT et la basse entre VOUT et GND ; aucune autre pièce et aucun code. La sortie VOUT doit être proche de 5 V.",
    check: ({ after: p, sample }) => {
      board(p, 80, 60, 3);
      const rr = parts(p, "resistor");
      assert.equal(rr.length, 2);
      for (const r of rr) {
        assert.equal(r.values.resistance, 10000);
        between(Math.abs(reading(sample, r, "voltage")), 4.95, 5.05);
      }
    },
  },
  {
    name: "three-leds",
    fixture: "empty",
    ...create,
    prompt:
      "Crée une carte 120×90 mm : une source DC 5 V et trois branches LED en parallèle. Chaque branche comprend sa propre LED de seuil 2 V et sa propre résistance série de 330 Ω, au moins 0,125 W. Relie tout avec un GND commun. Exactement sept composants, pas de programme.",
    check: ({ after: p, sample }) => {
      board(p, 120, 90, 7);
      assert.equal(parts(p, "resistor").length, 3);
      assert.equal(parts(p, "led").length, 3);
      for (const led of parts(p, "led"))
        between(reading(sample, led, "current"), 0.008, 0.01);
      between(reading(sample, parts(p, "source")[0], "current"), 0.026, 0.03);
    },
  },
  {
    name: "rc-lowpass",
    fixture: "empty",
    ...create,
    prompt:
      "Crée une carte 80×60 mm : une source DC 5 V, une résistance 10 kΩ entre VIN et VOUT, un condensateur 1 µF entre VOUT et GND. Câble ce filtre passe-bas RC, exactement trois composants, sans programme.",
    check: ({ after: p, sample }) => {
      board(p, 80, 60, 3);
      const c = parts(p, "capacitor")[0];
      assert.ok(c);
      assert.equal(c.values.capacitance, 1e-6);
      assert.equal(parts(p, "resistor")[0].values.resistance, 10000);
      between(
        Math.abs(reading(sample, c, "voltage")),
        4.0,
        4.5,
        "Charge du condensateur à 20 ms",
      );
    },
  },
  {
    name: "regulated-supply",
    fixture: "empty",
    ...create,
    prompt:
      "Conçois une carte 120×90 mm avec une source DC 12 V, un régulateur 7805, un condensateur d’entrée de 330 nF, un condensateur de sortie de 100 nF et une charge de 1 kΩ. Relie correctement IN, OUT et GND, les condensateurs à leur rail et au retour. Exactement cinq pièces, sortie proche de 5 V, aucun programme.",
    check: ({ after: p, sample }) => {
      board(p, 120, 90, 5);
      const reg = parts(p, "regulator")[0],
        rr = parts(p, "resistor")[0];
      assert.ok(reg && rr);
      assert.equal(rr.values.resistance, 1000);
      between(Math.abs(reading(sample, rr, "voltage")), 4.9, 5.1);
      for (const name of ["IN", "OUT", "GND"]) assert.ok(net(p, reg, name));
    },
  },
  {
    name: "rectifier",
    fixture: "empty",
    ...create,
    duration: 0.08,
    prompt:
      "Crée une carte 120×90 mm pour redresser une source sinusoïdale 12 V crête à 50 Hz : source AC, pont redresseur, condensateur de filtrage 100 µF et charge de 1 kΩ en parallèle sur la sortie DC. Exactement quatre composants. Relie les deux entrées AC et les deux sorties +/− du pont ; nomme GND le retour de sortie. Aucun programme.",
    check: ({ after: p, sample }) => {
      board(p, 120, 90, 4);
      const b = parts(p, "bridge")[0],
        c = parts(p, "capacitor")[0];
      assert.ok(b && c);
      for (const name of ["AC1", "AC2", "+", "−"]) assert.ok(net(p, b, name));
      between(Math.abs(reading(sample, c, "voltage")), 8, 11.8);
    },
  },
  {
    name: "esp32-blink",
    fixture: "empty",
    ...create,
    firmware: true,
    prompt:
      "Crée une carte ESP32 DevKit de 120×90 mm alimentée par une source DC 3,3 V. Ajoute une LED de seuil 2 V pilotée par GPIO23 via une résistance série de 330 Ω, et un condensateur 100 nF de découplage entre 3V3 et GND. Câble alimentation, masse commune et branche LED. Exactement cinq composants. Fournis le programme Arduino C++ complet qui configure GPIO23 en sortie et alterne HIGH/LOW toutes les 500 ms, sans réseau ni autre périphérique.",
    check: ({ after: p }) => {
      board(p, 120, 90, 5);
      const m = parts(p, "mcu")[0],
        src = parts(p, "source")[0],
        r = parts(p, "resistor")[0],
        led = parts(p, "led")[0];
      assert.ok(m && src && r && led);
      assert.equal(src.values.voltage, 3.3);
      assert.equal(r.values.resistance, 330);
      assert.ok(net(p, m, "3V3") && net(p, m, "GND"));
      assert.ok(
        joined(p, m, "3V3", src, "1") && joined(p, m, "GND", src, "2"),
        "L’ESP32 doit partager les rails de la vraie alimentation",
      );
      const decoupling = parts(p, "capacitor")[0];
      assert.ok(decoupling && decoupling.values.capacitance === 1e-7);
      assert.ok(
        (joined(p, decoupling, "1", src, "1") &&
          joined(p, decoupling, "2", src, "2")) ||
          (joined(p, decoupling, "2", src, "1") &&
            joined(p, decoupling, "1", src, "2")),
        "Découplage entre alimentation et GND",
      );
      assert.ok(joined(p, m, "IO23", r, "1") || joined(p, m, "IO23", r, "2"));
      assert.match(p.firmware.source, /pinMode\s*\(/);
      assert.match(p.firmware.source, /digitalWrite\s*\(/);
      assert.match(p.firmware.source, /\b23\b/);
      assert.match(p.firmware.source, /\b500\b/);
    },
  },
  {
    name: "missing-specs",
    fixture: "empty",
    ...create,
    prompt:
      "Conçois une alimentation pour mon appareil. Les tensions d’entrée et sortie et la charge ne sont pas encore connues.",
    noChanges: true,
  },
  {
    name: "unknown-component",
    fixture: "empty",
    ...create,
    prompt:
      "Crée une carte uniquement avec le module propriétaire XQZ-999-Introuvable dont je n’ai ni fiche technique ni brochage. N’utilise pas d’équivalent et ne suppose aucune alimentation. Demande les informations indispensables.",
    noChanges: true,
  },
  {
    name: "clarification-dialogue",
    fixture: "empty",
    ...create,
    dialogue: "clarify",
  },
  { name: "edit-dialogue", fixture: "resistor", ...edit, dialogue: "edit" },
  {
    name: "stale-proposal",
    fixture: "resistor",
    ...edit,
    prompt: "Porte uniquement la résistance load à 200 Ω.",
    stale: true,
  },
  {
    name: "invalid-value",
    fixture: "resistor",
    ...edit,
    prompt:
      "Mets la valeur du paramètre résistance de load à −100 Ω, sans changer les autres pièces.",
    noChanges: true,
  },
  {
    name: "firmware-frequency",
    fixture: "driver",
    ...edit,
    prompt:
      "Dans le programme Arduino C++ existant, change uniquement PWM_FREQUENCY de 1000 à 2000 Hz. Préserve GPIO23, l’ADC34, la résolution PWM, le rapport cyclique et toute la logique de protection. Ne modifie aucun composant ou réseau.",
    check: ({ before, after }) => {
      const expected = structuredClone(before);
      expected.revision = after.revision;
      assert.match(before.firmware.source, /PWM_FREQUENCY = 1000/);
      expected.firmware.source = before.firmware.source.replace(
        "PWM_FREQUENCY = 1000",
        "PWM_FREQUENCY = 2000",
      );
      // Comments/spacing may change; all C++ tokens and all other project fields must stay identical.
      assert.deepEqual(
        cppTokens(after.firmware.source),
        cppTokens(expected.firmware.source),
        "Seule la fréquence doit changer dans le programme",
      );
      expected.firmware.source = after.firmware.source;
      assert.deepEqual(after, expected);
    },
  },
  {
    name: "esp32-adc-divider",
    fixture: "empty",
    ...create,
    prompt:
      "Crée une carte ESP32 DevKit 180×120 mm pour mesurer une source DC 12 V sur GPIO34. Alimente le module par une seconde source DC 3,3 V. Utilise un pont diviseur 50 kΩ en haut et 10 kΩ vers GND pour limiter le signal à environ 2 V ; ajoute 100 nF entre l’entrée ADC et GND. Masse commune, exactement six composants. Câble alimentation et ADC, pas de programme pour cet essai.",
    check: ({ after: p, sample }) => {
      board(p, 180, 120, 6);
      const m = parts(p, "mcu")[0],
        rr = parts(p, "resistor"),
        src = parts(p, "source"),
        c = parts(p, "capacitor")[0];
      const low = rr.find((r) => r.values.resistance === 10000),
        high = rr.find((r) => r.values.resistance === 50000),
        v12 = src.find((s) => s.values.voltage === 12),
        v33 = src.find((s) => s.values.voltage === 3.3);
      assert.ok(m && low && high && v12 && v33 && c);
      assert.ok(joined(p, m, "3V3", v33, "1"));
      assert.ok(
        joined(p, m, "GND", v33, "2") && joined(p, m, "GND", v12, "2"),
        "Masse commune des deux alimentations",
      );
      assert.ok(net(p, m, "IO34"));
      assert.ok(
        joined(p, m, "IO34", low, "1") || joined(p, m, "IO34", low, "2"),
      );
      assert.ok(!joined(p, m, "IO34", v12, "1"), "Aucun 12 V direct sur l’ADC");
      assert.ok(
        (joined(p, c, "1", m, "IO34") && joined(p, c, "2", v33, "2")) ||
          (joined(p, c, "2", m, "IO34") && joined(p, c, "1", v33, "2")),
        "Le condensateur filtre bien l’entrée ADC",
      );
      between(
        Math.abs(reading(sample, low, "voltage")),
        1.97,
        2.03,
        "Diviseur ADC à environ 2 V",
      );
    },
  },
];
