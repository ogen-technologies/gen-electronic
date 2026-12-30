import { useRef, useState } from "react";
import type { DesignIntent } from "../../../../../packages/contracts";
import { createProject, useProjectCreationLocked } from "./workflow";
import { useWorkbench } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { Modal } from "../../ui/Modal";

const examples = [
  [
    "powerDriver",
    "Commande de puissance",
    "ESP32, MOSFET, fusible et sonde NTC",
    "Électronique",
  ],
  [
    "resistorLab",
    "Banc résistif",
    "Alimentation, charge et thermique",
    "Électronique",
  ],
  [
    "motorDriver",
    "Commande de moteur DC",
    "Commande PWM, roue libre et fusible",
    "Électronique",
  ],
  [
    "linearSupply",
    "Alimentation linéaire 5 V",
    "Régulateur, filtrage et charge",
    "Électronique",
  ],
  [
    "rectifierSupply",
    "Redressement AC / DC",
    "Pont de Graetz et filtrage à 50 Hz",
    "Électronique",
  ],
  [
    "timerOscillator",
    "Oscillateur 555",
    "Bascule et réseau RC",
    "Électronique",
  ],
  ["robotArm", "Bras articulé", "Six pivots et repère outil", "Machines"],
  [
    "conveyorCell",
    "Cellule de manutention",
    "Convoyeur, charge et pousseur",
    "Machines",
  ],
  [
    "pneumaticStation",
    "Station pneumatique",
    "Distributeur 5/2 et vérin double effet",
    "Machines",
  ],
  [
    "machineCarriage",
    "Chariot Modbus",
    "Deux ESP32, RS-485 et glissière",
    "Machines",
  ],
  [
    "gardenRobot",
    "Robot de potager",
    "Sol, pompe, vérin et servomoteur",
    "Environnement",
  ],
  [
    "rainwaterSystem",
    "Récupération d’eau",
    "Toiture, cuves, pompe et débitmètre",
    "Environnement",
  ],
  [
    "solarCharging",
    "Recharge solaire",
    "Panneau, chargeur CC/CV et batterie",
    "Environnement",
  ],
  [
    "opticalLab",
    "Barrière optique",
    "Laser, obstacles, capteur PIR et LCD",
    "Environnement",
  ],
  [
    "displayLab",
    "Écrans programmables",
    "LCD I²C, OLED et matrice LED",
    "Environnement",
  ],
] as const;
const searchText = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr");
export function NewProjectDialog({
  initialExamples,
}: {
  initialExamples: boolean;
}) {
  const [fromExample, setFromExample] = useState(initialExamples);
  const [name, setName] = useState("Projet sans titre");
  const [width, setWidth] = useState("120");
  const [height, setHeight] = useState("90");
  const locked = useProjectCreationLocked();
  const pendingEdit = useWorkbench((s) => s.pending);
  const [intent, setIntent] = useState<DesignIntent>({
    name: "Nouvelle carte de puissance",
    template: "powerDriver",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const [query, setQuery] = useState(""),
    [family, setFamily] = useState("Tous");
  const search = useRef<HTMLInputElement>(null);
  const creating = useRef(false);
  const session = useWorkbench((s) => s.session)!;
  const matches = examples.filter(
    ([, name, info, group]) =>
      (family === "Tous" || group === family) &&
      searchText(name + " " + info).includes(searchText(query.trim())),
  );
  const selectedExample = examples.find(([id]) => id === intent.template)!;
  const visibleSelection = matches.includes(selectedExample);
  const circuit = selectedExample[3] === "Électronique";
  const selectExample = ([
    template,
    name,
    ,
    group,
  ]: (typeof examples)[number]) =>
    setIntent({
      name,
      template,
      inputVoltage: template === "solarCharging" ? 6 : 12,
      loadCurrent: template === "timerOscillator" ? 0.02 : 1,
      boardWidth: group === "Électronique" ? 120 : 200,
      boardHeight: group === "Électronique" ? 90 : 140,
    });
  const busy = useWorkbench((s) => s.busy);
  const error = useWorkbench((s) => s.error);
  const field = (key: keyof DesignIntent, value: string) =>
    setIntent((i) => ({
      ...i,
      [key]: ["name", "template"].includes(key) ? value : Number(value),
    }));
  const canCreate =
    !locked &&
    !pendingEdit &&
    (fromExample ? visibleSelection && !!intent.name.trim() : !!name.trim());
  const create = async (saveFirst: boolean) => {
    if (!canCreate || creating.current) return;
    creating.current = true;
    try {
      await createProject(
        fromExample
          ? { type: "example", intent }
          : {
              type: "blank",
              name: name.trim(),
              boardWidth: Number(width),
              boardHeight: Number(height),
            },
        saveFirst,
      );
    } finally {
      creating.current = false;
    }
  };
  const outputVoltage =
    intent.template === "linearSupply"
      ? 5
      : intent.template === "rectifierSupply"
        ? Math.max(0, intent.inputVoltage - 1.4)
        : intent.template === "timerOscillator"
          ? Math.max(0, intent.inputVoltage - 1.2)
          : intent.inputVoltage;
  return (
    <Modal
      title="Nouveau projet"
      className={fromExample ? "example-modal" : "blank-project-modal"}
      wide={fromExample}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create(true);
        }}
      >
        <div
          className="segmented project-start"
          role="group"
          aria-label="Point de départ"
        >
          <button
            type="button"
            aria-pressed={!fromExample}
            className={!fromExample ? "active" : ""}
            disabled={!!busy}
            onClick={() => setFromExample(false)}
          >
            <Icon name="newFile" size={16} /> Projet vide
          </button>
          <button
            type="button"
            aria-pressed={fromExample}
            className={fromExample ? "active" : ""}
            disabled={!!busy}
            onClick={() => setFromExample(true)}
          >
            <Icon name="layers" size={16} /> Depuis un exemple
          </button>
        </div>
        {fromExample ? (
          <div className="example-columns">
            <section
              className="example-browser"
              aria-label="Exemples de projets"
            >
              <div className="example-filters">
                <input
                  ref={search}
                  type="search"
                  aria-label="Rechercher un exemple"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      if (
                        matches.length === 1 &&
                        matches[0] &&
                        !visibleSelection
                      )
                        selectExample(matches[0]);
                    }
                  }}
                  placeholder="Rechercher un exemple…"
                />
                <select
                  aria-label="Famille d’exemples"
                  value={family}
                  onChange={(e) => setFamily(e.target.value)}
                >
                  {["Tous", "Électronique", "Machines", "Environnement"].map(
                    (f) => (
                      <option key={f}>{f}</option>
                    ),
                  )}
                </select>
              </div>
              <div className="example-list">
                {matches.map((item) => (
                  <button
                    key={item[0]}
                    type="button"
                    aria-pressed={intent.template === item[0]}
                    className={
                      intent.template === item[0]
                        ? "template selected"
                        : "template"
                    }
                    onClick={() => selectExample(item)}
                  >
                    <Icon
                      name={
                        item[3] === "Machines"
                          ? "cube"
                          : item[3] === "Électronique"
                            ? "circuit"
                            : "layers"
                      }
                      size={17}
                    />
                    <span>
                      <strong>{item[1]}</strong>
                      <small>{item[2]}</small>
                    </span>
                  </button>
                ))}
                {!matches.length && (
                  <div className="example-empty">
                    <p role="status">Aucun exemple correspondant.</p>
                    <button
                      type="button"
                      className="small-button"
                      onClick={() => {
                        setQuery("");
                        setFamily("Tous");
                        search.current?.focus();
                      }}
                    >
                      Effacer les filtres
                    </button>
                  </div>
                )}
              </div>
            </section>
            {visibleSelection ? (
              <div className="example-settings">
                <h3>{selectedExample[1]}</h3>
                <p>{selectedExample[2]}</p>
                <div className="generation-form">
                  <label>
                    <span>Nom du projet</span>
                    <input
                      required
                      maxLength={160}
                      value={intent.name}
                      onChange={(e) => field("name", e.target.value)}
                    />
                  </label>
                  {circuit && (
                    <div className="form-columns">
                      <label>
                        <span>
                          {intent.template === "rectifierSupply"
                            ? "Tension crête AC"
                            : "Tension d’entrée"}{" "}
                          <small>V</small>
                        </span>
                        <input
                          aria-label={
                            intent.template === "rectifierSupply"
                              ? "Tension crête AC"
                              : "Tension d’entrée"
                          }
                          required
                          type="number"
                          min={
                            intent.template === "linearSupply"
                              ? "7.1"
                              : intent.template === "timerOscillator"
                                ? "4.5"
                                : intent.template === "rectifierSupply"
                                  ? "2"
                                  : "1"
                          }
                          max={
                            intent.template === "timerOscillator" ? "16" : "24"
                          }
                          step=".1"
                          value={intent.inputVoltage}
                          onChange={(e) =>
                            field("inputVoltage", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        <span>
                          {intent.template === "motorDriver"
                            ? "Courant rotor bloqué"
                            : intent.template === "timerOscillator"
                              ? "Charge en sortie haute"
                              : "Courant de charge"}{" "}
                          <small>A</small>
                        </span>
                        <input
                          aria-label={
                            intent.template === "motorDriver"
                              ? "Courant rotor bloqué"
                              : intent.template === "timerOscillator"
                                ? "Charge en sortie haute"
                                : "Courant de charge"
                          }
                          required
                          type="number"
                          min=".01"
                          max={
                            intent.template === "timerOscillator" ? ".1" : "3"
                          }
                          step=".01"
                          value={intent.loadCurrent}
                          onChange={(e) => field("loadCurrent", e.target.value)}
                        />
                      </label>
                    </div>
                  )}
                  <div className="form-columns">
                    <label>
                      <span>
                        Largeur de carte <small>mm</small>
                      </span>
                      <input
                        required
                        type="number"
                        min={selectedExample[3] === "Environnement" ? 160 : 100}
                        max="400"
                        value={intent.boardWidth}
                        onChange={(e) => field("boardWidth", e.target.value)}
                      />
                    </label>
                    <label>
                      <span>
                        Hauteur de carte <small>mm</small>
                      </span>
                      <input
                        required
                        type="number"
                        min={selectedExample[3] === "Environnement" ? 110 : 75}
                        max="400"
                        value={intent.boardHeight}
                        onChange={(e) => field("boardHeight", e.target.value)}
                      />
                    </label>
                  </div>
                </div>
                {circuit && (
                  <div className="generation-summary">
                    <Icon name="spark" size={20} />
                    <div>
                      <strong>
                        {(outputVoltage * intent.loadCurrent).toFixed(1)}{" "}
                        {intent.template === "motorDriver"
                          ? "W au blocage · "
                          : intent.template === "rectifierSupply"
                            ? "W de crête estimés · "
                            : "W de charge · "}
                        {(outputVoltage / (intent.loadCurrent || 1)).toFixed(1)}{" "}
                        Ω
                      </strong>
                      <p>
                        Schéma connecté, placement initial et paramètres de
                        simulation. Routage disponible dans l’atelier.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              matches.length > 0 && (
                <p className="pane-empty">
                  Sélectionnez un exemple pour régler ses paramètres.
                </p>
              )
            )}
          </div>
        ) : (
          <div className="blank-project-fields generation-form">
            <p>Commencez avec une carte sans composants ni connexions.</p>
            <label>
              <span>Nom du projet</span>
              <input
                data-initial-focus
                required
                maxLength={160}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <details
              onInvalidCapture={(event) => {
                event.currentTarget.open = true;
              }}
            >
              <summary>
                Dimensions de la carte{" "}
                <span>
                  {width || "…"} × {height || "…"} mm
                </span>
              </summary>
              <div className="form-columns">
                <label>
                  <span>
                    Largeur <small>mm</small>
                  </span>
                  <input
                    type="number"
                    required
                    min="20"
                    max="1000"
                    step="any"
                    value={width}
                    onChange={(e) => setWidth(e.target.value)}
                  />
                </label>
                <label>
                  <span>
                    Hauteur <small>mm</small>
                  </span>
                  <input
                    type="number"
                    required
                    min="20"
                    max="1000"
                    step="any"
                    value={height}
                    onChange={(e) => setHeight(e.target.value)}
                  />
                </label>
              </div>
            </details>
          </div>
        )}
        {session.dirty && (
          <p className="project-unsaved" role="note">
            « {session.project.name} » contient des modifications non
            enregistrées.
          </p>
        )}
        {error && (
          <p className="inline-warning" role="alert">
            {error}
          </p>
        )}
        <div className="modal-footer">
          <button
            type="button"
            className="small-button"
            onClick={() => useWorkbench.setState({ dialog: null })}
          >
            Annuler
          </button>
          {session.dirty && (
            <button
              type="button"
              className="secondary-button"
              disabled={!canCreate}
              onClick={(e) => {
                if (e.currentTarget.form?.reportValidity()) void create(false);
              }}
            >
              Créer sans enregistrer
            </button>
          )}
          <button
            type="submit"
            className="primary-button"
            disabled={!canCreate}
          >
            <Icon name="newFile" size={16} />
            {busy
              ? busy.label + "…"
              : session.dirty
                ? "Enregistrer et créer le projet"
                : "Créer le projet"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
