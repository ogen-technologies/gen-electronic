import * as THREE from "three";
import type {
  ComponentReading,
  ProjectSnapshot,
} from "../../../../../packages/contracts";
/** One bounded draw call. Symbols reflect solver states; they do not infer damage from color. */
export class SimulationMarkers {
  private geometry = new THREE.BufferGeometry();
  private positions = new Float32Array(512 * 3);
  private colors = new Float32Array(512 * 3);
  private states = new Float32Array(512);
  private material = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: { time: { value: 0 }, ratio: { value: 1 }, motion: { value: 0 } },
    vertexShader: `attribute vec3 color;attribute float state;varying vec3 tone;varying float kind;uniform float ratio;void main(){tone=color;kind=state;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=24.*ratio;}`,
    fragmentShader: `precision highp float;varying vec3 tone;varying float kind;uniform float time;uniform float motion;void main(){vec2 p=gl_PointCoord-.5;float radius=length(p);float ring=1.-smoothstep(.025,.06,abs(radius-.33));float cross=kind>1.5?(1.-smoothstep(.025,.055,min(abs(p.x-p.y),abs(p.x+p.y))))*(1.-smoothstep(.17,.22,radius)):0.;float alpha=max(ring,cross)*(.85+.15*motion*sin(time*6.283));if(alpha<.01)discard;gl_FragColor=vec4(tone,alpha);}`,
  });
  readonly mesh = new THREE.Points(this.geometry, this.material);
  constructor() {
    this.geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(this.positions, 3).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
    this.geometry.setAttribute(
      "color",
      new THREE.BufferAttribute(this.colors, 3).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
    this.geometry.setAttribute(
      "state",
      new THREE.BufferAttribute(this.states, 1).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
    this.geometry.setDrawRange(0, 0);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  update(
    project: ProjectSnapshot,
    readings: Record<string, ComponentReading>,
    time: number,
    ratio: number,
  ) {
    let count = 0;
    const color = new THREE.Color();
    const definitions = new Map(project.definitions.map((d) => [d.id, d]));
    for (const c of project.components) {
      const state = readings[c.id]?.state;
      if (
        !["open", "damaged", "overheat", "current-limited"].includes(
          state ?? "",
        ) ||
        count >= 512
      )
        continue;
      const d = definitions.get(c.definitionId);
      this.positions.set(
        [
          c.position.x - project.board.width / 2,
          (d?.height ?? 4) + 2,
          c.position.y - project.board.height / 2,
        ],
        count * 3,
      );
      color.set(
        state === "damaged"
          ? "#f78f9d"
          : state === "overheat"
            ? "#f6b954"
            : state === "current-limited"
              ? "#66b6ff"
              : "#d4dde7",
      );
      this.colors.set([color.r, color.g, color.b], count * 3);
      this.states[count] = state === "damaged" || state === "open" ? 2 : 1;
      count++;
    }
    for (const key of ["position", "color", "state"])
      this.geometry.getAttribute(key).needsUpdate = true;
    this.geometry.setDrawRange(0, count);
    this.mesh.visible = count > 0;
    this.material.uniforms.time!.value = time;
    this.material.uniforms.ratio!.value = ratio;
    this.material.uniforms.motion!.value =
      typeof matchMedia !== "undefined" &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
        ? 1
        : 0;
  }
  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
