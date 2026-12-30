import { useEffect, useRef } from "react";
import { useWorkbench } from "../../core/store";
import { Icon } from "../../ui/Icon";
import { RichText } from "../../ui/RichText";
import { navigateTabs } from "../../ui/tabs";
import { labFrozen, useLaboratory } from "../simulation/state";
import { useAssistant, threadKey } from "./state";
import { Proposal } from "./Proposal";
const examples = {
  help: [
    "Comment connecter deux composants ?",
    "Comment utiliser les outils de la Scène 3D ?",
    "Comment lire les courbes du laboratoire ?",
  ],
  design: [
    "Adapte la charge pour consommer 0,5 A sous 12 V.",
    "Crée une carte à LED sous 5 V, 10 mA, avec résistance série.",
    "Vérifie le découplage de l’ESP32 et propose une correction.",
  ],
};
export function Assistant() {
  const hasAssembly=useWorkbench(s=>!!s.session?.project.assembly);
  const status = useWorkbench((s) => s.assistantStatus),
    busy = useWorkbench((s) => s.busy),
    pending = useWorkbench((s) => s.pending),
    epoch = useWorkbench((s) => s.documentEpoch),
    external = useWorkbench((s) => s.assistantReview);
  const frozen = useLaboratory((s) => labFrozen(s.frame));
  const chosenMode = useAssistant((s) => s.mode),
    chosenTarget = useAssistant((s) => s.target),
    sending = useAssistant((s) => s.sending),
    checking = useAssistant((s) => s.checking);
  const unclaimed = useAssistant(
    (s) =>
      !!external?.proposals.length &&
      !Object.values(s.threads).some((t) => t.review === external),
  );
  const mode = unclaimed ? "design" : chosenMode;
  const target = unclaimed ? "currentProject" : chosenTarget;
  const key = threadKey(mode, target),
    thread = useAssistant((s) => s.threads[key]);
  const review = unclaimed ? external : thread.review;
  const composer = useRef<HTMLTextAreaElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    follow = useRef(true);
  useEffect(() => {
    useAssistant.getState().ensureContext();
  }, [epoch]);
  useEffect(() => {
    if (Date.now() - useAssistant.getState().checkedAt > 30000)
      void useAssistant.getState().probe();
  }, []);
  useEffect(() => {
    if (
      external?.proposals.length &&
      !Object.values(useAssistant.getState().threads).some(
        (t) => t.review === external,
      )
    ) {
      const s = useAssistant.getState();
      useAssistant.setState({
        mode: "design",
        target: "currentProject",
        threads: {
          ...s.threads,
          "design-currentProject": {
            ...s.threads["design-currentProject"],
            review: external,
          },
        },
      });
      // External studies/imports hand their review to this feature once.
      useWorkbench.setState({ assistantReview: null });
    }
  }, [external]);
  useEffect(() => {
    if (follow.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [thread.messages.length, thread.review, sending, key]);
  const bytes = new TextEncoder().encode(thread.draft).length;
  const isBusy = !!busy || pending || !!sending;
  return (
    <div className="assistant-workspace" data-mode={mode}>
      <div
        className="assistant-mode-tabs"
        role="tablist"
        aria-label="Mode de l’assistant"
        onKeyDown={navigateTabs}
      >
        {(
          [
            ["help", "book", "Aide à l’application", "Comprendre et apprendre"],
            [
              "design",
              "circuit",
              "Conception électronique",
              "Dimensionner et proposer",
            ],
          ] as const
        ).map(([id, icon, label, hint]) => (
          <button
            key={id}
            role="tab"
            aria-selected={mode === id}
            aria-controls="assistant-content"
            id={`assistant-mode-${id}`}
            tabIndex={mode === id ? 0 : -1}
            disabled={!!sending}
            onClick={() => useAssistant.getState().chooseMode(id)}
            data-mode={id}
          >
            <span className="ai-mode-icon">
              <Icon name={icon} size={20} />
            </span>
            <span>
              <strong>{label}</strong>
              <small>{hint}</small>
            </span>
            <Icon name="check" size={15} className="mode-check" />
          </button>
        ))}
      </div>
      <div className="assistant-connection">
        <span className={`ai-connection-dot ${status?.ready ? "ready" : ""}`} />
        <span>
          {checking
            ? "Vérification du serveur…"
            : status?.ready
              ? (status.model ?? "Serveur local connecté")
              : "Serveur local à vérifier"}
        </span>
        <span className="ai-budget">32k max</span>
        <button
          type="button"
          title={status?.detail}
          disabled={checking}
          onClick={() => void useAssistant.getState().probe()}
        >
          {checking
            ? "Connexion…"
            : status?.ready
              ? "Vérifier"
              : "Se connecter"}
          <Icon name="refresh" size={13} />
        </button>
      </div>
      {mode === "design" && (
        <div className="assistant-target">
          <span>Votre objectif</span>
          <div>
            <button
              aria-pressed={target === "currentProject"}
              disabled={isBusy}
              onClick={() =>
                useAssistant.getState().chooseTarget("currentProject")
              }
            >
              Améliorer ce projet
            </button>
            {hasAssembly&&<button aria-pressed={target==="assembly"} disabled={isBusy} onClick={()=>useAssistant.getState().chooseTarget("assembly")}>Montage</button>}
            <button
              aria-pressed={target === "newBoard"}
              disabled={isBusy}
              onClick={() => useAssistant.getState().chooseTarget("newBoard")}
            >
              Nouvelle carte
              <Icon name="plus" size={13} />
            </button>
          </div>
        </div>
      )}
      <div
        ref={scroll}
        className="assistant-scroll"
        id="assistant-content"
        role="tabpanel"
        aria-labelledby={`assistant-mode-${mode}`}
        onScroll={() => {
          if (scroll.current)
            follow.current =
              scroll.current.scrollHeight -
                scroll.current.scrollTop -
                scroll.current.clientHeight <
              80;
        }}
      >
        {mode === "design" && target === "newBoard" && (
          <p className="assistant-replacement-note">
            L’application de cet aperçu remplacera le contenu du projet ouvert
            (composants, connexions, cuivre, programme et scène). Ctrl Z permet
            d’annuler après application.
          </p>
        )}
        {!thread.messages.length && !review && (
          <div className="assistant-welcome">
            <span className="ai-welcome-mark">
              <Icon name={mode === "help" ? "book" : "spark"} size={25} />
            </span>
            <h3>
              {mode === "help"
                ? "Un coup de main dans l’atelier ?"
                : target === "newBoard"
                  ? "Décrivez la carte que vous imaginez."
                  : "Faisons évoluer votre circuit."}
            </h3>
            <p>
              {mode === "help"
                ? "Posez votre question : des explications et des étapes adaptées à l’application, en lecture seule."
                : target === "newBoard"
                  ? "Fonction, alimentation, charge et interfaces : l’assistant prépare les composants, les connexions et un aperçu à examiner."
                  : "Expliquez le résultat attendu. Chaque changement sera prévisualisé avant votre application."}
            </p>
            <div className="assistant-examples">
              {examples[mode].map((text) => (
                <button
                  key={text}
                  onClick={() => {
                    if (mode === "design" && text.startsWith("Crée"))
                      useAssistant.getState().chooseTarget("newBoard");
                    useAssistant.getState().draft(text);
                    composer.current?.focus();
                  }}
                >
                  {text}
                  <Icon name="arrow" size={14} />
                </button>
              ))}
            </div>
          </div>
        )}
        <div
          className="assistant-transcript"
          role="log"
          aria-label="Conversation avec l’assistant"
          aria-live="polite"
          aria-relevant="additions"
        >
          {thread.messages.map((m) => (
            <article className={`assistant-message ${m.role}`} key={m.id}>
              <div className="message-author">
                <Icon
                  name={m.role === "user" ? "message" : "spark"}
                  size={14}
                />
                {m.role === "user"
                  ? "Vous"
                  : mode === "help"
                    ? "Aide locale"
                    : "Conception · proposition à examiner"}
              </div>
              <RichText text={m.text} />
            </article>
          ))}
        </div>
        {review?.proposals.map((p) => (
          <Proposal
            key={p.id}
            proposal={p}
            threadId={key}
            showExplanation={thread.messages.at(-1)?.text !== p.explanation}
          />
        ))}
        {!!review?.diagnostics.length && (
          <details className="review-diagnostics">
            <summary>{review!.diagnostics.length} contrôles du projet</summary>
            {review!.diagnostics.map((d, i) => (
              <button
                key={i}
                className={`review-diagnostic ${d.severity}`}
                onClick={() =>
                  useWorkbench.setState({
                    selected: d.componentId,
                    dialog: null,
                    rightTab: "checks",
                  })
                }
              >
                <strong>{d.title}</strong>
                <span>{d.message}</span>
              </button>
            ))}
          </details>
        )}
        {!!review?.warnings.length && (
          <div className="assistant-context-note">
            {review.warnings.map((warning, i) => (
              <p key={i}>{warning}</p>
            ))}
          </div>
        )}
        {thread.error && (
          <div role="alert" className="assistant-alert">
            <Icon name="warning" size={18} />
            <div>
              <strong>La demande n’a pas abouti</strong>
              <p>{thread.error}</p>
              <small>Votre projet n’a pas été modifié par cette demande.</small>
            </div>
          </div>
        )}
        {mode === "design" && frozen && (
          <p className="assistant-context-note">
            Le laboratoire est actif. Les aperçus restent consultables ;
            l’application nécessite d’arrêter l’essai.
          </p>
        )}
      </div>
      <form
        className="assistant-prompt"
        onSubmit={(e) => {
          e.preventDefault();
          follow.current = true;
          void useAssistant.getState().send();
        }}
      >
        {sending && (
          <div className="assistant-pending" role="status">
            <span className="ai-activity">
              <i />
              <i />
              <i />
            </span>
            <span>
              {mode === "help"
                ? "L’assistant prépare sa réponse…"
                : "Le modèle prépare une proposition ; Rust la contrôlera."}
            </span>
            <button
              className="small-button"
              type="button"
              onClick={() => void useWorkbench.getState().cancel()}
            >
              Annuler
            </button>
          </div>
        )}
        <label htmlFor="assistant-prompt">
          {mode === "help"
            ? "Votre question sur l’application"
            : "Votre demande de conception"}
        </label>
        <textarea
          ref={composer}
          id="assistant-prompt"
          aria-label="Demande à l’assistant local"
          value={thread.draft}
          maxLength={8000}
          disabled={!!sending}
          placeholder={
            mode === "help"
              ? "Comment connecter mes composants ou tester mon programme ?"
              : "Par exemple : une carte ESP32 alimentée en 5 V qui mesure la température et commande un ventilateur 12 V…"
          }
          onChange={(e) => useAssistant.getState().draft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              if (!isBusy) void useAssistant.getState().send();
            }
          }}
        />
        <div className="assistant-compose-footer">
          <span>
            <Icon name="lock" size={12} />
            Local ·{" "}
            {mode === "help" ? "lecture seule" : "aperçu avant application"}
            <small>
              {thread.messages.length > 8
                ? "Brief initial + échanges récents"
                : "Ctrl Entrée pour envoyer"}
            </small>
          </span>
          <span className={bytes > 8000 ? "danger-text" : "compose-count"}>
            {bytes.toLocaleString("fr-FR")} / 8 000
          </span>
          <button
            type="submit"
            className="primary-button ai-submit"
            disabled={
              !thread.draft.trim() ||
              bytes > 8000 ||
              isBusy ||
              !status?.configured
            }
          >
            <Icon name={mode === "help" ? "arrow" : "spark"} size={16} />
            {mode === "help" ? "Poser ma question" : "Préparer l’aperçu"}
          </button>
        </div>
      </form>
      <div className="assistant-bottom-tools">
        <details>
          <summary>
            <Icon name="circuit" size={14} />
            Outils de calcul sans modèle
          </summary>
          <div className="assistant-quick-actions">
            <button
              className="small-button"
              disabled={isBusy || frozen}
              onClick={() =>
                void useAssistant.getState().runTool("designReview")
              }
            >
              Analyser le dimensionnement
            </button>
            <button
              className="small-button"
              disabled={isBusy || frozen}
              onClick={() =>
                void useAssistant.getState().runTool("optimizePlacement")
              }
            >
              Raccourcir les connexions
            </button>
          </div>
        </details>
        <button
          title="Effacer la conversation de ce mode"
          disabled={isBusy || !thread.messages.length}
          onClick={() => useAssistant.getState().clear()}
        >
          <Icon name="refresh" size={13} />
          Nouvelle conversation
        </button>
      </div>
    </div>
  );
}
