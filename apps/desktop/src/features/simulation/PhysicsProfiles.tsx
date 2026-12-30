import { useWorkbench } from "../../core/store";
import { NumberField } from "../../ui/NumberField";
import { labFrozen, useLaboratory } from "./state";
export function PhysicsProfiles() {
  const p = useWorkbench((s) => s.session!.project),
    recipe = useLaboratory((s) => s.recipe),
    frozen = useLaboratory((s) => labFrozen(s.frame));
  if (!recipe) return null;
  return (
    <details className="physics-details">
      <summary>
        Modèles physiques et dégradation · {Object.keys(recipe.physics).length}{" "}
        profils estimés
      </summary>
      <p>
        Chauffe RC et dérives thermiques génériques. Les seuils de destruction
        sont des hypothèses explicites, modifiables avant l’essai.
      </p>
      {Object.entries(recipe.physics).map(([id, profile]) => (
        <div className="physics-row" key={id}>
          <strong>
            {p.components.find((c) => c.id === id)?.reference ?? id}
          </strong>
          <span>
            {profile.model} · {profile.estimated ? "Estimé" : "Documenté"}
          </span>
          {profile.failure ? (
            <>
              <NumberField
                label="Seuil de dommage"
                value={profile.failure.temperature}
                unit="°C"
                min={-40}
                max={2000}
                disabled={frozen}
                onCommit={(temperature) =>
                  useLaboratory.getState().configure({
                    ...recipe,
                    physics: {
                      ...recipe.physics,
                      [id]: {
                        ...profile,
                        failure: {
                          ...profile.failure!,
                          temperature,
                        },
                      },
                    },
                  })
                }
              />
              <NumberField
                label="Exposition continue"
                value={profile.failure.exposure}
                unit="s"
                min={0.000001}
                max={3600}
                disabled={frozen}
                onCommit={(exposure) =>
                  useLaboratory.getState().configure({
                    ...recipe,
                    physics: {
                      ...recipe.physics,
                      [id]: {
                        ...profile,
                        failure: { ...profile.failure!, exposure },
                      },
                    },
                  })
                }
              />
              <span title={profile.failure.source}>
                {profile.failure.mode === "open"
                  ? "Ouverture"
                  : "Court-circuit"}
              </span>
            </>
          ) : (
            <span>Sans destruction configurée</span>
          )}
        </div>
      ))}
    </details>
  );
}
