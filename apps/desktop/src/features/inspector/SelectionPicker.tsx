import { useState } from "react";

export interface SelectionOption {
  id: string;
  label: string;
}
export function SelectionPicker({
  label,
  options,
  selection,
  toggle,
  clear,
}: {
  label: string;
  options: SelectionOption[];
  selection: string[];
  toggle: (id: string) => void;
  clear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const visible = open
    ? options.filter((o) =>
        o.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      )
    : [];
  const checked = new Set(selection);
  return (
    <details
      className="selection-picker"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {label} <span>{selection.length}</span>
      </summary>
      {open && (
        <div>
          <input
            type="search"
            aria-label="Filtrer les éléments à suivre"
            placeholder="Filtrer par nom ou référence"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="selection-options">
            {visible.map((o) => (
              <label key={o.id}>
                <input
                  type="checkbox"
                  checked={checked.has(o.id)}
                  onChange={() => toggle(o.id)}
                />
                <span>{o.label}</span>
              </label>
            ))}
            {!visible.length && <p>Aucun résultat.</p>}
          </div>
          <button type="button" disabled={!selection.length} onClick={clear}>
            Vider le suivi
          </button>
        </div>
      )}
    </details>
  );
}
