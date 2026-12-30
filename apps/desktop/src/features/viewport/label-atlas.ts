import * as THREE from "three";
export interface PartLabel {
  priority: number;
  text: string;
  width: number;
  color: string;
  matrix: THREE.Matrix4;
  owner: THREE.Group;
}
type Page = {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  mesh: THREE.InstancedMesh;
  uv: THREE.InstancedBufferAttribute;
  free: number[];
};
type Glyph = { page: Page; cell: number };
/** Bounded local glyph atlases: no per-component texture or font network request. */
export class LabelAtlas {
  private pages: Page[] = [];
  private glyphs = new Map<string, Glyph>();
  private items: PartLabel[] = [];
  private slots = new Map<
    THREE.Group,
    { page: Page; index: number; item: PartLabel }[]
  >();
  private visible = true;
  private matrix = new THREE.Matrix4();
  private scale = new THREE.Matrix4();
  private root: THREE.Group;
  constructor(root: THREE.Group) {
    this.root = root;
  }
  private page(): Page {
    if (this.pages.length >= 16) throw Error("Budget des étiquettes atteint");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1024;
    const context = canvas.getContext("2d");
    if (!context) throw Error("Atlas de texte indisponible");
    const texture = new THREE.CanvasTexture(canvas);
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.colorSpace = THREE.SRGBColorSpace;
    const geometry = new THREE.PlaneGeometry(1, 1);
    const uv = new THREE.InstancedBufferAttribute(
      new Float32Array(4096 * 4),
      4,
    );
    geometry.setAttribute("genUv", uv);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = "attribute vec4 genUv;\n" + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        "#include <uv_vertex>",
        "#include <uv_vertex>\nvMapUv = uv * genUv.zw + genUv.xy;",
      );
    };
    material.customProgramCacheKey = () => "gen-label-atlas-v1";
    const mesh = new THREE.InstancedMesh(geometry, material, 4096);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const page = {
      canvas,
      context,
      texture,
      mesh,
      uv,
      free: Array.from({ length: 256 }, (_, i) => 255 - i),
    };
    this.pages.push(page);
    this.root.add(mesh);
    return page;
  }
  set(items: PartLabel[]) {
    const used = new Set(items.map((i) => i.text));
    for (const [text, glyph] of this.glyphs)
      if (!used.has(text)) {
        glyph.page.free.push(glyph.cell);
        this.glyphs.delete(text);
      }
    this.items = items;
    for (const item of items) {
      if (this.glyphs.has(item.text)) continue;
      const page = this.pages.find((p) => p.free.length) ?? this.page();
      const cell = page.free.pop()!;
      const x = (cell % 8) * 128,
        y = Math.floor(cell / 8) * 32;
      page.context.clearRect(x, y, 128, 32);
      page.context.font = '600 18px "DM Sans Variable", sans-serif';
      page.context.fillStyle = "white";
      page.context.textAlign = "center";
      page.context.textBaseline = "middle";
      page.context.fillText(item.text.slice(0, 24), x + 64, y + 16, 122);
      page.texture.needsUpdate = true;
      this.glyphs.set(item.text, { page, cell });
    }
    this.update();
  }
  update(visible = this.visible) {
    this.visible = visible;
    this.slots.clear();
    for (const page of this.pages) {
      page.mesh.instanceMatrix.clearUpdateRanges();
      page.mesh.count = 0;
      page.mesh.visible = visible;
    }
    if (!visible) return;
    const color = new THREE.Color();
    for (const item of this.items) {
      const glyph = this.glyphs.get(item.text);
      if (!glyph) continue;
      const { page, cell } = glyph;
      const index = page.mesh.count++;
      if (index >= 4096) {
        page.mesh.count = 4096;
        continue;
      }
      const slots = this.slots.get(item.owner) ?? [];
      slots.push({ page, index, item });
      this.slots.set(item.owner, slots);
      this.writeMatrix(page, index, item);
      page.mesh.setColorAt(index, color.set(item.color));
      page.uv.setXYZW(
        index,
        (cell % 8) / 8,
        1 - (Math.floor(cell / 8) + 1) / 32,
        1 / 8,
        1 / 32,
      );
    }
    for (const page of this.pages) {
      if (page.mesh.count)
        page.mesh.instanceMatrix.addUpdateRange(0, page.mesh.count * 16);
      page.mesh.instanceMatrix.needsUpdate = true;
      if (page.mesh.instanceColor) page.mesh.instanceColor.needsUpdate = true;
      page.uv.needsUpdate = true;
    }
  }
  private writeMatrix(page: Page, index: number, item: PartLabel) {
    this.matrix.multiplyMatrices(item.owner.matrixWorld, item.matrix);
    this.matrix.multiply(this.scale.makeScale(item.width, item.width / 4, 1));
    page.mesh.setMatrixAt(index, this.matrix);
  }
  updateOwner(owner: THREE.Group) {
    for (const { page, index, item } of this.slots.get(owner) ?? []) {
      this.writeMatrix(page, index, item);
      page.mesh.instanceMatrix.addUpdateRange(index * 16, 16);
      page.mesh.instanceMatrix.needsUpdate = true;
    }
  }
  dispose() {
    for (const page of this.pages) {
      this.root.remove(page.mesh);
      page.mesh.dispose();
      page.mesh.geometry.dispose();
      (page.mesh.material as THREE.Material).dispose();
      page.texture.dispose();
    }
    this.pages = [];
    this.glyphs.clear();
    this.items = [];
    this.slots.clear();
  }
}
