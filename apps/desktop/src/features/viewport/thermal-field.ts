import * as T from "three";
import type {
  ComponentReading,
  BoardTemperature,
  ProjectSnapshot,
} from "../../../../../packages/contracts";

// Fixed temperature scale keeps successive samples visually comparable. The
// texture samples the two-layer finite-volume result at cell centres.
export class ThermalField {
  private pixels = new Uint8Array(1);
  private texture = new T.DataTexture(this.pixels, 1, 1, T.RedFormat);
  readonly material = new T.ShaderMaterial({
    uniforms: {
      field: { value: this.texture },
      size: { value: new T.Vector2() },
      ambient: { value: 0 },
      hasData: { value: false },
      hasField: { value: false },
    },
    vertexShader: `
      varying vec3 location;
      varying float measured;
      attribute float genTemperature;
      void main() {
        measured = -1.;
        vec4 p = vec4(position,1.);
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
          measured=genTemperature;
        #endif
        location = (modelMatrix * p).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(location,1.);
      }`,
    fragmentShader: `
      varying vec3 location;
      varying float measured;
      uniform vec2 size;
      uniform sampler2D field;
      uniform float ambient;
      uniform bool hasData;
      uniform bool hasField;
      void main() {
        vec2 uv = location.xz / size + .5;
        float t = ambient;
        if (all(greaterThanEqual(uv,vec2(0.))) && all(lessThanEqual(uv,vec2(1.))) && location.y < 100.)
          t = texture2D(field,uv).r;
        if(measured>=1.) t=measured-1.;
        vec3 color = mix(vec3(.10,.23,.63),vec3(.04,.60,.86),smoothstep(0.,.32,t));
        color = mix(color,vec3(1.,.85,.22),smoothstep(.32,.65,t));
        color = mix(color,vec3(1.,.12,.035),smoothstep(.65,1.,t));
        if(!hasData || measured==0. || (measured<0. && !hasField)) color=vec3(.19,.24,.30);
        vec3 n = cross(dFdx(location),dFdy(location));
        float shape = abs(dot(n/max(length(n),.00001),normalize(vec3(.3,.85,.45))));
        gl_FragColor = vec4(color * (.68+.32*shape),1.);
      }`,
  });
  constructor() {
    this.texture.minFilter = this.texture.magFilter = T.LinearFilter;
    this.texture.needsUpdate = true;
  }
  update(
    p: ProjectSnapshot,
    readings: Record<string, ComponentReading>,
    ambient: number,
    field: BoardTemperature | null,
    layer: number,
  ) {
    this.material.uniforms.size!.value.set(p.board.width, p.board.height);
    const encode = (t: number) =>
      Math.round(255 * T.MathUtils.clamp((t - 20) / 130, 0, 1));
    this.material.uniforms.ambient!.value = encode(ambient) / 255;
    const values = field?.layers[layer];
    this.material.uniforms.hasField!.value = !!values;
    this.material.uniforms.hasData!.value =
      !!values || Object.values(readings).some((r) => r.thermalAvailable);
    if (!field || !values) return;
    if (
      this.texture.image.width !== field.columns ||
      this.texture.image.height !== field.rows
    ) {
      this.texture.dispose();
      this.pixels = new Uint8Array(field.columns * field.rows);
      this.texture = new T.DataTexture(
        this.pixels,
        field.columns,
        field.rows,
        T.RedFormat,
      );
      this.texture.unpackAlignment = 1;
      this.texture.minFilter = this.texture.magFilter = T.LinearFilter;
      this.material.uniforms.field!.value = this.texture;
    }
    for (let i = 0; i < values.length; i++) this.pixels[i] = encode(values[i]!);
    this.texture.needsUpdate = true;
  }
  dispose() {
    this.texture.dispose();
    this.material.dispose();
  }
}
