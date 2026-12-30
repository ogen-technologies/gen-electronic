import { useState } from "react";
import type {
  AssemblyPart,
  SketchFeature,
} from "../../../../../packages/contracts";
import { NumberField } from "../../ui/NumberField";
import { editFeature, usePartDrawing } from "./part-design";
import { activeFeature, featureSize, resizeFootprint } from "./part-geometry";

export function PartDimensions({
  part,
  disabled,
}: {
  part: AssemblyPart;
  disabled: boolean;
}) {
  const selection = usePartDrawing((s) => s.feature);
  const [reset, setReset] = useState(0);
  const index = activeFeature(part, selection);
  const feature = part.features[index];
  if (!feature) return null;
  const { width, length } = featureSize(feature);
  const edit = (next: SketchFeature) => {
    void editFeature(part, index, next).then((applied) => {
      if (!applied) setReset((value) => value + 1);
    });
  };
  return (
    <section className="part-dimensions" aria-label="Dimensions du solide">
      <h3>Dimensions du solide</h3>
      {part.features.length > 1 && (
        <label>
          Opération
          <select
            value={index}
            disabled={disabled}
            onChange={(event) =>
              usePartDrawing.setState({ feature: Number(event.target.value) })
            }
          >
            {part.features.map((item, i) => (
              <option key={i} value={i}>
                {item.operation === "cut" ? "Découpe" : "Extrusion"} {i + 1}
              </option>
            ))}
          </select>
        </label>
      )}
      <NumberField
        key={`width/${index}/${reset}`}
        label={feature.radius ? "Diamètre" : "Largeur X"}
        value={width}
        unit="mm"
        min={0.1}
        max={20_000}
        disabled={disabled}
        onCommit={(next) => edit(resizeFootprint(feature, next, length))}
      />
      {!feature.radius && (
        <NumberField
          key={`length/${index}/${reset}`}
          label="Longueur Y"
          value={length}
          unit="mm"
          min={0.1}
          max={20_000}
          disabled={disabled}
          onCommit={(next) => edit(resizeFootprint(feature, width, next))}
        />
      )}
      <NumberField
        key={`depth/${index}/${reset}`}
        label={feature.operation === "cut" ? "Profondeur de coupe" : "Hauteur"}
        value={feature.depth}
        unit="mm"
        min={0.01}
        max={10_000}
        disabled={disabled}
        onCommit={(depth) => edit({ ...feature, depth })}
      />
    </section>
  );
}
