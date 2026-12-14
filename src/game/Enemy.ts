import * as THREE from 'three';
import { BulletManager } from './Bullet';
import { MissileManager } from './MissileManager';
import { TextureManager } from '../systems/TextureManager';
import { GameTimer } from '../systems/GameTimer';

/**
 * EnemyConfig — Data-driven enemy definition loaded from JSON.
 */
export interface EnemyConfig {
  id: string;
  tier: string;
  name: string;
  hp: number;
  speed: number;
  score: number;
  attack: {
    type: string;
    cooldown: number;
    bullets: number;
    speed: number;
    angle?: number;
    steer?: number;
    rotSpeed?: number;
    rings?: number;
  };
  ai: string;
  drop: { medal: number; powerup: number; bomb: number };
  size: number;
  color: string;
}

/**
 * Enemy — A single runtime enemy instance.
 */
export class Enemy {
  public config: EnemyConfig;
  public mesh: THREE.Mesh;
  public position: THREE.Vector3;
  public hp: number;
  public alive = true;
  public score: number;

  // AI state
  public aiTimer = 0;
  public aiPhase = 0;
  public spawnTime = 0;
  public patrolTarget: THREE.Vector3 | null = null;
  public sineOffset = 0;
  public startX = 0;

  // Side-entry state (stage gimmicks): 'side' crosses the screen and
  // leaves, 'pincer' converges on entryTargetX then hands over to the
  // normal AI. Null for ordinary top-entry waves.
  public entryMode: 'side' | 'pincer' | null = null;
  public entryVx = 0;
  public entryVz = 0;
  public entryTargetX = 0;
  /** Spawned by a boss summon (counts against the summon cap). */
  public summoned = false;

  // Energy shield (shielded elites): absorbs damage before the hull.
  public shieldHp = 0;
  public shieldMaxHp = 0;
  /** Set when the shield breaks; Level consumes it for FX/score. */
  public shieldBrokePending = false;
  private shieldMesh: THREE.Mesh | null = null;
  private shieldFlashTimer = 0;

  // Attack state
  public fireTimer: number;
  /** Drone-carrier launch timer (spawn_units AI), seconds. */
  public spawnTimer = 0;
  private rotAngle = 0;

  // Visual enhancements
  private glowMesh: THREE.Mesh | null = null;
  private hitFlashTimer = 0;
  private bobPhase = Math.random() * Math.PI * 2;

  private static readonly TEMP_VEC_DIR = new THREE.Vector3();
  private static readonly TEMP_VEC_POS = new THREE.Vector3();

  constructor(config: EnemyConfig) {
    this.config = config;
    this.hp = config.hp;
    this.score = config.score;
    this.fireTimer = config.attack.cooldown * (0.5 + Math.random() * 0.5);

    // Create visual mesh — textured plane from PNG
    // Size multiplier for better visibility
    const sizeMultiplier = 1.5;
    const tm = TextureManager.getInstance();
    const geom = new THREE.PlaneGeometry(config.size * 1.6 * sizeMultiplier, config.size * 1.6 * sizeMultiplier);
    const mat = new THREE.MeshBasicMaterial({
      map: tm.getEnemy(config.id),
      color: new THREE.Color(1.8, 1.8, 1.8), // Boost base texture brightness (matches reset/flash-restore)
      transparent: true,
      alphaTest: 0.1,
      side: THREE.DoubleSide,
      opacity: 1.0,
    });
    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = 0.1;
    this.position = this.mesh.position;
    // Create dedicated glow silhouette on Layer 1
    const glowScale = 1.08;
    const glowGeom = new THREE.PlaneGeometry(
      config.size * 1.6 * sizeMultiplier * glowScale,
      config.size * 1.6 * sizeMultiplier * glowScale
    );
    const color = parseInt(config.color.replace('0x', ''), 16);
    const hdrColor = new THREE.Color(color).multiplyScalar(1.5); // Matches reset()
    const glowMat = new THREE.MeshBasicMaterial({
      map: tm.getEnemy(config.id),
      color: hdrColor,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      alphaTest: 0.05,
    });
    this.glowMesh = new THREE.Mesh(glowGeom, glowMat);
    // Position slightly lower (in local Z, which is world -Y due to parent rotation)
    this.glowMesh.position.z = -0.02;
    // Set ONLY the glow silhouette to Layer 1 for selective bloom
    this.glowMesh.layers.set(1);
    this.mesh.add(this.glowMesh);

    // Shield ring (hidden until applyShield). Child of the rotated
    // mesh, so it lies flat in the local XY plane; radius is in local
    // units and scales with the mesh in reset().
    const shieldRadius = config.size * 1.6 * sizeMultiplier * 0.72;
    const shieldGeom = new THREE.RingGeometry(shieldRadius * 0.88, shieldRadius, 40);
    const shieldMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x35d5ff).multiplyScalar(1.6),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shieldMesh = new THREE.Mesh(shieldGeom, shieldMat);
    this.shieldMesh.position.z = 0.03;
    this.shieldMesh.layers.enable(1); // bloom, like the glow silhouette
    this.shieldMesh.visible = false;
    this.mesh.add(this.shieldMesh);
  }

  /** Give this enemy an energy shield worth ~50% of its hull HP.
   *  Score is raised 50% to reward chewing through it. */
  applyShield(): void {
    this.shieldMaxHp = Math.round(this.config.hp * 0.5);
    this.shieldHp = this.shieldMaxHp;
    this.score = Math.round(this.score * 1.5);
    if (this.shieldMesh) this.shieldMesh.visible = true;
  }

  get shielded(): boolean {
    return this.shieldHp > 0;
  }

  /**
   * Check if enemy is within the visible game area and can fire.
   */
  canFire(): boolean {
    // Enemy must be in the visible area to fire. Top-entry waves use
    // z (spawn zone is above z=-10); side-entry waves are already at
    // fighting depth, so gate on |x| instead — they must not fire
    // (or be homing-locked) from off-screen.
    if (this.entryMode) {
      return Math.abs(this.position.x) < 8.5
        && this.position.z > -10 && this.position.z < 12;
    }
    return this.position.z > -10 && this.position.z < 12;
  }

  /**
   * Check if enemy is in the gameplay area (can be hit by bullets).
   * More lenient than canFire() to allow hitting enemies as they enter.
   */
  isInPlayArea(): boolean {
    // Enemies spawn at z=-15 and move down to z=15+
    // Allow hitting them from spawn until they leave the bottom.
    // Side-entry enemies spawn at |x|=10.5, hittable once near screen.
    if (this.entryMode) {
      return Math.abs(this.position.x) < 10
        && this.position.z > -18 && this.position.z < 18;
    }
    return this.position.z > -18 && this.position.z < 18;
  }

  /**
   * Try to fire at the given target position.
   */
  /**
   * @param fireRateMult Difficulty fire-rate multiplier (cooldowns
   *   are divided by it).
   * @param bulletSpeedMult Difficulty bullet/missile speed multiplier.
   */
  tryFire(targetPos: THREE.Vector3, bulletManager: BulletManager, missileManager: MissileManager, deltaTime: number, fireRateMult = 1.0, bulletSpeedMult = 1.0): void {
    if (this.config.attack.type === 'none') return;

    // Rotating attacks spin continuously at rotSpeed (deg/s), not just on
    // the frame a volley is fired.
    if (this.config.attack.type === 'rotating') {
      this.rotAngle += THREE.MathUtils.degToRad(this.config.attack.rotSpeed || 20) * deltaTime;
    }

    // Always update fire timer even if off-screen to pre-warm weapons
    this.fireTimer -= deltaTime;

    // Only fire if enemy is in visible game area
    if (!this.canFire()) return;

    if (this.fireTimer > 0) return;
    // Difficulty reduces cooldown (faster attacks)
    this.fireTimer = this.config.attack.cooldown / fireRateMult;

    const atk = this.config.attack;
    const spd = atk.speed * bulletSpeedMult;
    const dir = Enemy.TEMP_VEC_DIR.subVectors(targetPos, this.position).normalize();

    switch (atk.type) {
      case 'straight':
        for (let i = 0; i < atk.bullets; i++) {
          const spread = (i - (atk.bullets - 1) / 2) * 0.3;
          bulletManager.spawnEnemyBullet(
            this.position.x + spread, this.position.z,
            dir.x * spd, dir.z * spd
          );
        }
        break;

      case 'burst': {
        // Copy the direction now: `dir` is a shared temp vector that other
        // enemies overwrite before the delayed shots fire.
        const dirX = dir.x;
        const dirZ = dir.z;
        for (let i = 0; i < atk.bullets; i++) {
          const delay = i * 0.08;
          const bSpeed = spd * (1 - i * 0.05);
          GameTimer.getInstance().schedule(delay, () => {
            if (!this.alive) return;
            bulletManager.spawnEnemyBullet(
              this.position.x, this.position.z,
              dirX * bSpeed, dirZ * bSpeed
            );
          });
        }
        break;
      }

      case 'fan': {
        const halfAngle = THREE.MathUtils.degToRad((atk.angle || 30) / 2);
        for (let i = 0; i < atk.bullets; i++) {
          let angle: number;
          if (atk.bullets === 1) {
            angle = 0;
          } else {
            angle = -halfAngle + (halfAngle * 2 * i) / (atk.bullets - 1);
          }
          const baseAngle = Math.atan2(dir.x, dir.z);
          const finalAngle = baseAngle + angle;
          bulletManager.spawnEnemyBullet(
            this.position.x, this.position.z,
            Math.sin(finalAngle) * spd,
            Math.cos(finalAngle) * spd
          );
        }
        break;
      }

      case 'radial':
        for (let i = 0; i < atk.bullets; i++) {
          const angle = (Math.PI * 2 * i) / atk.bullets;
          bulletManager.spawnEnemyBullet(
            this.position.x, this.position.z,
            Math.sin(angle) * spd,
            Math.cos(angle) * spd
          );
        }
        break;

      case 'rotating':
        for (let i = 0; i < atk.bullets; i++) {
          const angle = this.rotAngle + (Math.PI * 2 * i) / atk.bullets;
          bulletManager.spawnEnemyBullet(
            this.position.x, this.position.z,
            Math.sin(angle) * spd,
            Math.cos(angle) * spd
          );
        }
        break;

      case 'homing': {
        // Genuinely tracking bullets now (this used to be a straight
        // spread and the `steer` config field was read by nobody):
        // each bullet bends toward the player at `steer` rad/s —
        // fast enough to pressure, slow enough to dodge by moving
        // across its path. The target is the live player position.
        const steerRate = atk.steer ?? 0.7;
        for (let i = 0; i < atk.bullets; i++) {
          const spreadAngle = (i - (atk.bullets - 1) / 2) * 0.4;
          const baseAngle = Math.atan2(dir.x, dir.z) + spreadAngle;
          bulletManager.spawnEnemyBullet(
            this.position.x, this.position.z,
            Math.sin(baseAngle) * spd,
            Math.cos(baseAngle) * spd,
            10,
            steerRate,
            targetPos
          );
        }
        break;
      }

      case 'flower': {
        // Rings staggered 0.09s apart: the old version spawned all
        // rings in one frame (16x5=80 bullets per alien_core; four
        // cores on screen dumped 320 instantly and could saturate
        // the 600-bullet enemy pool, silently eating later attacks).
        const rings = atk.rings || 5;
        for (let r = 0; r < rings; r++) {
          const offset = THREE.MathUtils.degToRad(r * 10);
          const fspd = spd * (0.8 + r * 0.1);
          const spawnRing = () => {
            if (!this.alive) return;
            for (let i = 0; i < atk.bullets; i++) {
              const angle = offset + (Math.PI * 2 * i) / atk.bullets;
              bulletManager.spawnEnemyBullet(
                this.position.x, this.position.z,
                Math.sin(angle) * fspd,
                Math.cos(angle) * fspd
              );
            }
          };
          if (r === 0) spawnRing();
          else GameTimer.getInstance().schedule(r * 0.09, spawnRing);
        }
        break;
      }

      case 'missile':
        for (let i = 0; i < atk.bullets; i++) {
          // Wider spread for silos and cruisers
          const spreadWidth = atk.bullets > 1 ? 2.5 : 0;
          const mSpread = (i - (atk.bullets - 1) / 2) * (spreadWidth / Math.max(1, atk.bullets - 1));
          
          const spawnPos = Enemy.TEMP_VEC_POS.copy(this.position);
          spawnPos.x += mSpread;
          
          missileManager.spawnMissile(
            spawnPos,
            dir, // Pass directly (normalized direction)
            (atk.speed || 5) * bulletSpeedMult,
            20 // Missile HP
          );
        }
        break;
    }
  }

  /**
   * Take damage, returns true if killed.
   */
  takeDamage(amount: number): boolean {
    if (!this.alive) return false;

    // Shield absorbs first; only overflow past a breaking shield
    // reaches the hull.
    if (this.shieldHp > 0) {
      this.shieldHp -= amount;
      this.shieldFlashTimer = 0.12;
      if (this.shieldHp > 0) return false;
      amount = -this.shieldHp;
      this.shieldHp = 0;
      this.shieldBrokePending = true;
      if (this.shieldMesh) this.shieldMesh.visible = false;
      if (amount <= 0) return false;
    }

    this.hp -= amount;
    // Trigger hit flash — set timer and turn mesh white
    this.hitFlashTimer = 0.12;
    const mat = this.mesh.material as THREE.MeshBasicMaterial;
    mat.color.set(0xffffff);

    if (this.hp <= 0) {
      this.alive = false;
      this.mesh.visible = false;
      return true;
    }
    return false;
  }

  /**
   * Update visual effects (call every frame from EnemyAI or Level).
   */
  updateVisuals(deltaTime: number): void {
    // Hit flash decay
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= deltaTime;
      if (this.hitFlashTimer <= 0) {
        // Reset color to boosted texture brightness
        (this.mesh.material as THREE.MeshBasicMaterial).color.setRGB(1.8, 1.8, 1.8);
      }
    }

    // Hover bob — subtle Y oscillation
    this.bobPhase += deltaTime * 3;
    this.mesh.position.y = 0.1 + Math.sin(this.bobPhase) * 0.05;

    // Shield ring pulse / spin / hit flash
    if (this.shieldMesh?.visible) {
      const mat = this.shieldMesh.material as THREE.MeshBasicMaterial;
      if (this.shieldFlashTimer > 0) this.shieldFlashTimer -= deltaTime;
      const frac = this.shieldMaxHp > 0 ? this.shieldHp / this.shieldMaxHp : 0;
      mat.opacity = this.shieldFlashTimer > 0
        ? 1
        : 0.45 + frac * 0.35 + Math.sin(this.bobPhase * 2.2) * 0.12;
      this.shieldMesh.rotation.z += deltaTime * 1.6;
      const s = 1 + Math.sin(this.bobPhase * 2.2) * 0.04;
      this.shieldMesh.scale.set(s, s, 1);
    }

    // Side-entry bank: tilt the sprite into its travel direction.
    this.mesh.rotation.z = this.entryMode ? -this.entryVx * 0.045 : 0;

    // Glow pulse — enhanced for better visibility
    if (this.glowMesh) {
      const glowMat = this.glowMesh.material as THREE.MeshBasicMaterial;
      // Base opacity increased, pulse range increased for more prominent glow
      glowMat.opacity = 0.35 + Math.sin(this.bobPhase * 1.5) * 0.15;
    }
  }

  /**
   * Roll for drops. Returns 'powerup' | 'bomb' | 'medal' | null.
   */
  rollDrop(): 'powerup' | 'bomb' | 'medal' | 'oneup' | null {
    // Independent rolls, medal first: config values are then (close to)
    // real probabilities, and medal=1.0 (UFO) really always drops a medal.
    // The old cumulative roll made later entries rarer than configured
    // whenever the three values summed past 1.
    const { powerup, bomb, medal } = this.config.drop;
    if (Math.random() < medal) return 'medal';
    if (Math.random() < powerup) return 'powerup';
    if (Math.random() < bomb) return 'bomb';
    // Rare 1UP (help screen promises it); ~1.5% of kills that dropped
    // nothing else.
    if (Math.random() < 0.015) return 'oneup';
    return null;
  }

  reset(config: EnemyConfig): void {
    this.config = config;
    this.hp = config.hp;
    this.score = config.score;
    this.alive = true;
    this.mesh.visible = true;
    this.fireTimer = config.attack.cooldown * (0.05 + Math.random() * 0.1); // Reduced initial delay
    this.aiTimer = 0;
    this.aiPhase = 0;
    this.spawnTimer = 2.0; // first drone launch shortly after entry
    this.sineOffset = Math.random() * Math.PI * 2;
    this.rotAngle = 0;
    // Pool reuse must not inherit gimmick state from the last life.
    this.entryMode = null;
    this.entryVx = 0;
    this.entryVz = 0;
    this.summoned = false;
    this.shieldHp = 0;
    this.shieldMaxHp = 0;
    this.shieldBrokePending = false;
    this.shieldFlashTimer = 0;
    if (this.shieldMesh) this.shieldMesh.visible = false;
    this.mesh.rotation.z = 0;

    // Update texture to match new enemy type
    const tm = TextureManager.getInstance();
    const mat = this.mesh.material as THREE.MeshBasicMaterial;
    mat.map = tm.getEnemy(config.id);
    mat.needsUpdate = true;
    mat.color.setRGB(1.8, 1.8, 1.8); // Maintain boosted brightness for recycled enemies

    // Update glow texture and color
    if (this.glowMesh) {
      const glowMat = this.glowMesh.material as THREE.MeshBasicMaterial;
      glowMat.map = tm.getEnemy(config.id);
      const c = parseInt(config.color.replace('0x', ''), 16);
      glowMat.color.set(c).multiplyScalar(1.5); // Reduced bloom intensity
      glowMat.needsUpdate = true;
    }

    // Scale mesh to enemy size
    const baseSize = 0.4 * 1.6; // default config.size * 1.6
    const scale = (config.size * 1.6) / baseSize;
    this.mesh.scale.set(scale, scale, scale);
  }

  dispose(): void {
    // Traverse so the glow child mesh is disposed too.
    this.mesh.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (child.material instanceof THREE.Material) child.material.dispose();
      }
    });
  }
}
