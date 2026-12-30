import type { ChangeProposal } from "../../../../../packages/contracts";
import { RichText } from "../../ui/RichText";
import { Icon } from "../../ui/Icon";
import { useWorkbench } from "../../core/store";
import { labFrozen, useLaboratory } from "../simulation/state";
import { useAssistant, type ThreadKey } from "./state";
const providerNames: Record<string, string> = {
  rules: "Calcul interne",
  placement: "Placement",
  Étude: "Étude paramétrique",
  KiCad: "Import KiCad",
};
export function Proposal({
  proposal,
  showExplanation = true,
  threadId,
}: {
  proposal: ChangeProposal;
  showExplanation?: boolean;
  threadId: ThreadKey;
}) {
  const revision = useWorkbench((s) => s.session!.project.revision),
    busy = useWorkbench((s) => s.busy),
    pending = useWorkbench((s) => s.pending);
  const frozen = useLaboratory((s) => labFrozen(s.frame));
  const key = threadId,
    applied = useAssistant((s) => s.threads[key].applied.includes(proposal.id));
  const stale = revision !== proposal.batch.expectedRevision;
  const issues = proposal.diagnostics.filter((d) => d.severity !== "info");
  const calculated = proposal.diagnostics.filter(
    (d) => d.code === "assistant.previewDc",
  );
  return (
    <article className={`proposal-card${applied ? " is-applied" : ""}`}>
      <div className="proposal-header">
        <div>
          <span className="proposal-state">
            <Icon name={applied ? "check" : "circuit"} size={15} />
            {applied ? "Appliquée" : "Proposition à examiner"}
          </span>
          <h4>{proposal.title}</h4>
        </div>
        <span className="micro-badge">
          {providerNames[proposal.provider] ?? "Modèle local"} ·{" "}
          {proposal.batch.commands.length} opérations
        </span>
      </div>
      {showExplanation && <RichText text={proposal.explanation} />}
      <ul className="proposal-changes">
        {proposal.changes.slice(0, 8).map((c, i) => (
          <li key={i}>{c}</li>
        ))}
      </ul>
      {!!calculated.length && (
        <div className="proposal-calculated">
          <strong>Essai numérique Rust · 20 ms</strong>
          <ul className="proposal-changes">
            {calculated.map((d, i) => (
              <li key={i}>
                <strong>{d.title.split(" · ")[0]}</strong> · {d.message}
              </li>
            ))}
          </ul>
          <p>
            Valeurs calculées sur l’aperçu avec les modèles du projet. La
            chauffe à long terme reste à vérifier au laboratoire ; les calculs
            en prose du modèle peuvent différer.
          </p>
        </div>
      )}
      <details>
        <summary>
          Voir {proposal.changes.length > 8 ? "tous les changements et " : ""}
          les contrôles
        </summary>
        {proposal.changes.length > 8 && (
          <ul>
            {proposal.changes.slice(8).map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        )}
        {issues.length ? (
          issues.map((d, i) => (
            <p
              className={d.severity === "error" ? "proposal-warning" : ""}
              key={i}
            >
              <strong>{d.title}</strong> · {d.message}
            </p>
          ))
        ) : (
          <p>Aucune erreur ou alerte signalée par les contrôles internes.</p>
        )}
        <details>
          <summary>Opérations techniques</summary>
          <pre>{JSON.stringify(proposal.batch.commands, null, 2)}</pre>
        </details>
      </details>
      {proposal.warnings.map((w, i) => (
        <p className="proposal-warning" key={i}>
          {w}
        </p>
      ))}
      {stale && !applied && (
        <p className="proposal-warning">
          Le projet a changé. Régénérez cet aperçu avant de l’appliquer.
        </p>
      )}
      {frozen && (
        <p className="proposal-warning">
          Arrêtez l’essai en cours pour appliquer une modification structurelle.
        </p>
      )}
      <div className="proposal-actions">
        <button
          className="small-button"
          disabled={!!busy || pending || applied}
          onClick={() =>
            void useAssistant.getState().dismiss(proposal.id, threadId)
          }
        >
          Écarter
        </button>
        <button
          className="primary-button ai-submit"
          disabled={stale || !!busy || pending || applied || frozen}
          onClick={() => void useAssistant.getState().apply(proposal, threadId)}
        >
          <Icon name="check" size={15} />
          {applied
            ? "Appliquée"
            : threadId === "design-newBoard"
              ? "Remplacer le contenu par cette carte"
              : "Appliquer cette proposition"}
        </button>
      </div>
    </article>
  );
}
