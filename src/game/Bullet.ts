import * as THREE from 'three';
import { Pool, Poolable } from '../systems/Pool';

/**
 * Code-drawn beam texture: white-hot capsule core fading to
 * transparent edges and tail, tinted by the material colour.
 * Head of the beam is at the top of the texture (v=1).
 */
function createBeamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  // soft outer falloff
  let gr = g.createRadialGradient(32, 44, 2, 32, 64, 62);
  gr.addColorStop(0, 'rgba(255,255,255,0.85)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.35)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 128);
  // capsule core, tapered tail
  gr = g.createLinearGradient(0, 6, 0, 124);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.55, 'rgba(255,255,255,0.9)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(32, 4);
  g.quadraticCurveTo(43, 22, 41, 58);
  g.quadraticCurveTo(39, 96, 32, 124);
  g.quadraticCurveTo(25, 96, 23, 58);
  g.quadraticCurveTo(21, 22, 32, 4);
  g.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Lay a beam plane flat with its white-hot head toward local +Z.
 * The texture head is at canvas top → v=1 → plane +Y. rotateX(-PI/2)
 * lays the plane flat (normal +Y) but sends +Y to -Z, so the head
 * would trail: dummy.lookAt() points local +Z along the velocity.
 * The extra rotateY(PI) flips head to +Z while keeping the normal up
 * (the texture is left-right symmetric, so mirroring is invisible).
 */
function orientBeamGeometry(geom: THREE.PlaneGeometry): void {
  geom.rotateX(-Math.PI / 2);
  geom.rotateY(Math.PI);
}

/**
 * A single bullet instance (data only, rendering is batched via InstancedMesh).
 */
export class BulletData implements Poolable {
  active = false;
  position = new THREE.Vector3();
  /** Position at the start of the current frame's move; collision uses
   *  the prevPosition→position segment so fast bullets can't tunnel. */
  prevPosition = new THREE.Vector3();
  velocity = new THREE.Vector3();
  damage = 10;
  lifetime = 5; // seconds
  age = 0;
  poolIndex = -1;
  /** 'player' or 'enemy' */
  owner: 'player' | 'enemy' = 'player';
  /** Visual type: 0=vulcan, 1=laser, 2=homing (if projectile) */
  type = 0;
  /** Homing target position (live reference), steered toward in update. */
  target: THREE.Vector3 | null = null;
  /** Laser beams: pass through enemies instead of dying on first hit.
   *  Collision records every damaged target in hitTargets so each
   *  enemy is settled at most once per projectile. */
  pierce = false;
  /** Targets already damaged by this piercing projectile. Keys are
   *  enemy hitbox indices (numbers, boss included) or missile objects.
   *  Allocated once per pooled bullet, cleared on reset. */
  hitTargets: Set<unknown> = new Set();
  /** Enemy homing bullets: max turn rate toward steerTarget, rad/s.
   *  0 = flies straight. Limited so the player can dodge. */
  steerRate = 0;
  /** Live position reference an enemy homing bullet steers toward. */
  steerTarget: THREE.Vector3 | null = null;

  reset(): void {
    this.position.set(0, 0, 0);
    this.prevPosition.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.damage = 10;
    this.lifetime = 5;
    this.age = 0;
    this.owner = 'player';
    this.type = 0;
    this.target = null;
    this.pierce = false;
    this.hitTargets.clear();
    this.steerRate = 0;
    this.steerTarget = null;
    this.poolIndex = -1;
  }
}

/**
 * HomingBeamData — Data for homing laser beams.
 * Rendered via InstancedMesh and custom Bezier shader.
 */
export class HomingBeamData implements Poolable {
  active = false;
  poolIndex = -1;
  age = 0;
  lifetime = 0.22;
  
  start = new THREE.Vector3();
  control = new THREE.Vector3();
  end = new THREE.Vector3();
  
  reset(): void {
    this.active = false;
    this.poolIndex = -1;
    this.age = 0;
    this.lifetime = 0.22;
    this.start.set(0, 0, 0);
    this.control.set(0, 0, 0);
    this.end.set(0, 0, 0);
  }
}

/**
 * BulletManager — Manages all bullets using object pools and InstancedMesh rendering.
 * Separate pools for player and enemy bullets.
 */
export class BulletManager {
  private playerPool: Pool<BulletData>;
  private enemyPool: Pool<BulletData>;
  private homingPool: Pool<HomingBeamData>;

  // InstancedMeshes for rendering
  private vulcanMesh: THREE.InstancedMesh;
  private vulcanGlowMesh: THREE.InstancedMesh;
  private laserMesh: THREE.InstancedMesh;
  private laserGlowMesh: THREE.InstancedMesh;
  private enemyBulletMesh: THREE.InstancedMesh;
  private enemyGlowMesh: THREE.InstancedMesh;
  
  private homingMesh: THREE.InstancedMesh;
  private homingStartAttr: THREE.InstancedBufferAttribute;
  private homingControlAttr: THREE.InstancedBufferAttribute;
  private homingEndAttr: THREE.InstancedBufferAttribute;
  private homingAlphaAttr: THREE.InstancedBufferAttribute;

  private dummy = new THREE.Object3D();
  private scene: THREE.Scene;
  /** One beam texture shared by all four beam materials (was: one
   *  identical canvas texture generated per material). Owned here and
   *  disposed exactly once in dispose(); a rebuilt BulletManager
   *  creates a fresh one, so there is no use-after-dispose. */
  private beamTexture: THREE.CanvasTexture;
  private disposed = false;
  private static readonly TEMP_VEC = new THREE.Vector3();
  private static readonly TEMP_VEC_B = new THREE.Vector3();
  private static readonly TEMP_VEC_C = new THREE.Vector3();

  private static readonly PLAYER_POOL_SIZE = 500;
  private static readonly ENEMY_POOL_SIZE = 1500;
  private static readonly MAX_ENEMY_BULLETS = 600;

  // Bounds for cleanup
  private static readonly BOUNDS = 50;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.beamTexture = createBeamTexture();

    // Create pools
    this.playerPool = new Pool<BulletData>(
      () => new BulletData(),
      BulletManager.PLAYER_POOL_SIZE
    );
    this.enemyPool = new Pool<BulletData>(
      () => new BulletData(),
      BulletManager.ENEMY_POOL_SIZE
    );
    this.homingPool = new Pool<HomingBeamData>(
      () => new HomingBeamData(),
      20 // MAX_HOMING_BEAMS
    );

    // Initialize homing beam renderer (Bezier Shader + InstancedMesh)
    const hGeom = new THREE.PlaneGeometry(1, 1, 1, 16);
    const hMat = new THREE.ShaderMaterial({
      uniforms: {},
      vertexShader: `
        attribute vec3 iStart;
        attribute vec3 iControl;
        attribute vec3 iEnd;
        attribute float iAlpha;
        varying float vAlpha;
        varying float vProgress;
        void main() {
          float t = uv.y; 
          vProgress = t;
          vAlpha = iAlpha;
          // Bezier P(t) = (1-t)²P0 + 2(1-t)tP1 + t²P2
          vec3 pos = (1.0-t)*(1.0-t)*iStart + 2.0*(1.0-t)*t*iControl + t*t*iEnd;
          // Tangent P'(t) = 2(1-t)(P1-P0) + 2t(P2-P1)
          vec3 tangent = normalize(2.0*(1.0-t)*(iControl - iStart) + 2.0*t*(iEnd - iControl));
          vec3 normal = vec3(-tangent.z, 0.0, tangent.x);
          pos += normal * (uv.x - 0.5) * 0.4; // thickness
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        varying float vProgress;
        void main() {
          float glow = sin(vProgress * 3.14159);
          vec3 col = vec3(0.8, 0.2, 1.0) * vAlpha * glow * 2.0;
          gl_FragColor = vec4(col, vAlpha * glow);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.homingMesh = new THREE.InstancedMesh(hGeom, hMat, 20);
    this.homingMesh.frustumCulled = false;
    this.homingMesh.count = 0;
    this.homingMesh.layers.enable(1);

    this.homingStartAttr = new THREE.InstancedBufferAttribute(new Float32Array(20 * 3), 3);
    this.homingControlAttr = new THREE.InstancedBufferAttribute(new Float32Array(20 * 3), 3);
    this.homingEndAttr = new THREE.InstancedBufferAttribute(new Float32Array(20 * 3), 3);
    this.homingAlphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(20), 1);
    for (const attr of [this.homingStartAttr, this.homingControlAttr, this.homingEndAttr, this.homingAlphaAttr]) {
      attr.setUsage(THREE.DynamicDrawUsage);
    }
    
    hGeom.setAttribute('iStart', this.homingStartAttr);
    hGeom.setAttribute('iControl', this.homingControlAttr);
    hGeom.setAttribute('iEnd', this.homingEndAttr);
    hGeom.setAttribute('iAlpha', this.homingAlphaAttr);
    
    scene.add(this.homingMesh);

    // Vulcan bullets — hot glowing tracer rounds
    const vGeom = new THREE.PlaneGeometry(0.24, 0.66);
    orientBeamGeometry(vGeom);
    const vMat = new THREE.MeshBasicMaterial({
      color: 0xff5588,
      map: this.beamTexture,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.vulcanMesh = new THREE.InstancedMesh(vGeom, vMat, BulletManager.PLAYER_POOL_SIZE);
    this.vulcanMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.vulcanMesh.frustumCulled = false;
    this.vulcanMesh.count = 0;
    this.vulcanMesh.layers.enable(1); // bloom
    scene.add(this.vulcanMesh);

    // Vulcan glow halo (wider, dimmer layer behind each tracer)
    const vGlowGeom = new THREE.PlaneGeometry(0.46, 0.88);
    orientBeamGeometry(vGlowGeom);
    const vGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff2266,
      map: this.beamTexture,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.vulcanGlowMesh = new THREE.InstancedMesh(vGlowGeom, vGlowMat, BulletManager.PLAYER_POOL_SIZE);
    this.vulcanGlowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.vulcanGlowMesh.frustumCulled = false;
    this.vulcanGlowMesh.count = 0;
    this.vulcanGlowMesh.layers.enable(1); // bloom
    scene.add(this.vulcanGlowMesh);

    // Laser — white-hot inner core
    const lCoreGeom = new THREE.PlaneGeometry(0.32, 1.55);
    orientBeamGeometry(lCoreGeom);
    const lCoreMat = new THREE.MeshBasicMaterial({
      color: 0xccddff,
      map: this.beamTexture,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.laserMesh = new THREE.InstancedMesh(lCoreGeom, lCoreMat, BulletManager.PLAYER_POOL_SIZE);
    this.laserMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.laserMesh.frustumCulled = false;
    this.laserMesh.count = 0;
    this.laserMesh.layers.enable(1); // bloom
    scene.add(this.laserMesh);

    // Laser — blue outer sheath (wider glow)
    const lSheathGeom = new THREE.PlaneGeometry(0.7, 1.8);
    orientBeamGeometry(lSheathGeom);
    const lSheathMat = new THREE.MeshBasicMaterial({
      color: 0x0055ff,
      map: this.beamTexture,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.laserGlowMesh = new THREE.InstancedMesh(lSheathGeom, lSheathMat, BulletManager.PLAYER_POOL_SIZE);
    this.laserGlowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.laserGlowMesh.frustumCulled = false;
    this.laserGlowMesh.count = 0;
    this.laserGlowMesh.layers.enable(1); // bloom
    scene.add(this.laserGlowMesh);

    // Enemy bullets — smooth glowing orbs
    const eGeom = new THREE.SphereGeometry(0.13, 12, 12);
    const eMat = new THREE.MeshBasicMaterial({
      color: 0xffcc44,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.enemyBulletMesh = new THREE.InstancedMesh(eGeom, eMat, BulletManager.ENEMY_POOL_SIZE);
    this.enemyBulletMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.enemyBulletMesh.frustumCulled = false;
    this.enemyBulletMesh.count = 0;
    this.enemyBulletMesh.layers.enable(1); // bloom
    scene.add(this.enemyBulletMesh);

    // Enemy bullet glow halos (larger, dimmer)
    const eGlowGeom = new THREE.SphereGeometry(0.25, 8, 8);
    const eGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff8800,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.enemyGlowMesh = new THREE.InstancedMesh(eGlowGeom, eGlowMat, BulletManager.ENEMY_POOL_SIZE);
    this.enemyGlowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.enemyGlowMesh.frustumCulled = false;
    this.enemyGlowMesh.count = 0;
    this.enemyGlowMesh.layers.enable(1); // bloom
    scene.add(this.enemyGlowMesh);
  }

  /**
   * Spawn a player bullet.
   */
  spawnPlayerBullet(x: number, z: number, vx: number, vz: number, damage = 10, type = 0, target: THREE.Vector3 | null = null, pierce = false): BulletData | null {
    const bullet = this.playerPool.acquire();
    if (!bullet) return null;
    bullet.position.set(x, 0.2, z);
    bullet.prevPosition.copy(bullet.position);
    bullet.velocity.set(vx, 0, vz);
    bullet.damage = damage;
    bullet.type = type;
    bullet.owner = 'player';
    bullet.target = target;
    bullet.pierce = pierce;
    return bullet;
  }

  /**
   * Spawn an enemy bullet.
   */
  spawnEnemyBullet(x: number, z: number, vx: number, vz: number, damage = 10, steerRate = 0, steerTarget: THREE.Vector3 | null = null): BulletData | null {
    // Enforce max enemy bullet count
    if (this.enemyPool.activeCount >= BulletManager.MAX_ENEMY_BULLETS) {
      return null;
    }
    const bullet = this.enemyPool.acquire();
    if (!bullet) return null;
    bullet.position.set(x, 0.2, z);
    bullet.prevPosition.copy(bullet.position);
    bullet.velocity.set(vx, 0, vz);
    bullet.damage = damage;
    bullet.owner = 'enemy';
    bullet.steerRate = steerRate;
    bullet.steerTarget = steerTarget;
    return bullet;
  }

  /**
   * Update all bullets: move, age, recycle out-of-bounds.
   */
  update(deltaTime: number): void {
    this.updatePool(this.playerPool, deltaTime);
    this.updatePool(this.enemyPool, deltaTime);
    
    // Update homing beams
    let hIdx = 0;
    this.homingPool.forEach((beam) => {
      beam.age += deltaTime;
      if (beam.age >= beam.lifetime) {
        this.homingPool.release(beam);
        return;
      }
      
      const alpha = 1.0 - (beam.age / beam.lifetime);
      this.homingStartAttr.setXYZ(hIdx, beam.start.x, beam.start.y, beam.start.z);
      this.homingControlAttr.setXYZ(hIdx, beam.control.x, beam.control.y, beam.control.z);
      this.homingEndAttr.setXYZ(hIdx, beam.end.x, beam.end.y, beam.end.z);
      this.homingAlphaAttr.setX(hIdx, alpha);
      hIdx++;
    });
    
    // Only the first hIdx instances are drawn; upload just that prefix
    // (updateRanges are in array elements) and skip the upload entirely
    // when no beams are active.
    this.homingMesh.count = hIdx;
    for (const attr of [this.homingStartAttr, this.homingControlAttr, this.homingEndAttr, this.homingAlphaAttr]) {
      attr.clearUpdateRanges();
      if (hIdx > 0) {
        attr.addUpdateRange(0, hIdx * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
    
    // Separate player bullets by type for rendering
    let vIdx = 0, lIdx = 0;
    this.playerPool.forEach((bullet) => {
      this.dummy.position.copy(bullet.position);
      // Align bullet rotation to match velocity vector
      BulletManager.TEMP_VEC.set(
        bullet.position.x + bullet.velocity.x,
        bullet.position.y + bullet.velocity.y,
        bullet.position.z + bullet.velocity.z
      );
      this.dummy.lookAt(BulletManager.TEMP_VEC);
      this.dummy.updateMatrix();
      
      if (bullet.type === 0) {
        this.vulcanMesh.setMatrixAt(vIdx, this.dummy.matrix);
        this.vulcanGlowMesh.setMatrixAt(vIdx, this.dummy.matrix);
        vIdx++;
      } else if (bullet.type === 1) {
        this.laserMesh.setMatrixAt(lIdx, this.dummy.matrix);
        this.laserGlowMesh.setMatrixAt(lIdx, this.dummy.matrix);
        lIdx++;
      }
    });
    
    this.finalizeMesh(this.vulcanMesh, vIdx);
    this.finalizeMesh(this.vulcanGlowMesh, vIdx);
    this.finalizeMesh(this.laserMesh, lIdx);
    this.finalizeMesh(this.laserGlowMesh, lIdx);

    // Enemy bullets
    let eIdx = 0;
    this.enemyPool.forEach((bullet) => {
      this.dummy.position.copy(bullet.position);
      BulletManager.TEMP_VEC.set(
        bullet.position.x + bullet.velocity.x,
        bullet.position.y + bullet.velocity.y,
        bullet.position.z + bullet.velocity.z
      );
      this.dummy.lookAt(BulletManager.TEMP_VEC);
      this.dummy.updateMatrix();
      this.enemyBulletMesh.setMatrixAt(eIdx, this.dummy.matrix);
      this.enemyGlowMesh.setMatrixAt(eIdx, this.dummy.matrix);
      eIdx++;
    });
    this.finalizeMesh(this.enemyBulletMesh, eIdx);
    this.finalizeMesh(this.enemyGlowMesh, eIdx);
  }

  private finalizeMesh(mesh: THREE.InstancedMesh, activeCount: number): void {
    // Instances past activeCount are not drawn (mesh.count), so no
    // zeroing pass is needed. Upload only the active prefix: in three
    // r173, needsUpdate bumps the attribute version and the renderer
    // uploads only the updateRanges (in array elements, 16 floats per
    // instance matrix) when any are set, clearing them afterwards.
    mesh.count = activeCount;
    const attr = mesh.instanceMatrix;
    attr.clearUpdateRanges();
    if (activeCount > 0) {
      attr.addUpdateRange(0, activeCount * 16);
      attr.needsUpdate = true;
    }
  }

  /**
   * Draw a homing laser beam connecting two points.
   */
  drawHomingBeam(start: THREE.Vector3, end: THREE.Vector3): void {
    const beam = this.homingPool.acquire();
    if (!beam) return;

    beam.start.copy(start);
    beam.end.copy(end);
    beam.age = 0;

    // Calculate a control point to make the curve flex outward
    const mid = BulletManager.TEMP_VEC.addVectors(start, end).multiplyScalar(0.5);
    const dir = BulletManager.TEMP_VEC_B.subVectors(end, start).normalize();
    const dist = start.distanceTo(end);

    // Perpendicular vector for the bow effect
    const perp = BulletManager.TEMP_VEC_C.set(-dir.z, 0, dir.x).multiplyScalar(dist * 0.4);
    if (Math.random() > 0.5) perp.negate();

    beam.control.copy(mid.add(perp));
  }

  private updatePool(pool: Pool<BulletData>, deltaTime: number): void {
    pool.forEach((bullet) => {
      // Enemy homing bullets bend toward the player at a limited turn
      // rate (speed preserved), so sidestepping still dodges them.
      if (bullet.steerRate > 0 && bullet.steerTarget) {
        const desired = BulletManager.TEMP_VEC
          .subVectors(bullet.steerTarget, bullet.position)
          .setY(0);
        const speed = bullet.velocity.length();
        if (desired.lengthSq() > 0.0001 && speed > 0) {
          desired.normalize();
          const current = BulletManager.TEMP_VEC_B.copy(bullet.velocity).normalize();
          const angle = current.angleTo(desired);
          if (angle > 0.001) {
            const t = Math.min(1, (bullet.steerRate * deltaTime) / angle);
            current.lerp(desired, t).normalize().multiplyScalar(speed);
            bullet.velocity.copy(current);
          }
        }
      }
      // Homing projectiles steer toward their (moving) target instead of
      // flying straight from the initial aim.
      if (bullet.target) {
        const desired = BulletManager.TEMP_VEC
          .subVectors(bullet.target, bullet.position)
          .setY(0);
        const speed = bullet.velocity.length();
        if (desired.lengthSq() > 0.0001 && speed > 0) {
          desired.normalize();
          const current = BulletManager.TEMP_VEC_B.copy(bullet.velocity).normalize();
          const angle = current.angleTo(desired);
          if (angle > 0.001) {
            const maxTurn = 10 * deltaTime; // rad/s
            const t = Math.min(1, maxTurn / angle);
            current.lerp(desired, t).normalize().multiplyScalar(speed);
            bullet.velocity.copy(current);
          }
        }
      }
      bullet.prevPosition.copy(bullet.position);
      bullet.position.x += bullet.velocity.x * deltaTime;
      bullet.position.y += bullet.velocity.y * deltaTime;
      bullet.position.z += bullet.velocity.z * deltaTime;
      bullet.age += deltaTime;

      // Recycle if out of bounds or expired. Enemy bullets get much
      // tighter bounds than the old ±50: slow radial/flower bullets
      // otherwise lingered their full 5s lifetime far off-screen,
      // holding pool slots and inflating the on-screen bullet count.
      const outOfBounds = bullet.owner === 'enemy'
        ? Math.abs(bullet.position.x) > 18 ||
          bullet.position.z > 18 ||
          bullet.position.z < -22
        : Math.abs(bullet.position.x) > BulletManager.BOUNDS ||
          Math.abs(bullet.position.z) > BulletManager.BOUNDS;
      if (bullet.age >= bullet.lifetime || outOfBounds) {
        pool.release(bullet);
      }
    });
  }

  /**
   * Get all active player bullets (for collision checks).
   */
  getActivePlayerBullets(): BulletData[] {
    return this.playerPool.getActive();
  }

  /**
   * Get all active enemy bullets (for collision checks).
   */
  getActiveEnemyBullets(): BulletData[] {
    return this.enemyPool.getActive();
  }

  /**
   * Release a specific bullet back to its pool.
   */
  releaseBullet(bullet: BulletData): void {
    if (bullet.owner === 'player') {
      this.playerPool.release(bullet);
    } else {
      this.enemyPool.release(bullet);
    }
  }

  /**
   * Clear all enemy bullets (e.g., bomb effect).
   */
  clearAllEnemyBullets(): void {
    this.enemyPool.releaseAll();
  }

  /**
   * Clear all bullets.
   */
  clearAll(): void {
    this.playerPool.releaseAll();
    this.enemyPool.releaseAll();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const meshes = [
      this.vulcanMesh,
      this.vulcanGlowMesh,
      this.laserMesh,
      this.laserGlowMesh,
      this.enemyBulletMesh,
      this.enemyGlowMesh,
      this.homingMesh,
    ];
    for (const mesh of meshes) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      const material = mesh.material as THREE.MeshBasicMaterial;
      // The beam materials share this.beamTexture; dispose it once
      // below rather than once per material. Any other map (none
      // today) is owned by its material and disposed with it.
      if (material.map && material.map !== this.beamTexture) {
        material.map.dispose();
      }
      material.dispose();
    }
    this.beamTexture.dispose();
  }
}

// Deprecated HomingBeamVisual class removed for performance optimization.

