import * as THREE from 'three';
import { GameTimer } from './GameTimer';

/**
 * Create a circular particle texture programmatically.
 */
function createParticleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  // Create radial gradient
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.4, 'rgba(255, 255, 255, 0.8)');
  gradient.addColorStop(0.7, 'rgba(255, 200, 100, 0.4)');
  gradient.addColorStop(1, 'rgba(255, 100, 0, 0)');

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/**
 * ParticleSystem — GPU-instanced particle effects for explosions, smoke, sparks, and thruster flames.
 * Enhanced with more particles and better visual effects.
 */

interface Particle {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  color: THREE.Color;
  size: number;
  active: boolean;
  poolIndex: number;
  rotation: number;
  rotationSpeed: number;
}

export type ParticlePreset = 'explosion' | 'smoke' | 'spark' | 'thruster' | 'shockwave' | 'debris';

/**
 * Explosion scale tiers for different enemy sizes.
 */
export interface ExplosionConfig {
  particleCount: number;
  speed: number;
  size: number;
  colors: number[];
  shockwaveCount: number;
  debrisCount: number;
  smokeCount: number;
}

/**
 * Explosion tiers based on enemy size.
 */
export const EXPLOSION_TIERS: Record<string, ExplosionConfig> = {
  // Tiny explosion for very small enemies (size < 0.3)
  tiny: {
    particleCount: 30,
    speed: 6,
    size: 0.15,
    colors: [0xffaa00, 0xff6600, 0xffff66],
    shockwaveCount: 0,
    debrisCount: 5,
    smokeCount: 10,
  },
  // Small explosion for scout-tier enemies (size 0.3-0.5)
  small: {
    particleCount: 50,
    speed: 9,
    size: 0.2,
    colors: [0xff6600, 0xff3300, 0xffaa00, 0xffff00],
    shockwaveCount: 0,
    debrisCount: 10,
    smokeCount: 18,
  },
  // Medium explosion for fighter/heavy enemies (size 0.5-0.8)
  medium: {
    particleCount: 80,
    speed: 12,
    size: 0.28,
    colors: [0xff4400, 0xff6600, 0xff8800, 0xffaa00, 0xffff66],
    shockwaveCount: 1,
    debrisCount: 18,
    smokeCount: 28,
  },
  // Large explosion for elite/heavy enemies (size 0.8-1.1)
  large: {
    particleCount: 120,
    speed: 15,
    size: 0.38,
    colors: [0xff2200, 0xff4400, 0xff6600, 0xff8800, 0xffaa00, 0xffffff],
    shockwaveCount: 2,
    debrisCount: 28,
    smokeCount: 40,
  },
  // Massive explosion for giant enemies (size >= 1.1)
  massive: {
    particleCount: 180,
    speed: 18,
    size: 0.5,
    colors: [0xff0000, 0xff2200, 0xff4400, 0xff6600, 0xff8800, 0xffaa00, 0xffffff, 0xffff66],
    shockwaveCount: 3,
    debrisCount: 40,
    smokeCount: 60,
  },
};

const PRESET_CONFIG: Record<ParticlePreset, {
  count: number;
  speed: number;
  life: number;
  size: number;
  colors: number[];
  gravity: number;
  spread: number;
}> = {
  explosion: {
    count: 60,
    speed: 10,
    life: 0.6,
    size: 0.2,
    colors: [0xff6600, 0xff3300, 0xffaa00, 0xff0000, 0xffff00],
    gravity: -2,
    spread: 1.0,
  },
  smoke: {
    count: 25,
    speed: 2,
    life: 1.2,
    size: 0.35,
    colors: [0x666666, 0x555555, 0x777777, 0x444444],
    gravity: 0.5,
    spread: 0.5,
  },
  spark: {
    count: 40,
    speed: 15,
    life: 0.4,
    size: 0.08,
    colors: [0xffffaa, 0xffff66, 0xffffff, 0xffaa00],
    gravity: -5,
    spread: 1.0,
  },
  thruster: {
    count: 12,
    speed: 4,
    life: 0.25,
    size: 0.1,
    colors: [0xff6600, 0x4488ff, 0xffffff, 0x66ccff],
    gravity: 0,
    spread: 0.3,
  },
  shockwave: {
    count: 1,
    speed: 20,
    life: 0.4,
    size: 0.5,
    colors: [0xffffff],
    gravity: 0,
    spread: 1.0,
  },
  debris: {
    count: 15,
    speed: 6,
    life: 1.0,
    size: 0.15,
    colors: [0x886644, 0x665544, 0x554433, 0x776655],
    gravity: -3,
    spread: 0.8,
  },
};

interface ShockwaveRing {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  startRadius: number;
  endRadius: number;
  opacity: number;
  active: boolean;
}

export class ParticleSystem {
  private particles: Particle[] = [];
  /** Stack of indices into `particles` that are currently inactive. */
  private freeList: number[] = [];
  private mesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private colorAttr: THREE.InstancedBufferAttribute;
  private static readonly MAX_PARTICLES = 4000;
  private static readonly MAX_SHOCKWAVE_RINGS = 16;
  /** Rings lie on the gameplay plane, just below bullets (y=0.2) and
   *  particles (y≈0.25–1), well above the ground (y=-2) / clouds (y=-1.5). */
  private static readonly SHOCKWAVE_Y = 0.12;
  private particleTexture: THREE.CanvasTexture;
  private scene: THREE.Scene;
  private rings: ShockwaveRing[] = [];
  private ringGeometry: THREE.RingGeometry;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.particleTexture = createParticleTexture();

    const geom = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: this.particleTexture,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    this.mesh = new THREE.InstancedMesh(geom, mat, ParticleSystem.MAX_PARTICLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    // Nothing to draw until the first update() fills instance slots;
    // otherwise the default count would render MAX_PARTICLES identity
    // matrices stacked at the origin.
    this.mesh.count = 0;

    // Per-instance color
    const colors = new Float32Array(ParticleSystem.MAX_PARTICLES * 3);
    this.colorAttr = new THREE.InstancedBufferAttribute(colors, 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = this.colorAttr;

    // Enable both layer 0 (default) and layer 1 (bloom)
    this.mesh.layers.enable(0);
    this.mesh.layers.enable(1);

    scene.add(this.mesh);

    // Shockwave ring pool: unit ring (outer radius 1) scaled per instance.
    // RingGeometry lies in XY; rotation.x=-PI/2 lays it flat on XZ facing up.
    this.ringGeometry = new THREE.RingGeometry(0.88, 1, 64);
    for (let i = 0; i < ParticleSystem.MAX_SHOCKWAVE_RINGS; i++) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      const ringMesh = new THREE.Mesh(this.ringGeometry, ringMat);
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.y = ParticleSystem.SHOCKWAVE_Y;
      ringMesh.frustumCulled = false;
      ringMesh.visible = false;
      ringMesh.layers.enable(1); // bloom, like the particles
      scene.add(ringMesh);
      this.rings.push({
        mesh: ringMesh,
        material: ringMat,
        age: 0,
        life: 1,
        startRadius: 0,
        endRadius: 1,
        opacity: 0.85,
        active: false,
      });
    }

    // Pre-allocate particles; free list starts with every index
    // (pushed in reverse so pop() hands them out in order).
    for (let i = 0; i < ParticleSystem.MAX_PARTICLES; i++) {
      this.particles.push({
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        color: new THREE.Color(),
        size: 0.1,
        active: false,
        poolIndex: i,
        rotation: 0,
        rotationSpeed: 0,
      });
    }
    for (let i = ParticleSystem.MAX_PARTICLES - 1; i >= 0; i--) {
      this.freeList.push(i);
    }
  }

  /**
   * Spawn a burst of particles at the given position.
   */
  emit(preset: ParticlePreset, x: number, y: number, z: number): void {
    const config = PRESET_CONFIG[preset];

    // A shockwave is an expanding ring, not a point particle.
    if (preset === 'shockwave') {
      this.spawnShockwave(x, z, {
        color: config.colors[0],
        // Preset speed 20 over life 0.4 would reach radius 8; half of
        // that reads as a ring rather than a screen-wide flash.
        endRadius: config.speed * config.life * 0.55,
        life: config.life,
        opacity: 0.85,
      });
      return;
    }

    for (let i = 0; i < config.count; i++) {
      const p = this.acquireParticle();
      if (!p) break;

      p.position.set(x, y, z);

      // Random direction with spread
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI * config.spread;
      const spd = config.speed * (0.5 + Math.random() * 0.5);
      p.velocity.set(
        Math.cos(theta) * Math.cos(phi) * spd,
        Math.sin(phi) * spd * 0.5 + config.gravity,
        Math.sin(theta) * Math.cos(phi) * spd
      );

      p.life = config.life * (0.7 + Math.random() * 0.6);
      p.maxLife = p.life;
      p.size = config.size * (0.8 + Math.random() * 0.4);
      p.color.set(config.colors[Math.floor(Math.random() * config.colors.length)]);
      p.rotation = Math.random() * Math.PI * 2;
      p.rotationSpeed = (Math.random() - 0.5) * 10;
      p.active = true;
    }
  }

  /**
   * Spawn a scaled explosion based on enemy size.
   */
  emitExplosion(tier: 'tiny' | 'small' | 'medium' | 'large' | 'massive', x: number, y: number, z: number): void {
    const config = EXPLOSION_TIERS[tier];

    // Main explosion particles
    let spawned = 0;
    for (let i = 0; i < config.particleCount; i++) {
      const p = this.acquireParticle();
      if (!p) break;
      spawned++;

      p.position.set(x, y, z);

      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI;
      const spd = config.speed * (0.5 + Math.random() * 0.5);
      p.velocity.set(
        Math.cos(theta) * Math.cos(phi) * spd,
        Math.sin(phi) * spd * 0.5 + PRESET_CONFIG.explosion.gravity,
        Math.sin(theta) * Math.cos(phi) * spd
      );

      p.life = PRESET_CONFIG.explosion.life * (0.7 + Math.random() * 0.6);
      p.maxLife = p.life;
      p.size = config.size * (0.8 + Math.random() * 0.4);
      p.color.set(config.colors[Math.floor(Math.random() * config.colors.length)]);
      p.rotation = Math.random() * Math.PI * 2;
      p.rotationSpeed = (Math.random() - 0.5) * 10;
      p.active = true;
    }
    
    // Shockwave rings (game-loop driven), scaled by tier: medium
    // reaches radius ~4.2, large ~5.3, massive ~6.3. Successive rings
    // are slower, wider and more orange than the white-hot first one.
    const ringColors = [0xffffff, 0xffcc66, 0xff8833];
    for (let s = 0; s < config.shockwaveCount; s++) {
      GameTimer.getInstance().schedule(s * 0.08, () => {
        this.spawnShockwave(x, z, {
          color: ringColors[Math.min(s, ringColors.length - 1)],
          endRadius: config.speed * 0.35 * (1 + s * 0.15),
          life: PRESET_CONFIG.shockwave.life + s * 0.08,
          opacity: 0.85 - s * 0.15,
        });
      });
    }

    // Debris
    for (let i = 0; i < config.debrisCount; i++) {
      const p = this.acquireParticle();
      if (!p) break;

      p.position.set(x, y + 0.3, z);

      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI * 0.8;
      const spd = PRESET_CONFIG.debris.speed * (0.6 + Math.random() * 0.4);
      p.velocity.set(
        Math.cos(theta) * Math.cos(phi) * spd,
        Math.sin(phi) * spd * 0.3 + PRESET_CONFIG.debris.gravity,
        Math.sin(theta) * Math.cos(phi) * spd
      );

      p.life = PRESET_CONFIG.debris.life * (0.8 + Math.random() * 0.4);
      p.maxLife = p.life;
      p.size = PRESET_CONFIG.debris.size * (0.5 + Math.random() * 0.5);
      p.color.set(PRESET_CONFIG.debris.colors[Math.floor(Math.random() * PRESET_CONFIG.debris.colors.length)]);
      p.rotation = Math.random() * Math.PI * 2;
      p.rotationSpeed = (Math.random() - 0.5) * 5;
      p.active = true;
    }

    // Smoke
    for (let i = 0; i < config.smokeCount; i++) {
      const p = this.acquireParticle();
      if (!p) break;

      p.position.set(x, y + 0.2, z);

      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI * PRESET_CONFIG.smoke.spread;
      const spd = PRESET_CONFIG.smoke.speed * (0.4 + Math.random() * 0.3);
      p.velocity.set(
        Math.cos(theta) * Math.cos(phi) * spd,
        Math.sin(phi) * spd * 0.5 + PRESET_CONFIG.smoke.gravity,
        Math.sin(theta) * Math.cos(phi) * spd
      );

      p.life = PRESET_CONFIG.smoke.life * (0.7 + Math.random() * 0.5);
      p.maxLife = p.life;
      p.size = PRESET_CONFIG.smoke.size * (0.8 + Math.random() * 0.4);
      p.color.set(PRESET_CONFIG.smoke.colors[Math.floor(Math.random() * PRESET_CONFIG.smoke.colors.length)]);
      p.rotation = Math.random() * Math.PI * 2;
      p.rotationSpeed = (Math.random() - 0.5) * 3;
      p.active = true;
    }
  }

  private acquireParticle(): Particle | null {
    const index = this.freeList.pop();
    if (index === undefined) return null;
    return this.particles[index];
  }

  /**
   * Start (or steal the most-expired) shockwave ring at (x, z).
   * The ring expands from a small radius to endRadius while fading out;
   * progress is driven from update().
   */
  private spawnShockwave(
    x: number,
    z: number,
    opts: { color: number; endRadius: number; life: number; opacity: number }
  ): void {
    if (this.disposed) return;
    let ring = this.rings.find((r) => !r.active);
    if (!ring) {
      // Pool exhausted: recycle the ring closest to finishing.
      ring = this.rings.reduce((a, b) => (a.age / a.life >= b.age / b.life ? a : b));
    }
    ring.active = true;
    ring.age = 0;
    ring.life = opts.life;
    ring.startRadius = Math.max(0.25, opts.endRadius * 0.08);
    ring.endRadius = opts.endRadius;
    ring.opacity = opts.opacity;
    ring.material.color.set(opts.color);
    ring.material.opacity = opts.opacity;
    ring.mesh.position.set(x, ParticleSystem.SHOCKWAVE_Y, z);
    ring.mesh.scale.setScalar(ring.startRadius);
    ring.mesh.visible = true;
  }

  private updateShockwaves(deltaTime: number): void {
    for (const ring of this.rings) {
      if (!ring.active) continue;
      ring.age += deltaTime;
      const t = ring.age / ring.life;
      if (t >= 1) {
        ring.active = false;
        ring.mesh.visible = false;
        ring.material.opacity = 0;
        continue;
      }
      // Ease-out expansion: fast blast front that decelerates.
      const eased = 1 - Math.pow(1 - t, 3);
      const radius = ring.startRadius + (ring.endRadius - ring.startRadius) * eased;
      ring.mesh.scale.setScalar(radius);
      ring.material.opacity = ring.opacity * (1 - t) * (1 - t);
    }
  }

  update(deltaTime: number): void {
    let visibleCount = 0;

    for (const p of this.particles) {
      if (!p.active) continue;

      p.position.x += p.velocity.x * deltaTime;
      p.position.y += p.velocity.y * deltaTime;
      p.position.z += p.velocity.z * deltaTime;
      
      p.velocity.y += -3 * deltaTime; // Global gravity
      p.life -= deltaTime;
      p.rotation += p.rotationSpeed * deltaTime;

      if (p.life <= 0) {
        p.active = false;
        this.freeList.push(p.poolIndex);
        continue;
      }

      const alpha = p.life / p.maxLife;

      this.dummy.position.copy(p.position);
      // Lay the quad flat facing up (top-down camera). With the default
      // XYZ Euler order the matrix is Rx * Ry * Rz, so Rz spins the quad
      // in its own plane first and Rx(-PI/2) then lays it flat with its
      // normal pointing +Y — spin stays visible as in-plane rotation.
      // (The old lookAt(point directly above) was degenerate and also
      // overwrote the spin entirely.)
      this.dummy.rotation.set(-Math.PI / 2, 0, p.rotation);
      this.dummy.scale.set(p.size * alpha, p.size * alpha, p.size * alpha);
      this.dummy.updateMatrix();

      this.mesh.setMatrixAt(visibleCount, this.dummy.matrix);

      // Color with fade and HDR boost for explosive glow
      const hdrBoost = 1.5;
      this.colorAttr.setXYZ(
        visibleCount, 
        p.color.r * alpha * hdrBoost, 
        p.color.g * alpha * hdrBoost, 
        p.color.b * alpha * hdrBoost
      );

      visibleCount++;
    }

    // Only the first visibleCount instances are drawn (mesh.count), so
    // there is no need to zero the rest. Upload just the active prefix:
    // in three r173, needsUpdate bumps the attribute version and the
    // renderer uploads only the updateRanges (in array elements) when
    // any are set, clearing them after the upload.
    this.mesh.count = visibleCount;
    const matrixAttr = this.mesh.instanceMatrix;
    matrixAttr.clearUpdateRanges();
    this.colorAttr.clearUpdateRanges();
    if (visibleCount > 0) {
      matrixAttr.addUpdateRange(0, visibleCount * 16); // 16 floats per matrix
      matrixAttr.needsUpdate = true;
      this.colorAttr.addUpdateRange(0, visibleCount * this.colorAttr.itemSize);
      this.colorAttr.needsUpdate = true;
    }

    this.updateShockwaves(deltaTime);
  }

  /**
   * Clear all active particles.
   */
  clear(): void {
    for (const p of this.particles) {
      p.active = false;
    }
    // Rebuild the free list from scratch (avoids double-entries).
    this.freeList.length = 0;
    for (let i = ParticleSystem.MAX_PARTICLES - 1; i >= 0; i--) {
      this.freeList.push(i);
    }
    for (const ring of this.rings) {
      ring.active = false;
      ring.mesh.visible = false;
      ring.material.opacity = 0;
    }
    this.mesh.count = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.particleTexture.dispose();
    for (const ring of this.rings) {
      this.scene.remove(ring.mesh);
      ring.material.dispose();
    }
    this.ringGeometry.dispose(); // shared by all ring meshes
    this.rings.length = 0;
    this.freeList.length = 0;
  }
}
