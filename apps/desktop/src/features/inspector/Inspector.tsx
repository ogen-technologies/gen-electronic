import { domains, evidenceLabel, evidenceDetails } from "../../core/qualification";
import { useLaboratory, labFrozen } from "../simulation/state";
import { usePresentedProject, useWorkbench } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { decimal } from "../../ui/format";
import { PartGlyph } from "../library/Library";
import { ModelUpgrade } from "./ModelUpgrade";
import { ThermalConnections } from "./ThermalConnections";
import { NumberField } from "../../ui/NumberField";
import { ComponentMeasurements } from "./ComponentMeasurements";
import { usePreferences } from "../../core/preferences";

export function Inspector() {
  const session = useWorkbench((s) => s.session),
    selection = useWorkbench(s => s.selection),
    selected = useWorkbench((s) => s.selected),
    view = useWorkbench((s) => s.view),
    tab = useWorkbench((s) => s.rightTab),
    pending = useWorkbench((s) => s.pending),
    busy = useWorkbench((s) => s.busy);
  const frozen = useLaboratory((s) => labFrozen(s.frame));
  // Commands are queued by the store. Disabling a whole form during its own
  // save would steal focus from the next field when the user presses Tab.
  const readOnly = frozen || !!busy;
  const command = useWorkbench((s) => s.command);
  const p = usePresentedProject(),
    c = p?.components.find((c) => c.id === selected),
    d = p?.definitions.find((d) => d.id === c?.definitionId);
  const placement = c ? (view === "schematic" ? p?.schematic[c.id] : c) : null;
  const errors =
    session?.diagnostics.filter((d) => d.severity === "error").length ?? 0;
  return (
    <aside
      className="inspector-panel panel"
      aria-label="Propriétés et contrôles"
    >
      <div className="inspector-scroll">
        {tab === "checks" ? (
          <>
            <div className="inspection-summary">
              <span className={`inspection-icon ${errors ? "warn" : ""}`}>
                <Icon name={errors ? "warning" : "check"} size={22} />
              </span>
              <div>
                <strong>
                  {errors
                    ? `${errors} erreur${errors > 1 ? "s" : ""} à corriger`
                    : "Aucune erreur bloquante interne"}
                </strong>
                <p>{p?.assembly?.activeName ?? p?.name} · Règles électriques et géométriques</p>
              </div>
            </div>
            <div className="diagnostics">
              {session?.diagnostics.map((issue, i) => (
                <button
                  key={`${issue.code}-${i}`}
                  className={`diagnostic ${issue.severity}`}
                  onClick={() =>
                    issue.componentId &&
                    useWorkbench.setState({ selected: issue.componentId })
                  }
                >
                  <Icon
                    name={issue.severity === "info" ? "info" : "warning"}
                    size={16}
                  />
                  <div>
                    <strong>{issue.title}</strong>
                    <p>{issue.message}</p>
                  </div>
                </button>
              ))}
            </div>
            <p className="footnote">
              Le contrôle de fabrication final utilise KiCad et les
              caractéristiques du fabricant.
            </p>
          </>
        ) : selection.length > 1 ? null : c && d ? (
          <>
            <div className="selected-component" key={c.id}>
              <div className="selected-thumbnail">
                <PartGlyph part={d} />
              </div>
              <div className="selected-identity">
                <h2>{d.name}</h2>
                <p className="component-reference">
                  <strong>{c.reference}</strong>
                  <span> · {d.category}</span>
                </p>
                <p>{d.packageName}</p>
              </div>
            </div>
            {frozen && (
              <div className="inspector-lock" role="status">
                <Icon name="lock" size={14} />
                <div>
                  <p>Valeurs nominales figées pendant l’essai.</p>
                  <button
                    onClick={() => {
                      useWorkbench.setState({ bottomTab: "controls" });
                      usePreferences
                        .getState()
                        .set({ bottomPanelCollapsed: false });
                    }}
                  >
                    Régler dans le Banc d’essai
                    <Icon name="arrow" size={13} />
                  </button>
                </div>
              </div>
            )}
            <div className="property-section">
              <div className="section-heading">
                <h3>Paramètres électriques</h3>
                <Icon name="bolt" size={14} />
              </div>
              <div className="property-fields">
                {d.parameters
                  .filter((param) => param.min !== param.max)
                  .map((param) =>
                    d.kind.startsWith("switch") &&
                    /^(position|closed\d*)$/.test(param.key) ? (
                      <label
                        className="property-row"
                        key={`${c.id}-${param.key}`}
                      >
                        <span>{param.label}</span>
                        <select
                          disabled={readOnly}
                          aria-label={param.label}
                          value={c.values[param.key] ?? param.initial}
                          onChange={(e) =>
                            void command([
                              {
                                type: "setParameter",
                                id: c.id,
                                key: param.key,
                                value: Number(e.target.value),
                              },
                            ])
                          }
                        >
                          {Array.from(
                            {
                              length:
                                param.key === "position" &&
                                d.kind.startsWith("switch_rotary")
                                  ? d.kind === "switch_rotary3"
                                    ? 3
                                    : 6
                                  : param.key === "position" && param.max >= 2
                                    ? 3
                                    : 2,
                            },
                            (_, i) =>
                              i + (d.kind.startsWith("switch_rotary") ? 1 : 0),
                          ).map((value) => (
                            <option key={value} value={value}>
                              {param.key.startsWith("closed")
                                ? value
                                  ? "Fermé"
                                  : "Ouvert"
                                : d.kind.startsWith("switch_rotary")
                                  ? `Position ${value}`
                                  : ["NF / NC", "NO", "Coupure centrale"][
                                      value
                                    ]}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <NumberField
                        disabled={readOnly}
                        key={`${c.id}-${param.key}`}
                        label={param.label}
                        value={c.values[param.key] ?? param.initial}
                        unit={param.unit}
                        min={param.min}
                        max={param.max}
                        onCommit={(value) =>
                          void command([
                            {
                              type: "setParameter",
                              id: c.id,
                              key: param.key,
                              value,
                            },
                          ])
                        }
                      />
                    ),
                  )}
                {d.parameters.every((param) => param.min === param.max) && (
                  <p className="subtle">
                    Ce composant ne possède pas de paramètre électrique
                    éditable.
                  </p>
                )}
              </div>
            </div>
            <ComponentMeasurements component={c} definition={d} />
            <div className="property-section pcb-lock">
              <label>
                <input
                  type="checkbox"
                  checked={session?.placementLocks?.includes(c.id) ?? false}
                  disabled={readOnly || pending}
                  onChange={(e) =>
                    void command([
                      {
                        type: "setPlacementLock",
                        id: c.id,
                        locked: e.target.checked,
                      },
                    ])
                  }
                />
                <span>Fixer sur le PCB</span>
                <Icon name="lock" size={14} />
              </label>
              <p>
                {session?.copperAnchors?.includes(c.id)
                  ? "Le cuivre conservé maintient cette empreinte en place."
                  : "Ce réglage concerne le placement automatique."}
              </p>
              {c.placementLocked != null && (
                <button
                  className="small-button"
                  disabled={readOnly || pending}
                  onClick={() =>
                    void command([
                      { type: "setPlacementLock", id: c.id, locked: null },
                    ])
                  }
                >
                  Rétablir le réglage par défaut
                </button>
              )}
            </div>
            <details className="property-section property-disclosure">
              <summary>
                <Icon name="move" size={14} />
                <span>
                  {view === "schematic"
                    ? "Placement du symbole"
                    : "Implantation"}
                </span>
                <Icon name="chevron" size={14} />
              </summary>
              <div className="field-pair">
                <NumberField
                  disabled={readOnly}
                  label="Position X"
                  value={placement!.position.x}
                  unit="mm"
                  min={0}
                  max={view === "schematic" ? 2000 : p!.board.width}
                  onCommit={(x) =>
                    void command([
                      {
                        type:
                          view === "schematic" ? "moveSymbol" : "moveComponent",
                        id: c.id,
                        x,
                        y: placement!.position.y,
                      },
                    ])
                  }
                />
                <NumberField
                  disabled={readOnly}
                  label="Position Y"
                  value={placement!.position.y}
                  unit="mm"
                  min={0}
                  max={view === "schematic" ? 2000 : p!.board.height}
                  onCommit={(y) =>
                    void command([
                      {
                        type:
                          view === "schematic" ? "moveSymbol" : "moveComponent",
                        id: c.id,
                        x: placement!.position.x,
                        y,
                      },
                    ])
                  }
                />
              </div>
              {view !== "schematic" ? (
                <NumberField
                  label="Rotation"
                  value={placement!.rotation}
                  unit="°"
                  min={-360}
                  max={360}
                  disabled={readOnly}
                  onCommit={(rotation) =>
                    void useWorkbench
                      .getState()
                      .move({
                        space: "pcb",
                        positions: { [c.id]: c.position },
                        rotations: { [c.id]: ((rotation % 360) + 360) % 360 },
                      })
                  }
                />
              ) : (
                <div className="property-row">
                  <span>Rotation</span>
                  <button
                    disabled={readOnly}
                    className="small-button"
                    onClick={() =>
                      void command([{ type: "rotateSymbol", id: c.id }])
                    }
                  >
                    <Icon name="rotate" size={13} />
                    {placement!.rotation}°
                  </button>
                </div>
              )}
              <div className="property-row">
                <span>Boîtier</span>
                <span>
                  {decimal(d.width)} × {decimal(d.depth)} mm
                </span>
              </div>
            </details>
            {d.thermal && (
              <details className="property-section property-disclosure">
                <summary>
                  <Icon name="temperature" size={14} />
                  <span>Modèle thermique</span>
                  <span className="micro-badge amber">Estimé</span>
                  <Icon name="chevron" size={14} />
                </summary>
                <div className="property-row">
                  <span>Résistance thermique</span>
                  <b>{d.thermal.resistance} K/W</b>
                </div>
                <div className="property-row">
                  <span>Capacité thermique</span>
                  <b>{d.thermal.capacity} J/K</b>
                </div>
                <div className="property-row">
                  <span>Limite du modèle</span>
                  <b>{d.thermal.maxTemperature} °C</b>
                </div>
                <ThermalConnections componentId={c.id} disabled={readOnly} />
              </details>
            )}
            <details className="property-section property-disclosure pin-connections">
              <summary>
                <Icon name="link" size={14} />
                <span>Broches et réseaux</span>
                <span className="count">{d.pins.length}</span>
                <Icon name="chevron" size={14} />
              </summary>
              {d.pins.map((pin) => {
                const net = p!.nets.find((n) =>
                  n.nodes.some(
                    (r) => r.componentId === c.id && r.pinId === pin.id,
                  ),
                );
                return (
                  <div
                    className="pin-connection-row"
                    key={`${c.id}-${pin.id}-${net?.name}`}
                  >
                    <span title={pin.role}>{pin.name}</span>
                    {net ? (
                      <>
                        <input
                          disabled={readOnly}
                          aria-label={`Réseau de ${c.reference}.${pin.name}`}
                          defaultValue={net.name}
                          maxLength={80}
                          onBlur={(e) => {
                            if (e.target.value.trim() !== net.name)
                              void command([
                                {
                                  type: "renameNet",
                                  id: net.id,
                                  name: e.target.value,
                                },
                              ]);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur();
                          }}
                        />
                        <button
                          disabled={readOnly}
                          aria-label={`Déconnecter ${c.reference}.${pin.name}`}
                          title="Déconnecter cette broche"
                          onClick={() =>
                            void command([
                              {
                                type: "disconnectPin",
                                pin: { componentId: c.id, pinId: pin.id },
                              },
                            ])
                          }
                        >
                          <Icon name="close" size={12} />
                        </button>
                      </>
                    ) : (
                      <small>Non connectée</small>
                    )}
                  </div>
                );
              })}
            </details>
            <div className="model-note">
              <Icon name="info" size={15} />
              <p>{d.description}</p>
            </div>
            <details className="provenance">
              <summary>Source et qualification</summary>
              <p>{d.source}</p>
              <p>{d.license}</p>
              {d.package && <><p>{d.package.manufacturerPart ?? "Boîtier générique"} · {d.width} × {d.depth} × {d.height} mm</p>
                {d.package.data.map(v=><p key={v.quantity}><strong>{v.quantity}</strong> · {v.nominal} {v.unit}{v.minimum!=null && ` · min. ${v.minimum}`}{v.maximum!=null && ` · max. ${v.maximum}`}<br/>{v.basis === "family" ? "Référence de famille · " : v.basis === "preferredValue" ? "Série normalisée · " : ""}{v.conditions}<br/>{v.source}</p>)}</>}

              <p>Modèle électrique · {d.electricalModel}</p>
              {(Object.keys(domains) as Array<keyof typeof domains>).map((k) => {
                const e = d.qualification?.[k];
                return <p key={k}><strong>{domains[k]}</strong> · {evidenceLabel(session?.qualification?.[c.id]?.[k])}
                  {e && <><br />{evidenceDetails(e)}</>}
                </p>;
              })}
            </details>
            <button
              className="delete-component"
              disabled={readOnly || pending}
              onClick={() =>
                void command([{ type: "deleteComponent", id: c.id }])
              }
            >
              <Icon name="trash" size={15} />
              Supprimer {c.reference}
            </button>
          </>
        ) : p ? (
          <BoardProperties />
        ) : null}
      </div>
      <div className="inspector-bottom">
        <Icon name="lock" size={13} />
        <span>Calculs et fichiers sur votre machine</span>
      </div>
    </aside>
  );
}
function BoardProperties() {
  const frozen = useLaboratory((s) => labFrozen(s.frame));
  const busy = useWorkbench((s) => s.busy);
  const readOnly = frozen || !!busy;
  const p = useWorkbench((s) => s.session!.project),
    command = useWorkbench((s) => s.command);
  return (
    <>
      <div className="board-intro">
        <Icon name="layers" size={24} />
        <h2>Votre carte</h2>
        <p>Sélectionnez un composant pour le modifier.</p>
      </div>
      <div className="property-section">
        <label className="text-field">
          <span>Nom du projet</span>
          <div className="text-field-control">
            <input
              aria-label="Nom du projet"
              disabled={!!busy}
              maxLength={120}
              key={p.name}
              defaultValue={p.name}
              onBlur={(e) => {
                if (e.target.value !== p.name)
                  void command([
                    { type: "renameProject", name: e.target.value },
                  ]);
              }}
            />
          </div>
        </label>
        <div className="field-pair">
          <NumberField
            disabled={readOnly}
            label="Largeur"
            value={p.board.width}
            min={20}
            max={1000}
            unit="mm"
            onCommit={(width) =>
              void command([
                { type: "setBoard", width, height: p.board.height },
              ])
            }
          />
          <NumberField
            disabled={readOnly}
            label="Hauteur"
            value={p.board.height}
            min={20}
            max={1000}
            unit="mm"
            onCommit={(height) =>
              void command([{ type: "setBoard", width: p.board.width, height }])
            }
          />
        </div>
        <ModelUpgrade project={p} disabled={readOnly}/>
        {p.board.thermalStack && <details><summary>Propriétés thermiques du PCB</summary>
          {([["copperUm","Cuivre par face","µm",5,350],["substrateConductivity","Conductivité du substrat","W/(m·K)",0.08,10],["volumetricCapacity","Capacité volumique","J/(m³·K)",3e5,5e6],["convection","Convection par face","W/(m²·K)",0,500],["cellMm","Taille de cellule souhaitée","mm",0.5,50]] as const).map(([key,label,unit,min,max])=><NumberField key={key} label={label} unit={unit} min={min} max={max} disabled={readOnly} value={p.board.thermalStack![key]} onCommit={value=>void command([{type:"setThermalStack",stack:{...p.board.thermalStack!,[key]:value}}])}/>)}
          <small>Matériau et convection estimés. Grille plafonnée à 24 × 24 cellules par face.</small>
        </details>}
        {frozen && (
          <p className="subtle">
            Arrêtez l’essai pour modifier les dimensions de la carte.
          </p>
        )}
        <div className="property-row">
          <span>Couches cuivre</span>
          <b>{p.board.layers}</b>
        </div>
        <div className="property-row">
          <span>Épaisseur</span>
          <b>{p.board.thickness} mm</b>
        </div>
        <div className="property-row">
          <span>Écartement minimal</span>
          <b>{p.board.clearance} mm</b>
        </div>
      </div>
    </>
  );
}
