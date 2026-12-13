import * as THREE from 'three';

/** Wrap a scrolling texture offset into [0, 1) so it can't grow
 *  without bound and lose float precision in the shader. Safe
 *  because the texture repeat (4) is an integer. */
function wrapOffset(x: number): number {
  return ((x % 1) + 1) % 1;
}

/**
 * ProceduralBackgroundGenerator — Creates random forests and lakes
 * on the ground terrain using shader-based procedural generation.
 */
export class ProceduralBackgroundGenerator {
  private forestTexture!: THREE.CanvasTexture;
  private lakeTexture!: THREE.CanvasTexture;
  private scene: THREE.Scene;
  private forestMesh!: THREE.Mesh;
  private lakeMesh!: THREE.Mesh;
  private time = 0;
  private seed = Math.random() * 1000;
  /** Forest cluster density: 1 = farmland woods, ~0.3 = sparse
   *  desert scrub around the oasis lakes (lakes are unaffected). */
  public readonly forestDensity: number;

  constructor(scene: THREE.Scene, forestDensity = 1) {
    this.scene = scene;
    this.forestDensity = forestDensity;
    this.generateTextures();
    this.createLakeLayer(); // Create lake first (bottom layer)
    this.createForestLayer(); // Create forest on top
  }

  private generateTextures(): void {
    const size = 512;

    // Generate forest texture using canvas
    const forestCanvas = document.createElement('canvas');
    forestCanvas.width = size;
    forestCanvas.height = size;
    const forestCtx = forestCanvas.getContext('2d')!;

    // Generate lake texture using canvas
    const lakeCanvas = document.createElement('canvas');
    lakeCanvas.width = size;
    lakeCanvas.height = size;
    const lakeCtx = lakeCanvas.getContext('2d')!;

    // Clear with transparent
    forestCtx.clearRect(0, 0, size, size);
    lakeCtx.clearRect(0, 0, size, size);

    // Generate random forest clusters
    this.generateForestClusters(forestCtx, size);

    // Generate random lake shapes
    this.generateLakeShapes(lakeCtx, size);

    // Create textures
    this.forestTexture = new THREE.CanvasTexture(forestCanvas);
    this.forestTexture.wrapS = THREE.RepeatWrapping;
    this.forestTexture.wrapT = THREE.RepeatWrapping;
    this.forestTexture.repeat.set(4, 4); // Match ground texture repeat

    this.lakeTexture = new THREE.CanvasTexture(lakeCanvas);
    this.lakeTexture.wrapS = THREE.RepeatWrapping;
    this.lakeTexture.wrapT = THREE.RepeatWrapping;
    this.lakeTexture.repeat.set(4, 4); // Match ground texture repeat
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

  private generateLakeShapes(ctx: CanvasRenderingContext2D, size: number): void {
    const lakeCount = 3 + Math.floor(Math.random() * 3);

    for (let i = 0; i < lakeCount; i++) {
      const cx = Math.random() * size;
      const cy = Math.random() * size;
      const lakeR = 46 + Math.random() * 58;
      const squashY = 0.55 + Math.random() * 0.25;

      // One shoreline shape, reused at several scales for the
      // sand rim / shallows / deep water so the bands nest cleanly.
      const points = 9 + Math.floor(Math.random() * 4);
      const radii = Array.from({ length: points }, () => lakeR * (0.72 + Math.random() * 0.45));
      const scaled = (k: number) => radii.map((r) => r * k);

      // Sparkle glints, fixed per lake so wrapped copies match.
      const glints = Array.from({ length: 14 }, () => ({
        dx: (Math.random() - 0.5) * lakeR * 1.5,
        dy: (Math.random() - 0.5) * lakeR * 1.5 * squashY,
        len: 4 + Math.random() * 9,
        a: 0.25 + Math.random() * 0.5,
      }));

      this.drawWrapped(ctx, size, cx, cy, lakeR * 1.6, (ox, oy) => {
        const x = cx + ox;
        const y = cy + oy;

        // Sandy shore rim.
        ctx.fillStyle = 'rgba(196, 178, 128, 0.9)';
        this.blobPath(ctx, x, y, scaled(1.05), squashY);
        ctx.fill();

        // Shallows: pale turquoise at the water's edge.
        ctx.fillStyle = 'rgba(94, 178, 196, 0.95)';
        this.blobPath(ctx, x, y, scaled(1.0), squashY);
        ctx.fill();

        // Open water: radial gradient, bright centre-left where the
        // sky reflects, deepening toward the far shore.
        const grad = ctx.createRadialGradient(
          x - lakeR * 0.25, y - lakeR * 0.2, lakeR * 0.1,
          x, y, lakeR * 1.05,
        );
        grad.addColorStop(0, 'rgba(64, 150, 190, 0.98)');
        grad.addColorStop(0.55, 'rgba(38, 112, 160, 0.98)');
        grad.addColorStop(1, 'rgba(24, 78, 128, 0.98)');
        ctx.fillStyle = grad;
        this.blobPath(ctx, x, y, scaled(0.88), squashY);
        ctx.fill();

        // Deep centre.
        const deep = ctx.createRadialGradient(x, y, 0, x, y, lakeR * 0.55);
        deep.addColorStop(0, 'rgba(18, 64, 110, 0.55)');
        deep.addColorStop(1, 'rgba(18, 64, 110, 0)');
        ctx.fillStyle = deep;
        this.blobPath(ctx, x, y, scaled(0.6), squashY);
        ctx.fill();

        // Sun glints: short bright strokes on the surface.
        ctx.lineCap = 'round';
        for (const g of glints) {
          ctx.strokeStyle = `rgba(230, 248, 255, ${g.a})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x + g.dx - g.len / 2, y + g.dy);
          ctx.lineTo(x + g.dx + g.len / 2, y + g.dy);
          ctx.stroke();
        }
      });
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
    this.forestMesh.position.y = -1.85; // Below lake layer
    this.scene.add(this.forestMesh);
  }

  private createLakeLayer(): void {
    const lakeGeom = new THREE.PlaneGeometry(80, 80, 64, 64);

    const lakeMat = new THREE.ShaderMaterial({
      uniforms: {
        uLakeTexture: { value: this.lakeTexture },
        uTime: { value: 0 },
        uTextureRepeat: { value: 4.0 },
        uTextureOffset: { value: new THREE.Vector2(0, 0) },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vPosition;

        void main() {
          vUv = uv;
          vec3 pos = position;
          // Local +z is world +y (rotation.x = -PI/2): lift the lake
          // to y=-1.60, above the forest base (-1.85). This used to
          // be pos.z -= 0.2, sinking it to -1.95 under the forest.
          pos.z += 0.15;
          vPosition = pos;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uLakeTexture;
        uniform float uTime;
        uniform float uTextureRepeat;
        uniform vec2 uTextureOffset;
        varying vec2 vUv;
        varying vec3 vPosition;

        void main() {
          vec2 uv = (vUv * uTextureRepeat) + uTextureOffset;
          vec4 lakeColor = texture2D(uLakeTexture, uv);

          if (lakeColor.a < 0.02) discard;

          // Water colour (sand rim, shallows, deep centre, painted
          // glints) lives in the texture. The shader animates a
          // drifting sun-sparkle over the open water: blue-dominant
          // pixels are water, the sandy rim stays still.
          float water = smoothstep(0.05, 0.25, lakeColor.b - lakeColor.r);
          float sparkle = 0.0;
          for (int i = 0; i < 3; i++) {
            float t = uTime * (0.9 + float(i) * 0.55);
            sparkle += sin(vPosition.x * 3.1 + t + float(i) * 2.1)
                     * cos(vPosition.y * 2.6 - t * 0.8);
          }
          sparkle = pow(clamp(sparkle / 3.0 * 0.5 + 0.5, 0.0, 1.0), 6.0);

          vec3 finalColor = lakeColor.rgb + vec3(0.9, 0.97, 1.0) * sparkle * water * 0.35;

          gl_FragColor = vec4(finalColor, lakeColor.a * 0.97);
        }
      `,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.lakeMesh = new THREE.Mesh(lakeGeom, lakeMat);
    this.lakeMesh.rotation.x = -Math.PI / 2;
    this.lakeMesh.position.y = -1.75; // Above forest layer
    this.scene.add(this.lakeMesh);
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
    
    if (this.lakeTexture) {
      this.lakeTexture.offset.y = wrapOffset(this.lakeTexture.offset.y + scrollAmount);
      // Also update shader uniform for lake
      if (this.lakeMesh) {
        const lakeMat = this.lakeMesh.material as THREE.ShaderMaterial;
        lakeMat.uniforms.uTextureOffset.value.copy(this.lakeTexture.offset);
      }
    }

    if (this.forestMesh) {
      (this.forestMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = this.time;
    }

    if (this.lakeMesh) {
      (this.lakeMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = this.time;
    }
  }

  regenerate(): void {
    // Remove old meshes
    if (this.forestMesh) {
      this.scene.remove(this.forestMesh);
      (this.forestMesh.material as THREE.Material).dispose();
      this.forestMesh.geometry.dispose();
    }
    if (this.lakeMesh) {
      this.scene.remove(this.lakeMesh);
      (this.lakeMesh.material as THREE.Material).dispose();
      this.lakeMesh.geometry.dispose();
    }

    // Dispose the old canvas textures before generateTextures()
    // overwrites the fields — otherwise their GPU allocations leak
    // on every regenerate.
    this.forestTexture.dispose();
    this.lakeTexture.dispose();

    // Generate new random textures (same layer order as constructor:
    // lake first, forest on top)
    this.seed = Math.random() * 1000;
    this.generateTextures();
    this.createLakeLayer();
    this.createForestLayer();
  }

  dispose(): void {
    if (this.forestMesh) {
      this.scene.remove(this.forestMesh);
      (this.forestMesh.material as THREE.Material).dispose();
      this.forestMesh.geometry.dispose();
    }
    if (this.lakeMesh) {
      this.scene.remove(this.lakeMesh);
      (this.lakeMesh.material as THREE.Material).dispose();
      this.lakeMesh.geometry.dispose();
    }
    this.forestTexture.dispose();
    this.lakeTexture.dispose();
  }
}
