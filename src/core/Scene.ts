import * as THREE from 'three';
import { TextureManager } from '../systems/TextureManager';
import { ProceduralBackgroundGenerator } from './ProceduralBackgroundGenerator';

/** Wrap a scrolling texture offset into [0, 1). Offsets otherwise grow
 *  without bound over a long session and lose float precision in the
 *  shader (visible as texture jitter). Safe here because every repeat
 *  count is an integer, so offset+1 samples identically. */
function wrapOffset(x: number): number {
  return ((x % 1) + 1) % 1;
}

/**
 * GameScene — Manages the Three.js scene, multi-layer parallax scrolling,
 * and lighting setup for the 2.5D shooter.
 */
export class GameScene {
  public scene: THREE.Scene;

  // Parallax layers
  private groundPlane!: THREE.Mesh;
  private cloudPlane!: THREE.Mesh;
  private groundTexture!: THREE.Texture;
  private cloudTexture!: THREE.Texture;

  // Starfield
  private starfield!: THREE.Points;

  // Atmospheric dust motes
  private dustParticles!: THREE.Points;
  private dustVelocities: Float32Array = new Float32Array(0);

  // Procedural background (forests and lakes)
  private bgGenerator: ProceduralBackgroundGenerator | null = null;

  // Materials
  private groundMat!: THREE.MeshBasicMaterial;
  private oceanMat!: THREE.ShaderMaterial;
  private currentEnv: 'land' | 'ocean' = 'land';
  private time = 0;

  // Scroll speeds (units/s)
  private groundSpeed = 1.0;
  private cloudSpeed = 0.5; // Half of ground speed
  private cloudScrollAccum = 0; // Accumulated cloud scroll offset

  // Lighting
  public sunLight!: THREE.DirectionalLight;
  public ambientLight!: THREE.AmbientLight;

  // Fixed pool of explosion point lights, created once and reused.
  // Adding/removing lights per explosion changes the scene's light
  // count, which forces Three.js to recompile every lit material's
  // shader — a classic hitch source. Intensity 0 = idle.
  private explosionLights: {
    light: THREE.PointLight;
    age: number;      // seconds since spawn; >= duration when idle
    peak: number;     // intensity at spawn
  }[] = [];
  private static readonly EXPLOSION_LIGHT_COUNT = 4;
  private static readonly EXPLOSION_LIGHT_DURATION = 0.3; // seconds

  constructor() {
    this.scene = new THREE.Scene();
    // Dark background color
    this.scene.background = new THREE.Color(0x020205);
    this.scene.fog = new THREE.FogExp2(0x020205, 0.015);

    this.setupLighting();
    this.createStarfield();
    this.createDustMotes();
    this.createGroundLayer();
    this.createCloudLayer();

    // Initialize procedural background for land environment
    this.bgGenerator = new ProceduralBackgroundGenerator(this.scene);
  }

  private setupLighting(): void {
    // Lights also enable layer 1 so the selective-bloom pass (camera
    // narrowed to layer 1) is lit the same as the main pass; without
    // this, lit materials on layer 1 render black there and produce
    // no glow. Lights aren't drawn, so this can't double-draw.
    // (No shadow config: nothing casts and the ground is
    // MeshBasicMaterial, which can't receive — see Renderer.)
    // Ambient base - normal lighting (doesn't affect MeshBasicMaterial enemies)
    this.ambientLight = new THREE.AmbientLight(0x445588, 0.5);
    this.ambientLight.layers.enable(1);
    this.scene.add(this.ambientLight);

    // Directional sun light
    this.sunLight = new THREE.DirectionalLight(0xffeedd, 1.5);
    this.sunLight.position.set(5, 20, 10);
    this.sunLight.layers.enable(1);
    this.scene.add(this.sunLight);

    // Rim light for dramatic effect
    const rimLight = new THREE.DirectionalLight(0x6688ff, 0.5);
    rimLight.position.set(-10, 5, -10);
    rimLight.layers.enable(1);
    this.scene.add(rimLight);

    // Explosion light pool: always in the scene, intensity 0 when
    // idle, so the light count (and shader programs) never changes.
    for (let i = 0; i < GameScene.EXPLOSION_LIGHT_COUNT; i++) {
      const light = new THREE.PointLight(0xff6600, 0, 15);
      light.layers.enable(1);
      this.scene.add(light);
      this.explosionLights.push({
        light,
        age: GameScene.EXPLOSION_LIGHT_DURATION,
        peak: 0,
      });
    }
  }

  private createStarfield(): void {
    // Create 2000 stars
    const starGeometry = new THREE.BufferGeometry();
    const starCount = 2000;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);

    for (let i = 0; i < starCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 200;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 200;
      positions[i * 3 + 2] = -50 - Math.random() * 50;

      // Vary star colors slightly (white to blue to yellow)
      const colorChoice = Math.random();
      if (colorChoice < 0.6) {
        // White
        colors[i * 3] = 1;
        colors[i * 3 + 1] = 1;
        colors[i * 3 + 2] = 1;
      } else if (colorChoice < 0.8) {
        // Blue
        colors[i * 3] = 0.7;
        colors[i * 3 + 1] = 0.8;
        colors[i * 3 + 2] = 1;
      } else {
        // Yellow
        colors[i * 3] = 1;
        colors[i * 3 + 1] = 0.9;
        colors[i * 3 + 2] = 0.7;
      }
    }

    starGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // No per-star 'size' attribute: PointsMaterial has a single size
    // and ignores it, so it was dead data uploaded to the GPU.

    const starMaterial = new THREE.PointsMaterial({
      size: 0.5,
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.starfield = new THREE.Points(starGeometry, starMaterial);
    this.scene.add(this.starfield);
  }

  private createDustMotes(): void {
    const dustCount = 200;
    const dustGeom = new THREE.BufferGeometry();
    const positions = new Float32Array(dustCount * 3);
    this.dustVelocities = new Float32Array(dustCount);

    for (let i = 0; i < dustCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 40;
      positions[i * 3 + 1] = Math.random() * 15 - 5;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 40;
      this.dustVelocities[i] = 0.1 + Math.random() * 0.3;
    }

    dustGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const dustMat = new THREE.PointsMaterial({
      size: 0.08,
      color: 0xaaccff,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.dustParticles = new THREE.Points(dustGeom, dustMat);
    this.scene.add(this.dustParticles);
  }

  private createGroundLayer(): void {
    const tm = TextureManager.getInstance();
    // Default to level 1 background
    this.groundTexture = tm.get('bg/bg1.png');
    this.groundTexture.wrapS = THREE.RepeatWrapping;
    this.groundTexture.wrapT = THREE.RepeatWrapping;
    this.groundTexture.repeat.set(4, 4);

    // Use more segments for vertex displacement
    const groundGeom = new THREE.PlaneGeometry(80, 80, 64, 64);

    this.groundMat = new THREE.MeshBasicMaterial({
      map: this.groundTexture,
    });

    // Ocean shader material using Gerstner-like waves
    this.oceanMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorDeep: { value: new THREE.Color(0x0a2a4a) },
        uColorShallow: { value: new THREE.Color(0x1a5a8a) },
        uGridColor: { value: new THREE.Color(0x4aaaff) },
        uTexture: { value: null as THREE.Texture | null },
        uTextureOffset: { value: new THREE.Vector2(0, 0) },
      },
      vertexShader: `
        uniform float uTime;
        uniform vec2 uTextureOffset;
        varying vec2 vUv;
        varying float vElevation;

        void main() {
          vUv = uv * 4.0 + uTextureOffset;
          vec4 modelPosition = modelMatrix * vec4(position, 1.0);

          // modelPosition is world space (modelMatrix already applied),
          // so the ground plane spans x/z and up is +y — the mesh's
          // rotation.x = -PI/2 is baked into modelMatrix. Phase must
          // vary over x/z (world y is the constant plane height), and
          // displacement goes on y. The old code phased on .y (constant
          // → 1D stripes) and displaced .z (sideways, not up).
          // Wave displacement (3 layers with non-harmonic frequencies)
          float wave1 = sin(modelPosition.x * 0.6 + modelPosition.z * 0.4 + uTime * 1.8) * 0.35;
          float wave2 = sin(modelPosition.x * -0.4 + modelPosition.z * 0.9 + uTime * 2.2) * 0.3;
          float wave3 = sin(modelPosition.x * 0.9 - modelPosition.z * 0.3 + uTime * 1.2) * 0.25;
          float elevation = wave1 + wave2 + wave3;

          // Scale to a max of ~0.3 world units of vertical swell;
          // vElevation keeps the unscaled value the fragment shader's
          // depth/foam thresholds were tuned against.
          modelPosition.y += elevation * 0.33;
          vElevation = elevation;

          gl_Position = projectionMatrix * viewMatrix * modelPosition;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColorDeep;
        uniform vec3 uColorShallow;
        uniform vec3 uGridColor;
        uniform sampler2D uTexture;

        varying vec2 vUv;
        varying float vElevation;

        void main() {
          // Sample the ocean texture
          vec3 texColor = texture2D(uTexture, vUv).rgb;
          
          // Mix colors based on elevation for depth effect (using power for non-linear transition)
          float mixStrength = clamp((vElevation + 0.9) * 0.55, 0.0, 1.0);
          vec3 depthColor = mix(uColorDeep, uColorShallow, pow(mixStrength, 1.5));
          
          // Combine texture with procedural depth highlights
          vec3 color = mix(texColor, depthColor, 0.5);

          // Subtle foam/sparkle on wave peaks
          float foam = smoothstep(0.65, 0.9, vElevation);

          color += vec3(0.8, 0.9, 1.0) * foam * 0.35;

          gl_FragColor = vec4(color, 1.0);
        }
      `,
      transparent: true,
      opacity: 0.9,
    });

    this.groundPlane = new THREE.Mesh(groundGeom, this.groundMat);
    this.groundPlane.rotation.x = -Math.PI / 2;
    this.groundPlane.position.y = -2;
    this.scene.add(this.groundPlane);
  }

  /**
   * Set environment and background for the given level.
   */
  public setEnvironment(type: 'land' | 'ocean', levelNum: number = 1): void {
    this.currentEnv = type;
    if (type === 'ocean') {
      const tm = TextureManager.getInstance();
      const bgPath = `bg/bg${levelNum}.png`;
      const tex = tm.get(bgPath);
      if (tex) {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(4, 4);
        this.oceanMat.uniforms.uTexture.value = tex;
      }
      this.groundPlane.material = this.oceanMat;
      // Hide procedural background for ocean
      if (this.bgGenerator) {
        this.bgGenerator.dispose();
        this.bgGenerator = null;
      }
    } else {
      this.groundPlane.material = this.groundMat;
      // Change background texture based on level
      const tm = TextureManager.getInstance();
      const bgPath = `bg/bg${levelNum}.png`;
      const newTexture = tm.get(bgPath);
      if (newTexture && this.groundTexture !== newTexture) {
        this.groundTexture = newTexture;
        this.groundTexture.wrapS = THREE.RepeatWrapping;
        this.groundTexture.wrapT = THREE.RepeatWrapping;
        this.groundTexture.repeat.set(4, 4);
        this.groundMat.map = newTexture;
        this.groundMat.needsUpdate = true;
      }
      // Procedural forest/lakes: full woods on farmland, sparse
      // scrub on desert (lakes stay, as oases). Ocean disposes it
      // above. Recreate when the density changes (stage 1 -> 2 is
      // land -> land, so existence alone isn't enough).
      const forestDensity = levelNum === 2 ? 0.3 : 1;
      if (!this.bgGenerator || this.bgGenerator.forestDensity !== forestDensity) {
        this.bgGenerator?.dispose();
        this.bgGenerator = new ProceduralBackgroundGenerator(this.scene, forestDensity);
      }
    }
  }

  private createCloudLayer(): void {
    // Create procedural cloud texture using canvas
    const cloudCanvas = document.createElement('canvas');
    cloudCanvas.width = 512;
    cloudCanvas.height = 512;
    const cloudCtx = cloudCanvas.getContext('2d')!;

    // Clear with transparent
    cloudCtx.clearRect(0, 0, 512, 512);

    // Generate random cloud shapes
    const cloudGroups = 8 + Math.floor(Math.random() * 6);

    for (let i = 0; i < cloudGroups; i++) {
      const cx = Math.random() * 512;
      const cy = Math.random() * 512;
      const cloudSize = 40 + Math.random() * 60;

      // Draw multiple overlapping circles for fluffy cloud effect
      const circleCount = 5 + Math.floor(Math.random() * 5);

      for (let j = 0; j < circleCount; j++) {
        const angle = (j / circleCount) * Math.PI * 2;
        const dist = Math.random() * cloudSize * 0.5;
        const ox = cx + Math.cos(angle) * dist;
        const oy = cy + Math.sin(angle) * dist;
        const radius = cloudSize * (0.4 + Math.random() * 0.3);

        // Gradient for soft cloud edges - very subtle/transparent
        const gradient = cloudCtx.createRadialGradient(ox, oy, 0, ox, oy, radius);
        const alpha = 0.06 + Math.random() * 0.08; // Very low alpha: 0.06-0.14
        gradient.addColorStop(0, `rgba(200, 220, 255, ${alpha})`);
        gradient.addColorStop(0.5, `rgba(180, 200, 240, ${alpha * 0.5})`);
        gradient.addColorStop(1, 'rgba(150, 180, 220, 0)');

        cloudCtx.fillStyle = gradient;
        cloudCtx.beginPath();
        cloudCtx.arc(ox, oy, radius, 0, Math.PI * 2);
        cloudCtx.fill();
      }
    }

    this.cloudTexture = new THREE.CanvasTexture(cloudCanvas);
    this.cloudTexture.wrapS = THREE.RepeatWrapping;
    this.cloudTexture.wrapT = THREE.RepeatWrapping;
    this.cloudTexture.repeat.set(2, 2);

    const cloudGeom = new THREE.PlaneGeometry(80, 80);
    const cloudMat = new THREE.MeshBasicMaterial({
      map: this.cloudTexture,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      blending: THREE.NormalBlending,
      depthTest: true,
    });
    this.cloudPlane = new THREE.Mesh(cloudGeom, cloudMat);
    this.cloudPlane.rotation.x = -Math.PI / 2;
    this.cloudPlane.position.y = -1.5;
    this.cloudPlane.renderOrder = 1; // Render clouds before player
    this.scene.add(this.cloudPlane);
  }

  /**
   * Update parallax scrolling and shaders each frame.
   */
  update(deltaTime: number): void {
    this.time += deltaTime;

    if (this.currentEnv === 'land') {
      this.groundTexture.offset.y = wrapOffset(
        this.groundTexture.offset.y + this.groundSpeed * deltaTime * 0.05
      );

      // Update procedural background (forests and lakes) with same scroll
      if (this.bgGenerator) {
        this.bgGenerator.update(deltaTime, this.groundSpeed);
      }
    } else {
      this.oceanMat.uniforms.uTime.value = this.time;
      
      // Also scroll the ocean texture if it exists
      const oceanOffset = this.oceanMat.uniforms.uTextureOffset.value;
      oceanOffset.y = wrapOffset(oceanOffset.y + this.groundSpeed * deltaTime * 0.05);
    }

    // Cloud scrolling (half speed of ground, adjusted for 2x2 repeat vs 4x4 ground)
    if (this.cloudTexture) {
      this.cloudScrollAccum = wrapOffset(
        this.cloudScrollAccum + (this.cloudSpeed * 2) * deltaTime * 0.05
      );
      this.cloudTexture.offset.y = this.cloudScrollAccum;
    }

    // Decay pooled explosion lights (was: one rAF loop per explosion)
    for (const entry of this.explosionLights) {
      if (entry.age >= GameScene.EXPLOSION_LIGHT_DURATION) continue;
      entry.age += deltaTime;
      const t = Math.min(entry.age / GameScene.EXPLOSION_LIGHT_DURATION, 1);
      entry.light.intensity = entry.peak * (1 - t);
    }

    // Twinkle stars
    if (this.starfield) {
      this.starfield.rotation.z += 0.0001;
    }

    // Animate dust motes
    if (this.dustParticles) {
      const dustPositions = this.dustParticles.geometry.attributes.position.array as Float32Array;
      for (let i = 0; i < dustPositions.length / 3; i++) {
        dustPositions[i * 3] += Math.sin(this.time + i * 0.5) * 0.002; // horizontal sway
        dustPositions[i * 3 + 1] += this.dustVelocities[i] * deltaTime; // upward drift
        dustPositions[i * 3 + 2] += Math.cos(this.time * 0.7 + i) * 0.001; // depth sway

        // Wrap around when drifting too high
        if (dustPositions[i * 3 + 1] > 10) {
          dustPositions[i * 3 + 1] = -5;
          dustPositions[i * 3] = (Math.random() - 0.5) * 40;
          dustPositions[i * 3 + 2] = (Math.random() - 0.5) * 40;
        }
      }
      this.dustParticles.geometry.attributes.position.needsUpdate = true;
    }
  }

  /**
   * Flash a temporary explosion point light (fades over 0.3s in
   * update()). Reuses the fixed pool from setupLighting; if all
   * lights are busy, steals the oldest (most faded) one.
   */
  spawnExplosionLight(position: THREE.Vector3, color = 0xff6600, intensity = 3): void {
    let entry = this.explosionLights.find(
      (e) => e.age >= GameScene.EXPLOSION_LIGHT_DURATION
    );
    if (!entry) {
      entry = this.explosionLights.reduce((oldest, e) =>
        e.age > oldest.age ? e : oldest
      );
    }
    entry.light.color.setHex(color);
    entry.light.position.copy(position);
    entry.light.intensity = intensity;
    entry.peak = intensity;
    entry.age = 0;
  }

  dispose(): void {
    if (this.bgGenerator) {
      this.bgGenerator.dispose();
      this.bgGenerator = null;
    }

    // Release GPU resources for everything in the scene.
    // scene.clear() alone only detaches objects; geometries and
    // material programs stay allocated. Textures are NOT disposed
    // here: the ground/ocean maps are TextureManager's shared cache
    // entries (still referenced by its cache and other materials),
    // and disposing them would break the next scene. The one
    // texture this class owns outright is the cloud canvas.
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) materials.add(mat);
      }
      const light = obj as THREE.Light;
      if (light.isLight) light.dispose();
    });
    // Ocean material may not be the ground plane's current material.
    materials.add(this.groundMat);
    materials.add(this.oceanMat);
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();

    this.cloudTexture.dispose();
    this.explosionLights = [];
    this.scene.clear();
  }
}
