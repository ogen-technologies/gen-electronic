import { useMemo, useRef, useState } from "react";
import { useWorkbench, message, toast } from "../../core/store";
import { call, type ComponentDefinition } from "../../core/api";
import { Icon } from "../../ui/Icon";
import { filterCatalog, indexCatalog } from "./catalog";

export function PartGlyph({ part }: { part: ComponentDefinition }) {
  const kind = part.kind;
  return (
    <svg className="part-glyph" viewBox="0 0 52 42" aria-hidden="true">
      <defs>
        <linearGradient id={`g-${part.id}`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor={part.color} />
          <stop offset="1" stopColor="#28363e" />
        </linearGradient>
      </defs>
      {kind === "battery" ? (
        <g stroke="#b7c3c5" strokeWidth="1.6">
          <rect x="16" y="7" width="22" height="30" rx="4" fill={part.color} />
          <path d="M23 7V4h8v3" fill="#b7c3c5" />
          <path d="M22 17h10m-5-5v10M22 30h10" />
        </g>
      ) : kind.startsWith("switch") ? (
        <g stroke="#b7c3c5" strokeWidth="2" fill="none">
          <rect
            x="9"
            y="10"
            width="34"
            height="24"
            rx="3"
            fill={part.color}
            stroke="none"
          />
          <circle cx="17" cy="25" r="2" />
          <circle cx="35" cy="25" r="2" />
          <path d="m19 24 13-9M17 28v10m18-10v10" />
        </g>
      ) : kind === "potentiometer" ? (
        <g stroke="#b7c3c5" strokeWidth="2" fill="none">
          <rect x="12" y="16" width="28" height="12" rx="2" fill={part.color} />
          <path d="M5 22h7m28 0h7M26 4v10m-4-4 4 4 4-4M26 28v10" />
        </g>
      ) : kind === "mcu" ? (
        <g transform="translate(13 3) rotate(-8 13 17)">
          <rect width="26" height="36" rx="2" fill="#285a4b" />
          <rect x="5" y="6" width="16" height="15" rx="1" fill="#bfc9c8" />
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <g key={i} fill="#ccb884">
              <rect x="-3" y={3 + i * 4} width="4" height="1.6" />
              <rect x="25" y={3 + i * 4} width="4" height="1.6" />
            </g>
          ))}
          <rect x="8" y="29" width="10" height="6" fill="#a6b5b5" />
        </g>
      ) : kind === "motor" ? (
        <g transform="rotate(-12 26 21)">
          <rect x="13" y="13" width="26" height="22" rx="4" fill="#9aafb4" />
          <ellipse cx="26" cy="13" rx="13" ry="5" fill="#d0dcdd" />
          <ellipse cx="26" cy="34" rx="13" ry="4" fill="#495d62" />
          <path d="M26 4v10" stroke="#d8e4e3" strokeWidth="4" />
          <path d="M17 20v7m18-7v7" stroke="#657c82" strokeWidth="2" />
        </g>
      ) : kind === "led" ? (
        <g>
          <path d="M22 27v10m9-10v10" stroke="#adb9bc" strokeWidth="2" />
          <path d="M17 28V17a9 9 0 0 1 18 0v11Z" fill={part.color} />
          <path
            d="M21 17a5 5 0 0 1 4-5"
            stroke="#ffffff80"
            strokeWidth="2"
            fill="none"
          />
          <rect x="15" y="27" width="22" height="3" rx="1" fill={part.color} />
        </g>
      ) : kind === "capacitor" || kind === "inductor" ? (
        <g>
          <path d="M21 30v9m10-9v9" stroke="#adb9bc" strokeWidth="2" />
          <rect
            x="16"
            y="10"
            width="21"
            height="23"
            rx="3"
            fill={`url(#g-${part.id})`}
          />
          <ellipse cx="26.5" cy="10" rx="10.5" ry="4" fill="#acb8b8" />
          <path d="M22 10h9m-4-2v4" stroke="#5d6e72" />
        </g>
      ) : kind === "mosfet" || kind === "regulator" ? (
        <g>
          <path
            d="M19 29v10m7-10v10m7-10v10"
            stroke="#acb7bb"
            strokeWidth="2"
          />
          <rect x="15" y="3" width="22" height="27" rx="2" fill="#aab8bd" />
          <circle cx="26" cy="8" r="2.5" fill="#27333a" />
          <rect x="14" y="14" width="24" height="18" rx="2" fill="#37454b" />
          <path d="M19 20h13m-13 4h9" stroke="#849597" strokeWidth="1" />
        </g>
      ) : kind === "source" || kind === "connector" ? (
        <g>
          <path d="M19 29v8m13-8v8" stroke="#acb7bb" strokeWidth="2" />
          <path d="m10 14 9-6h24v21l-9 6H10Z" fill={part.color} />
          <path d="m10 14 9-6h24l-9 6Z" fill="#78a4af" />
          <circle cx="18" cy="19" r="4" fill="#bdc7c9" />
          <circle cx="28" cy="19" r="4" fill="#bdc7c9" />
          <path d="m16 17 4 4m6-4 4 4" stroke="#52636a" />
        </g>
      ) : kind === "resistor" ||
        kind === "diode" ||
        kind === "zener" ||
        kind === "fuse" ? (
        <g transform="rotate(-18 26 21)">
          <path d="M3 21h46" stroke="#b6c2c4" strokeWidth="2" />
          <rect
            x="12"
            y="15"
            width="28"
            height="12"
            rx="4"
            fill={kind === "fuse" ? "#9fb7b350" : part.color}
            stroke={kind === "fuse" ? "#becdc8" : "none"}
          />
          {kind === "resistor" ? (
            [18, 23, 28, 34].map((x, i) => (
              <rect
                key={x}
                x={x}
                y="15"
                width="2.4"
                height="12"
                fill={["#775740", "#292c2c", "#bf8941", "#cba360"][i]}
              />
            ))
          ) : (
            <>
              <rect x="12" y="15" width="5" height="12" fill="#bac6c5" />
              <rect x="35" y="15" width="5" height="12" fill="#bac6c5" />
            </>
          )}
        </g>
      ) : (
        <g>
          <rect x="13" y="12" width="27" height="20" rx="3" fill={part.color} />
          {[0, 1, 2, 3].map((i) => (
            <g key={i} stroke="#aab8bd" strokeWidth="2">
              <path d={`M${17 + i * 6} 7v5m0 20v5`} />
            </g>
          ))}
          <circle cx="18" cy="17" r="1.5" fill="#a9b7b5" />
        </g>
      )}
    </svg>
  );
}

export async function addPart(part: ComponentDefinition) {
  const state = useWorkbench.getState();
  const p = state.session?.project;
  if (!p || state.pending) return;
  const inserted = await state.command([
    { type: "insertComponent", definitionId: part.id },
  ]);
  if (!inserted) return;
  const current = useWorkbench.getState().session?.project;
  if (current && current.revision > p.revision) {
    useWorkbench.setState({ selected: current.components.at(-1)?.id ?? null });
    toast(`${part.name} ajouté à la carte.`);
  }
}

export function Library({ tab = "library" }: { tab?: "library" | "project" }) {
  const catalog = useWorkbench((s) => s.catalog);
  const selection = useWorkbench((s) => s.selection);
  const components = useWorkbench((s) => s.session?.project.components);
  const [query, setQuery] = useState(""),
    [category, setCategory] = useState("Tous"),
    [visibleCount, setVisibleCount] = useState(100);
  const input = useRef<HTMLInputElement>(null);
  const index = useMemo(() => indexCatalog(catalog), [catalog]);
  const filtered = useMemo(
    () => filterCatalog(index, query, category),
    [index, query, category],
  );
  const importPack = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > 16_000_000) throw Error("Le pack dépasse 16 Mo.");
      const data = JSON.parse(await file.text());
      const next = await call<ComponentDefinition[]>(
        "importCatalog",
        Array.isArray(data) ? data : [data],
      );
      useWorkbench.setState({ catalog: next });
      toast("Pack de composants importé.");
    } catch (e) {
      useWorkbench.setState({ error: message(e) });
    } finally {
      if (input.current) input.current.value = "";
    }
  };
  return (
    <aside
      className="library-panel panel"
      data-empty-board={components?.length === 0 || undefined}
    >
      {tab === "library" ? (
        <>
          <div className="library-search">
            <Icon name="search" size={16} />
            <input
              aria-label="Rechercher un composant"
              placeholder="Rechercher un composant…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(100);
              }}
            />
            {query && (
              <button
                aria-label="Effacer la recherche"
                onClick={() => {
                  setQuery("");
                  setVisibleCount(100);
                }}
              >
                <Icon name="close" size={13} />
              </button>
            )}
          </div>
          <div className="library-filter">
            <select
              aria-label="Catégorie de composants"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setVisibleCount(100);
              }}
            >
              <option>Tous</option>
              {[...new Set(catalog.map((p) => p.category))]
                .sort((a, b) => a.localeCompare(b, "fr"))
                .map((c) => (
                  <option key={c}>{c}</option>
                ))}
            </select>
            <span>{filtered.length} références</span>
          </div>
          <div className="library-list">
            {filtered.length === 0 ? (
              <div className="empty-small">
                <Icon name="search" size={26} />
                <p>Aucun composant trouvé.</p>
                <button
                  onClick={() => {
                    setQuery("");
                    setCategory("Tous");
                    setVisibleCount(100);
                  }}
                >
                  Réinitialiser les filtres
                </button>
              </div>
            ) : (
              filtered.slice(0, visibleCount).map((part, i) => (
                <div key={part.id}>
                  <div
                    className="catalog-row"
                    draggable
                    onDragStart={(e) =>
                      e.dataTransfer.setData(
                        "application/gen-component",
                        part.id,
                      )
                    }
                    onDoubleClick={() => void addPart(part)}
                    title={part.description}
                  >
                    <div className="part-thumbnail">
                      <PartGlyph part={part} />
                    </div>
                    <div className="part-summary">
                      <strong>{part.name}</strong>
                      <span>{part.packageName}</span>
                      <small
                        className={
                          part.electricalModel === "geometry"
                            ? "fidelity geometry"
                            : "fidelity"
                        }
                      >
                        <i />
                        {part.electricalModel === "geometry"
                          ? "Implantation"
                          : part.kind === "mcu"
                            ? "Firmware · banc"
                            : "Simulation"}
                      </small>
                    </div>
                    <button
                      className="add-part"
                      aria-label={`Ajouter ${part.name}`}
                      onClick={() => void addPart(part)}
                    >
                      <Icon name="plus" size={16} />
                    </button>
                  </div>
                  {i === 0 && query === "" && category === "Tous" && (
                    <div className="list-section">COMPOSANTS</div>
                  )}
                </div>
              ))
            )}
            {filtered.length > visibleCount && (
              <button
                className="small-button"
                onClick={() => setVisibleCount((count) => count + 100)}
              >
                Afficher {Math.min(100, filtered.length - visibleCount)} autres
                références ({visibleCount}/{filtered.length})
              </button>
            )}
          </div>
          <div className="library-footer">
            <button onClick={() => input.current?.click()}>
              <Icon name="upload" size={15} />
              Importer un pack JSON
            </button>
            <input
              ref={input}
              hidden
              type="file"
              accept=".json"
              onChange={(e) => void importPack(e.target.files?.[0])}
            />
            <span>
              <Icon name="lock" size={11} />
              Bibliothèque locale · modèles documentés
            </span>
          </div>
        </>
      ) : (
        <div className="project-tree">
          <div className="list-section">
            COMPOSANTS DE LA CARTE <b>{components?.length}</b>
          </div>
          {components?.map((c) => {
            const def = catalog.find((d) => d.id === c.definitionId);
            return (
              <button
                key={c.id}
                className={
                  selection.includes(c.id) ? "tree-row selected" : "tree-row"
                }
                onClick={(e) =>
                  useWorkbench
                    .getState()
                    .select(c.id, e.shiftKey || e.ctrlKey || e.metaKey)
                }
              >
                <Icon
                  name={def?.kind === "mcu" ? "chip" : "circuit"}
                  size={15}
                />
                <b>{c.reference}</b>
                <span>{def?.name ?? c.definitionId}</span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
