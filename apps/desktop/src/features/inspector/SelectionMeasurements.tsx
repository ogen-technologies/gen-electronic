import type { ComponentInstance } from "../../../../../packages/contracts";
import { engineering, decimal } from "../../ui/format";
import { useInspectionSample } from "./samples";

type MeasurementRow = {
  id: string;
  label: string;
  voltage?: number;
  current?: number;
  temperature?: number;
};

export function ComponentMeasurementTable({
  rows,
}: {
  rows: MeasurementRow[];
}) {
  return (
    <table>
      <caption>Mesures de la sélection</caption>
      <thead>
        <tr>
          <th scope="col">Réf.</th>
          <th scope="col">Tension</th>
          <th scope="col">Courant</th>
          <th scope="col">Temp.</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <th scope="row">{r.label}</th>
            <td>{r.voltage == null ? "—" : engineering(r.voltage, "V")}</td>
            <td>{r.current == null ? "—" : engineering(r.current, "A")}</td>
            <td>
              {r.temperature == null ? "—" : decimal(r.temperature) + " °C"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SelectionMeasurements({
  components,
}: {
  components: ComponentInstance[];
}) {
  const sample = useInspectionSample();
  return (
    <section
      className="property-section selection-measures"
      aria-label="Supervision des composants"
    >
      <div className="section-heading">
        <h3>
          {components.length} composant{components.length > 1 ? "s" : ""}
        </h3>
        <small>
          {sample ? "t = " + engineering(sample.time, "s") : "Sans mesure"}
        </small>
      </div>
      <ComponentMeasurementTable
        rows={components.map((c) => {
          const r = sample?.readings[c.id];
          return {
            id: c.id,
            label: c.reference,
            voltage: r?.voltage,
            current: r?.current,
            temperature: r?.thermalAvailable ? r.temperature : undefined,
          };
        })}
      />
      <p className="subtle">
        {sample
          ? "Un tiret indique une mesure indisponible."
          : "Lancez la simulation de la carte pour comparer les mesures."}
      </p>
    </section>
  );
}
