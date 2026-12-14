import * as THREE from 'three';

/** Wrap a scrolling texture offset into [0, 1) so it can't grow
 *  without bound and lose float precision in the shader. Safe
 *  because the texture repeat (4) is an integer. */
function wrapOffset(x: number): number {
  return ((x % 1) + 1) % 1;
}

/**
 * ProceduralBackgroundGenerator — Random forest layer over the
 * ground terrain. Lakes are painted into the farmland ground
 * texture itself (under the houses) in SpritePainter, so no lake
 * layer floats above the roofs; the desert stays dry.
 */
export class ProceduralBackgroundGenerator {
  private forestTexture!: THREE.CanvasTexture;
  private scene: THREE.Scene;
  private forestMesh!: THREE.Mesh;
  private time = 0;
  private seed = Math.random() * 1000;
  /** Forest cluster density: 1 = farmland woods, ~0.3 = sparse
   *  desert scrub. */
  public readonly forestDensity: number;

  constructor(scene: THREE.Scene, forestDensity = 1) {
    this.scene = scene;
    this.forestDensity = forestDensity;
    this.generateTextures();
    this.createForestLayer();
  }

  private generateTextures(): void {
    const size = 512;

    // Generate forest texture using canvas
    const forestCanvas = document.createElement('canvas');
    forestCanvas.width = size;
    forestCanvas.height = size;
    const forestCtx = forestCanvas.getContext('2d')!;


    // Create textures
    this.forestTexture = new THREE.CanvasTexture(forestCanvas);
    this.forestTexture.wrapS = THREE.RepeatWrapping;
    this.forestTexture.wrapT = THREE.RepeatWrapping;
    this.forestTexture.repeat.set(4, 4); // Match ground texture repeat

  }

  /** Draw fn at (x, y) plus wrapped copies so shapes crossing the
   *  tile edge continue on the other side (texture repeats 4x4). */
  private drawWrapped(
    ctx: CanvasRenderingContext2D,
    size: number,
    x: number,
    y: number,
    r: number,
    draw: (ox: number, oy: number) => void,
  ): void {
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
        draw(ox, oy);
      }
    }
  }

  /** Smooth closed blob path through polar points (Catmull-Rom ->
   *  bezier), so canopies and shorelines curve instead of showing
   *  straight polygon edges. */
  private blobPath(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radii: number[],
    squashY = 1,
  ): void {
    const n = radii.length;
    const pts = radii.map((r, i) => {
      const a = (i / n) * Math.PI * 2;
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * r * squashY] as const;
    });
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i + n - 1) % n];
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      const p3 = pts[(i + 2) % n];
      const c1x = p1[0] + (p2[0] - p0[0]) / 6;
      const c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6;
      const c2y = p2[1] - (p3[1] - p1[1]) / 6;
      if (i === 0) ctx.moveTo(p1[0], p1[1]);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2[0], p2[1]);
    }
    ctx.closePath();
  }

  private generateForestClusters(ctx: CanvasRenderingContext2D, size: number): void {
    const clusterCount = Math.round((10 + Math.floor(Math.random() * 6)) * this.forestDensity);

    for (let i = 0; i < clusterCount; i++) {
      const cx = Math.random() * size;
      const cy = Math.random() * size;
      const clusterRadius = 36 + Math.random() * 54;
      const treeCount = 7 + Math.floor(Math.random() * 9);

      // Collect trees first, paint back-to-front (top of screen first)
      // so canopies overlap like a real stand of trees.
      const trees: { x: number; y: number; r: number; hue: number }[] = [];
      for (let j = 0; j < treeCount; j++) {
        const angle = Math.random() * Math.PI * 2;
        const dist = Math.sqrt(Math.random()) * clusterRadius;
        trees.push({
          x: cx + Math.cos(angle) * dist,
          y: cy + Math.sin(angle) * dist * 0.8,
          r: 10 + Math.random() * 11,
          hue: 95 + Math.random() * 45,
        });
      }
      trees.sort((a, b) => a.y - b.y);

      for (const t of trees) {
        // Scalloped canopy outline, fixed per tree so wrapped copies match.
        const lobes = 7 + Math.floor(Math.random() * 4);
        const radii = Array.from({ length: lobes }, () => t.r * (0.78 + Math.random() * 0.34));
        const tufts = Array.from({ length: 4 }, () => ({
          dx: (Math.random() - 0.5) * t.r * 0.9,
          dy: (Math.random() - 0.5) * t.r * 0.9 - t.r * 0.15,
          r: t.r * (0.22 + Math.random() * 0.2),
        }));

        this.drawWrapped(ctx, size, t.x, t.y, t.r * 1.3, (ox, oy) => {
          const x = t.x + ox;
          const y = t.y + oy;

          // Ground shadow, offset down-right.
          ctx.fillStyle = 'rgba(10, 30, 12, 0.35)';
          this.blobPath(ctx, x + t.r * 0.22, y + t.r * 0.3, radii);
          ctx.fill();

          // Canopy: sunlit top-left highlight fading to a deep green rim.
          const grad = ctx.createRadialGradient(
            x - t.r * 0.35, y - t.r * 0.4, t.r * 0.1,
            x, y, t.r * 1.15,
          );
          grad.addColorStop(0, `hsl(${t.hue}, 48%, 34%)`);
          grad.addColorStop(0.45, `hsl(${t.hue}, 46%, 25%)`);
          grad.addColorStop(0.8, `hsl(${t.hue}, 44%, 17%)`);
          grad.addColorStop(1, `hsl(${t.hue}, 42%, 13%)`);
          ctx.fillStyle = grad;
          this.blobPath(ctx, x, y, radii);
          ctx.fill();

          // Leaf-cluster highlights.
          for (const tuft of tufts) {
            const tg = ctx.createRadialGradient(
              x + tuft.dx, y + tuft.dy, 0,
              x + tuft.dx, y + tuft.dy, tuft.r,
            );
            tg.addColorStop(0, `hsla(${t.hue + 12}, 52%, 44%, 0.4)`);
            tg.addColorStop(1, `hsla(${t.hue + 12}, 52%, 44%, 0)`);
            ctx.fillStyle = tg;
            ctx.beginPath();
            ctx.arc(x + tuft.dx, y + tuft.dy, tuft.r, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
    }
  }

  private createForestLayer(): void {
    const forestGeom = new THREE.PlaneGeometry(80, 80, 32, 32);

    // Vertex displacement for slight 3D effect
    const positions = forestGeom.attributes.position.array;
    const heights = new Float32Array(positions.length / 3);

    for (let i = 0; i < positions.length / 3; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      // Simple noise for height variation
      heights[i] = Math.sin(x * 0.2) * Math.cos(y * 0.2) * 0.5 + Math.random() * 0.3;
    }

    forestGeom.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));

    const forestMat = new THREE.ShaderMaterial({
      uniforms: {
        uForestTexture: { value: this.forestTexture },
        uTime: { value: 0 },
        uSeed: { value: this.seed },
        uTextureRepeat: { value: 4.0 },
        uTextureOffset: { value: new THREE.Vector2(0, 0) },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vPosition;
        attribute float aHeight;
        uniform float uTime;
        uniform float uSeed;

        void main() {
          vUv = uv;
          vec3 pos = position;
          // Local +z is world +y (rotation.x = -PI/2). Clamp the lift
          // so vertices stay above the ground (y=-2) and below the
          // cloud layer (y=-1.5): mesh sits at y=-1.85, so the lift
          // range [0.02, 0.3] puts vertices at y in [-1.83, -1.55].
          // Unclamped aHeight * 0.5 reached [-0.25, 0.4] (y -2.1..-1.45).
          pos.z += clamp(aHeight * 0.5, 0.02, 0.3);
          vPosition = pos;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uForestTexture;
        uniform float uTime;
        uniform float uSeed;
        uniform float uTextureRepeat;
        uniform vec2 uTextureOffset;
        varying vec2 vUv;
        varying vec3 vPosition;

        // Simple noise function
        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }

        void main() {
          vec2 uv = (vUv * uTextureRepeat) + uTextureOffset;
          vec4 forestColor = texture2D(uForestTexture, uv);
          if (forestColor.a < 0.02) discard;

          // Canopy colour is painted into the texture (sunlit
          // highlight to deep rim); the shader only adds a gentle
          // wind shimmer so the stand doesn't look frozen.
          float wind = sin(uTime * 0.7 + vPosition.x * 0.35 + vPosition.y * 0.2) * 0.03;
          float variation = hash(floor(uv * 10.0) + uSeed) * 0.03;
          vec3 finalColor = forestColor.rgb * (1.0 + wind + variation);

          gl_FragColor = vec4(finalColor, forestColor.a * 0.96);
        }
      `,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.forestMesh = new THREE.Mesh(forestGeom, forestMat);
    this.forestMesh.rotation.x = -Math.PI / 2;
    this.forestMesh.position.y = -1.85; // Above ground (-2), below clouds (-1.5)
    this.scene.add(this.forestMesh);
  }

  update(deltaTime: number, groundScrollSpeed: number = 1.0): void {
    this.time += deltaTime;
    
    // Apply scroll offset to textures (additive, matching ground scroll)
    const scrollAmount = groundScrollSpeed * deltaTime * 0.05;
    
    if (this.forestTexture) {
      this.forestTexture.offset.y = wrapOffset(this.forestTexture.offset.y + scrollAmount);
      // Also update shader uniform for forest
      if (this.forestMesh) {
        const forestMat = this.forestMesh.material as THREE.ShaderMaterial;
        forestMat.uniforms.uTextureOffset.value.copy(this.forestTexture.offset);
      }
    }
    
    if (this.forestMesh) {
      (this.forestMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = this.time;
    }

  }

  regenerate(): void {
    // Remove old meshes
    if (this.forestMesh) {
      this.scene.remove(this.forestMesh);
      (this.forestMesh.material as THREE.Material).dispose();
      this.forestMesh.geometry.dispose();
    }

    // Dispose the old canvas textures before generateTextures()
    // overwrites the fields — otherwise their GPU allocations leak
    // on every regenerate.
    this.forestTexture.dispose();

    // Generate a new random forest texture
    this.seed = Math.random() * 1000;
    this.generateTextures();
    this.createForestLayer();
  }

  dispose(): void {
    if (this.forestMesh) {
      this.scene.remove(this.forestMesh);
      (this.forestMesh.material as THREE.Material).dispose();
      this.forestMesh.geometry.dispose();
    }
    this.forestTexture.dispose();
  }
}
