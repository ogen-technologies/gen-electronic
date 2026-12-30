import { useEffect, useId, useRef, useState } from "react";

const editableNumber = (value: number) =>
  Math.abs(value) >= 1e9 || (value !== 0 && Math.abs(value) < 1e-5)
    ? value.toExponential()
    : String(value);

/** A single field contract for inspector, instruments and physical profiles. */
export function NumberField({
  label,
  value,
  unit,
  min,
  max,
  onCommit,
  disabled = false,
}: {
  label: string;
  value: number;
  unit?: string;
  min?: number;
  max?: number;
  onCommit: (value: number) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState(editableNumber(value));
  const [error, setError] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    if (field.current && document.activeElement === field.current) return;
    setDraft(editableNumber(value));
    setError(false);
  }, [value]);
  const commit = () => {
    if (disabled) return;
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const next = Number(draft.replace(",", "."));
    if (
      !draft.trim() ||
      !Number.isFinite(next) ||
      (min !== undefined && next < min) ||
      (max !== undefined && next > max)
    ) {
      setError(true);
      return;
    }
    setError(false);
    setDraft(editableNumber(next));
    if (next !== value) onCommit(next);
  };
  return (
    <label className={`number-field ${error ? "invalid" : ""}`} htmlFor={id}>
      <span className="number-field-label" id={`${id}-label`}>
        {label}
      </span>
      <div className="number-field-control">
        <input
          id={id}
          ref={field}
          disabled={disabled}
          aria-labelledby={`${id}-label`}
          aria-invalid={error || undefined}
          aria-describedby={
            [unit ? `${id}-unit` : "", error ? `${id}-error` : ""]
              .filter(Boolean)
              .join(" ") || undefined
          }
          inputMode="decimal"
          title={`${label}${min !== undefined || max !== undefined ? ` : ${min ?? "−∞"} à ${max ?? "+∞"}` : ""}${unit ? ` ${unit}` : ""}`}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(false);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === "Escape") {
              event.stopPropagation();
              cancelled.current = true;
              setDraft(editableNumber(value));
              setError(false);
              event.currentTarget.blur();
            }
          }}
        />
        {unit && (
          <span className="number-field-unit" id={`${id}-unit`}>
            {unit}
          </span>
        )}
      </div>
      {error && (
        <span className="field-error" id={`${id}-error`} role="status">
          {min === undefined && max === undefined
            ? "Saisissez un nombre fini."
            : `Valeur attendue : ${min ?? "−∞"} à ${max ?? "+∞"}${unit ? ` ${unit}` : ""}.`}
        </span>
      )}
    </label>
  );
}
