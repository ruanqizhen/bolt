import * as THREE from 'three';
import { BulletPatterns } from './BulletPatterns';
import { BulletManager } from './Bullet';
import { ParticleSystem } from '../systems/Particles';
import { GameScene } from '../core/Scene';
import { GameTimer } from '../systems/GameTimer';

/**
 * BossPhase — A single phase of a boss fight.
 */
export interface BossPhase {
  /** HP threshold to enter this phase (percentage 0-1, e.g., 0.5 = 50%) */
  hpThreshold: number;
  /** Called each frame while this phase is active */
  update: (boss: Boss, playerPos: THREE.Vector3, dt: number) => void;
  /** Called once when entering this phase */
  onEnter?: (boss: Boss) => void;
}

/**
 * Boss — Base class for multi-phase boss fights.
 */
export class Boss {
  public mesh: THREE.Group;
  public position: THREE.Vector3;
  public maxHp: number;
  public hp: number;
  public alive = true;
  public active = false; // Set to true after entry animation
  public score: number;
  /** Display name for the HUD boss bar (set by subclasses). */
  public displayName = 'Boss';
  /** Collision radius matching the visual width (set by subclasses). */
  public hitboxRadius = 2.5;
  /** Accumulated game time (seconds); use instead of performance.now(). */
  public elapsed = 0;

  protected patterns: BulletPatterns;
  protected particles: ParticleSystem;
  protected gameScene: GameScene;

  protected phases: BossPhase[] = [];
  protected currentPhaseIndex = 0;

  // Entry animation
  private entering = true;
  private entryTargetZ: number;

  // Attack timers
  public timers: Map<string, number> = new Map();

  // Hit-flash state (MeshBasicMaterial has no emissive, flash via color)
  private flashTimer = 0;
  private flashMats: { mat: THREE.MeshBasicMaterial; color: THREE.Color }[] | null = null;

  /** Difficulty-driven interval multiplier (lower = faster attacks).
   *  Effective value = base (from Level) x enrage factor. */
  public difficultyIntervalMult = 1.0;
  private baseIntervalMult = 1.0;
  private baseSpeedMult = 1.0;

  /** Enrage: below 30% HP the boss attacks ~30% faster with slightly
   *  faster bullets, gains a periodic radial burst, and tints red.
   *  Triggers exactly once; Level announces it (sfx + HUD). */
  public enraged = false;
  static readonly ENRAGE_HP = 0.3;

  /** Minion summoning: subclasses set summonInterval (0 = never);
   *  Level provides onSummon and enforces the on-screen cap. */
  public summonInterval = 0;
  public onSummon: (() => void) | null = null;

  /** Apply difficulty multipliers: attack interval for timers and
   *  bullet speed for every pattern this boss fires. Called by Level
   *  on spawn and whenever difficulty is recomputed. */
  setDifficulty(intervalMult: number, bulletSpeedMult: number): void {
    this.baseIntervalMult = intervalMult;
    this.baseSpeedMult = bulletSpeedMult;
    this.applyDifficulty();
  }

  private applyDifficulty(): void {
    this.difficultyIntervalMult = this.baseIntervalMult * (this.enraged ? 0.7 : 1);
    this.patterns.speedMult = this.baseSpeedMult * (this.enraged ? 1.15 : 1);
  }

  private enterEnrage(): void {
    this.enraged = true;
    this.applyDifficulty();
    // Red tint: rewrite the flash-restore colours so hit flashes
    // return to the enraged tint, not the calm colours.
    this.ensureFlashMats();
    for (const entry of this.flashMats!) {
      entry.color.multiply(new THREE.Color(1.7, 0.5, 0.5));
      entry.mat.color.copy(entry.color);
    }
    this.particles.emitExplosion('large', this.position.x, 0.5, this.position.z);
    this.gameScene.spawnExplosionLight(this.position.clone(), 0xff2200, 6);
  }

  constructor(
    hp: number,
    score: number,
    entryTargetZ: number,
    bulletManager: BulletManager,
    particles: ParticleSystem,
    gameScene: GameScene
  ) {
    this.maxHp = hp;
    this.hp = hp;
    this.score = score;
    this.entryTargetZ = entryTargetZ;
    this.patterns = new BulletPatterns(bulletManager);
    this.particles = particles;
    this.gameScene = gameScene;

    this.mesh = new THREE.Group();
    this.position = this.mesh.position;
    // Start off-screen
    this.position.set(0, 0, -20);
  }

  /**
   * Set a named timer. Returns true when the timer reaches 0.
   * Cooldown is automatically scaled by difficultyIntervalMult.
   */
  timer(name: string, cooldown: number, dt: number): boolean {
    const current = this.timers.get(name);
    if (current === undefined) {
      // First use (fight start or a new phase's attack): wait half a
      // cooldown instead of every attack firing on the first frame.
      this.timers.set(name, cooldown * 0.5 * this.difficultyIntervalMult);
      return false;
    }
    const next = current - dt;
    if (next <= 0) {
      this.timers.set(name, cooldown * this.difficultyIntervalMult);
      return true;
    }
    this.timers.set(name, next);
    return false;
  }

  update(playerPos: THREE.Vector3, deltaTime: number): void {
    if (!this.alive) return;
    this.elapsed += deltaTime;

    // Hit-flash decay (also runs during entry, when the boss can be shot)
    if (this.flashTimer > 0) {
      this.flashTimer -= deltaTime;
      if (this.flashTimer <= 0) this.restoreFlash();
    }

    // Entry animation (fast enough not to be a long invulnerable wait;
    // the boss is damageable while entering, it just doesn't attack yet)
    if (this.entering) {
      this.position.z += 6 * deltaTime;
      if (this.position.z >= this.entryTargetZ) {
        this.position.z = this.entryTargetZ;
        this.entering = false;
        this.active = true;
        // Trigger phase 0 onEnter
        if (this.phases[0]?.onEnter) {
          this.phases[0].onEnter(this);
        }
      }
      return;
    }

    // Check for phase transitions
    const hpPercent = this.hp / this.maxHp;
    for (let i = this.phases.length - 1; i >= 0; i--) {
      if (hpPercent <= this.phases[i].hpThreshold && i > this.currentPhaseIndex) {
        this.currentPhaseIndex = i;
        if (this.phases[i].onEnter) {
          this.phases[i].onEnter!(this);
        }
        // Visual feedback on phase change
        this.particles.emit('explosion', this.position.x, 0.5, this.position.z);
        this.gameScene.spawnExplosionLight(this.position.clone(), 0xff0000, 5);
        break;
      }
    }

    // Enrage check (once, below 30% HP)
    if (!this.enraged && hpPercent <= Boss.ENRAGE_HP) {
      this.enterEnrage();
    }

    // Run current phase
    if (this.phases[this.currentPhaseIndex]) {
      this.phases[this.currentPhaseIndex].update(this, playerPos, deltaTime);
    }

    // Enrage extra: periodic radial burst on top of the phase kit.
    if (this.enraged && this.timer('enrage_ring', 2.4, deltaTime)) {
      this.patterns.spawnRadialBurst(this.position, 14, 4.5, this.elapsed * 0.7);
    }

    // Minion summoning (carrier launches interceptors, bomber drops
    // egg-sacs that hatch as scouts — Level spawns and caps them).
    if (this.summonInterval > 0 && this.onSummon
        && this.timer('summon', this.summonInterval, deltaTime)) {
      this.onSummon();
    }
  }

  takeDamage(amount: number): boolean {
    if (!this.alive) return false;
    this.hp -= amount;

    // Flash white via material color (bosses use MeshBasicMaterial,
    // which has no emissive — the old emissive flash never showed).
    this.ensureFlashMats();
    for (const { mat } of this.flashMats!) mat.color.setRGB(4, 4, 4);
    this.flashTimer = 0.08;

    if (this.hp <= 0) {
      this.die();
      return true;
    }
    return false;
  }

  private ensureFlashMats(): void {
    if (this.flashMats) return;
    this.flashMats = [];
    this.mesh.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshBasicMaterial) {
        this.flashMats!.push({ mat: child.material, color: child.material.color.clone() });
      }
    });
  }

  private restoreFlash(): void {
    if (!this.flashMats) return;
    for (const { mat, color } of this.flashMats) mat.color.copy(color);
  }

  private die(): void {
    this.alive = false;
    this.active = false;
    this.flashTimer = 0;
    this.restoreFlash();

    // Massive explosion sequence (game-loop driven)
    const timer = GameTimer.getInstance();
    timer.scheduleSequence(10, 0.15, () => {
      const ox = (Math.random() - 0.5) * 4;
      const oz = (Math.random() - 0.5) * 4;
      this.particles.emit('explosion', this.position.x + ox, 0.5, this.position.z + oz);
      this.particles.emit('smoke', this.position.x + ox, 0.3, this.position.z + oz);
      this.gameScene.spawnExplosionLight(
        new THREE.Vector3(this.position.x + ox, 0.5, this.position.z + oz),
        0xff6600, 4
      );
    });

    timer.schedule(1.5, () => {
      this.mesh.visible = false;
    });
  }

  /** Get HP as percentage (0-1) */
  getHpPercent(): number {
    return Math.max(0, this.hp / this.maxHp);
  }

  dispose(): void {
    this.mesh.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (child.material instanceof THREE.Material) child.material.dispose();
      }
    });
  }
}
