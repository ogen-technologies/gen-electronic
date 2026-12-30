import { boardKey } from "../../core/api";
import { useInspectionSample } from "./samples";
import { useWorkbench } from "../../core/store";
import { engineering, decimal } from "../../ui/format";
import { Icon } from "../../ui/Icon";
import type {
  ComponentInstance,
  ComponentDefinition,
} from "../../../../../packages/contracts";

/** Only live measurements subscribe to the high-frequency simulation frames. */
export function ComponentMeasurements({
  component: c,
  definition: d,
}: {
  component: ComponentInstance;
  definition: ComponentDefinition;
}) {
  const run = useWorkbench((s) => s.runBoardId === boardKey(s.session?.project) ? s.run : null),
    revision = useWorkbench((s) => s.session?.project.revision);
  const current = run?.revision === revision;
  const sample = useInspectionSample();
  const reading = sample?.readings[c.id];
  const time = sample?.time;
  return (
    <section
      className="property-section component-measurements"
      aria-label="Mesures du composant"
    >
      <div className="section-heading">
        <h3>Mesures</h3>
        <span className="measurement-time">
          {time !== undefined ? `t = ${engineering(time, "s")}` : "Sans mesure"}
        </span>
      </div>
      {reading ? (
        <>
          <div className="reading-grid">
            <div>
              <span>Tension</span>
              <strong>{engineering(reading.voltage, "V")}</strong>
            </div>
            <div>
              <span>Courant</span>
              <strong>{engineering(reading.current, "A")}</strong>
            </div>
            <div>
              <span>Dissipation</span>
              <strong>{engineering(reading.power, "W")}</strong>
            </div>
            <div>
              <span>Température</span>
              <strong
                className={
                  reading.thermalAvailable &&
                  d.thermal &&
                  reading.temperature >= d.thermal.maxTemperature
                    ? "hot"
                    : ""
                }
              >
                {!reading.thermalAvailable
                  ? "—"
                  : `${decimal(reading.temperature)} °C`}
              </strong>
            </div>
            {reading.angularVelocity != null && (
              <div>
                <span>Rotation</span>
                <strong>
                  {decimal((reading.angularVelocity * 60) / (2 * Math.PI), 0)}{" "}
                  tr/min
                </strong>
              </div>
            )}
            {reading.stateOfCharge != null && (
              <div>
                <span>Charge restante</span>
                <strong>{decimal(reading.stateOfCharge * 100)} %</strong>
              </div>
            )}
            {["energized", "released"].includes(reading.state) && (
              <div>
                <span>Contacts du relais</span>
                <strong>
                  {reading.state === "energized" ? "COM → NO" : "COM → NC"}
                </strong>
              </div>
            )}
            {["high", "low"].includes(reading.state) && (
              <div>
                <span>Sortie logique</span>
                <strong>{reading.state === "high" ? "Haut" : "Bas"}</strong>
              </div>
            )}
          </div>
          {reading.state === "damaged" && (
            <p className="inline-warning">
              Composant dégradé selon le profil estimé de cet essai.
              Réinitialisez pour retrouver son état initial.
            </p>
          )}
          {reading.state === "current-limited" && (
            <p className="simulation-note">
              L’alimentation limite le courant et réduit sa tension.
            </p>
          )}
          {!!Object.keys(reading.terminalCurrents).length && (
            <details className="terminal-currents">
              <summary>Courants aux bornes</summary>
              {Object.entries(reading.terminalCurrents).map(
                ([pin, current]) => (
                  <div className="property-row" key={pin}>
                    <span>
                      {d.pins.find((p) => p.id === pin)?.name ?? pin} · entrant
                    </span>
                    <b>{engineering(current, "A")}</b>
                  </div>
                ),
              )}
            </details>
          )}
          {reading.state === "open" && (
            <p className="inline-warning">Circuit ouvert dans cet essai.</p>
          )}
        </>
      ) : (
        <div className="measure-empty">
          <Icon name="wave" size={22} />
          <p>
            {run && !current
              ? "Projet modifié : relancez l’analyse."
              : "Simulez le circuit pour mesurer ce composant."}
          </p>
        </div>
      )}
    </section>
  );
}
