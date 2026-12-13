import * as THREE from 'three';
import { Enemy, EnemyConfig } from './Enemy';
import { EnemyAI } from './EnemyAI';
import { BulletManager } from './Bullet';
import { DropManager } from './Drops';
import { Boss } from './Boss';
import { MissileManager } from './MissileManager';
import { TankBoss } from './bosses/TankBoss';
import { BomberBoss } from './bosses/BomberBoss';
import { CarrierBoss } from './bosses/CarrierBoss';
import { ParticleSystem } from '../systems/Particles';
import { GameScene } from '../core/Scene';
import { Player } from './Player';
import { MedalSystem } from './MedalSystem';
import { ScorePopups } from './ScorePopups';
import { DifficultyManager } from './DifficultyManager';
import { WeaponFactory } from './weapons/WeaponFactory';
import { CollisionSystem, EnemyHitbox } from '../systems/Collision';
import { BombSystem } from './weapons/BombSystem';
import { AudioManager, SfxType } from '../systems/Audio';
import { GameTimer } from '../systems/GameTimer';

import enemyConfigs from '../assets/configs/enemies.json';

/** Level event entry from JSON */
interface LevelEvent {
  time: number;
  spawn?: string;
  count?: number;
  pattern?: string;
  x?: number;
  spacing?: number;
  event?: string;
  duration?: number;
  boss?: string;
  aggressive?: boolean;
}

/**
 * Level — Timeline-driven level script parser and manager.
 * Reads events from JSON, spawns enemies, manages boss fights, handles drops.
 */
export class Level {
  private events: LevelEvent[];
  private eventIndex = 0;
  /** Enemy types authored into the current stage. The same-tier
   *  variety swap only picks from this roster, so stage 1's elite
   *  can't randomly become an alien_core in the tutorial. */
  private stageRoster = new Set<string>();
  private elapsed = 0;
  private configMap: Map<string, EnemyConfig> = new Map();

  // Enemy management
  private enemies: Enemy[] = [];
  private enemyAI: EnemyAI;
  private static readonly ENEMY_POOL_SIZE = 50;

  // Boss
  public currentBoss: Boss | null = null;
  private bossWarningActive = false;
  private bossWarningTimer = 0;

  // Drops
  public dropManager: DropManager;
  public medalSystem: MedalSystem;
  private missileManager: MissileManager;

  // Pre-allocated hitboxes to avoid per-frame allocations
  private hitboxPool: EnemyHitbox[] = [];

  // Difficulty (recomputed twice a second in update(), then handed
  // to enemy AI, enemy fire, and the boss — see DifficultyManager)
  public difficultyManager: DifficultyManager;
  private levelNumber = 1;
  private difficultyTimer = 0;
  private enemySpeedMult = 1;
  private fireRateMult = 1;
  private bulletSpeedMult = 1;
  private bossIntervalMult = 1;

  // State
  public isComplete = false;
  public bossDefeated = false;
  private bossDefeatTimer = 0;

  private scorePopups: ScorePopups;
  /** Scratch position for playSfx (read synchronously, never retained). */
  private sfxPos = { x: 0, z: 0 };
  private alivePositions: THREE.Vector3[] = [];
  private static readonly WEAPON_MAP: Record<string, 'vulcan' | 'laser' | 'homing'> = {
    red: 'vulcan', blue: 'laser', purple: 'homing'
  };
  private trailTimer = 0;
  private powerupRainTimer = 0;
  private powerupRainDuration = 0;

  // Random ambush state
  private ambientTimer = 10; // Initial delay
  private static readonly AMBUSH_MIN_DELAY = 12;
  private static readonly AMBUSH_MAX_DELAY = 18;

  constructor(
    private scene: THREE.Scene,
    private bulletManager: BulletManager,
    private particles: ParticleSystem,
    private gameScene: GameScene,
    private audio?: AudioManager,
  ) {
    this.events = [];
    this.enemyAI = new EnemyAI();
    this.dropManager = new DropManager(scene);
    this.medalSystem = new MedalSystem();
    this.difficultyManager = new DifficultyManager();
    this.missileManager = new MissileManager(scene, particles);
    this.scorePopups = new ScorePopups(scene);

    // Pre-allocate hitboxes (enemies + 1 for boss)
    for (let i = 0; i < Level.ENEMY_POOL_SIZE + 1; i++) {
      this.hitboxPool.push({
        position: new THREE.Vector3(),
        radius: 0,
        alive: false,
        inView: false
      });
    }

    // Build config lookup
    for (const cfg of enemyConfigs as EnemyConfig[]) {
      this.configMap.set(cfg.id, cfg);
    }

    // Pre-allocate enemy pool
    const defaultConfig = this.configMap.get('scout_drone')!;
    for (let i = 0; i < Level.ENEMY_POOL_SIZE; i++) {
      const enemy = new Enemy(defaultConfig);
      enemy.alive = false;
      enemy.mesh.visible = false;
      scene.add(enemy.mesh);
      this.enemies.push(enemy);
    }
  }

  /**
   * Load level data and reset state for a new level.
   */
  loadLevel(levelData: LevelEvent[], levelNumber = 1): void {
    this.levelNumber = levelNumber;
    // Timeline compression: authored stages run 240-270s with the
    // back half an aggressive replay of the front; scaling every
    // event time by 0.85 brings them to ~204-230s without touching
    // wave composition or boss sequencing (warning/boss/clear scale
    // together, and the warning alignment below still applies).
    const TIME_SCALE = 0.85;
    // Clone and Jitter event times for variety (±1s)
    this.events = levelData.map(ev => {
      const isBossSeq = ev.event === 'boss_warning' || ev.boss || ev.event === 'clear';
      const t = ev.time * TIME_SCALE;
      return {
        ...ev,
        time: isBossSeq ? t : Math.max(0.1, t + (Math.random() - 0.5) * 2.0)
      };
    });
    // Resort by new times to keep the while loop working
    this.events.sort((a, b) => a.time - b.time);

    // Align boss spawn with the warning: configs put the boss 8s after the
    // warning, which is a long empty wait. Spawn 3s after the warning.
    const warning = this.events.find((ev) => ev.event === 'boss_warning');
    const bossEv = this.events.find((ev) => ev.boss);
    if (warning && bossEv && bossEv.time - warning.time > 3) {
      bossEv.time = warning.time + 3;
      this.events.sort((a, b) => a.time - b.time);
    }

    this.stageRoster = new Set(
      levelData.filter(ev => ev.spawn).map(ev => ev.spawn as string)
    );
    this.eventIndex = 0;
    this.elapsed = 0;
    this.isComplete = false;
    this.bossDefeated = false;
    this.bossDefeatTimer = 0;
    this.bossWarningActive = false;
    this.powerupRainDuration = 0;
    this.ambientTimer = 10;
    this.difficultyTimer = 0;
    this.updateDifficulty(0);

    // Clear enemies
    for (const enemy of this.enemies) {
      enemy.alive = false;
      enemy.mesh.visible = false;
    }

    // Clear boss
    if (this.currentBoss) {
      this.currentBoss.dispose();
      this.scene.remove(this.currentBoss.mesh);
      this.currentBoss = null;
    }

    // Clear bullets
    this.bulletManager.clearAll();
    this.missileManager.clearAll();
    this.particles.clear();

    // Clear drops and medal chain so they don't carry into the next
    // level / new game.
    this.dropManager.clear();
    this.medalSystem.breakChain();

    // Clear all pending game-loop timers from previous level
    GameTimer.getInstance().clear();
  }

  update(
    deltaTime: number,
    player: Player,
    weaponFactory: WeaponFactory,
    collision: CollisionSystem,
    bombSystem: BombSystem
  ): void {
    this.elapsed += deltaTime;

    // Difficulty: recompute twice a second (not per enemy per frame)
    // and push to the boss immediately when it changes.
    this.difficultyTimer -= deltaTime;
    if (this.difficultyTimer <= 0) {
      this.difficultyTimer = 0.5;
      this.updateDifficulty(player.score);
    }

    // --- Process timeline events ---
    while (this.eventIndex < this.events.length && this.events[this.eventIndex].time <= this.elapsed) {
      this.processEvent(this.events[this.eventIndex]);
      this.eventIndex++;
    }

    // --- Power-up rain ---
    if (this.powerupRainDuration > 0) {
      this.powerupRainTimer -= deltaTime;
      this.powerupRainDuration -= deltaTime;
      if (this.powerupRainTimer <= 0) {
        this.dropManager.spawnPowerUpRain();
        this.powerupRainTimer = 2; // Every 2 seconds
      }
    }

    // --- Boss warning ---
    if (this.bossWarningActive) {
      this.bossWarningTimer -= deltaTime;
      if (this.bossWarningTimer <= 0) {
        this.bossWarningActive = false;
      }
    }

    // --- Ambient random ambushes ---
    if (!this.bossWarningActive && !this.isBossActive() && !this.isComplete) {
      this.ambientTimer -= deltaTime;
      if (this.ambientTimer <= 0) {
        this.triggerRandomAmbush();
        // Ambushes are part of the stage difficulty curve: rare in
        // the tutorial, frequent in stage 3.
        const ambushScale = [1.7, 1.0, 0.65][Math.min(this.levelNumber, 3) - 1];
        this.ambientTimer = (Level.AMBUSH_MIN_DELAY
          + Math.random() * (Level.AMBUSH_MAX_DELAY - Level.AMBUSH_MIN_DELAY)) * ambushScale;
      }
    }

    // --- Update enemy AI ---
    // EnemyAI already skips dead enemies; no per-frame filter array.
    this.enemyAI.update(this.enemies, player.position, deltaTime, this.enemySpeedMult);

    // --- Update enemies ---
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;

      enemy.mesh.position.copy(enemy.position);
      enemy.tryFire(player.position, this.bulletManager, this.missileManager, deltaTime, this.fireRateMult, this.bulletSpeedMult);
      // Drone carriers launch scout drones on a timer.
      if (enemy.config.ai === 'spawn_units' && enemy.canFire()) {
        enemy.spawnTimer -= deltaTime;
        if (enemy.spawnTimer <= 0) {
          enemy.spawnTimer = 3.5;
          this.launchCarrierDrones(enemy);
        }
      }
      enemy.updateVisuals(deltaTime);

      // Off-screen cleanup
      if (enemy.position.z > 20 || enemy.position.z < -25) {
        enemy.alive = false;
        enemy.mesh.visible = false;
      }
    }

    // --- Engine trails (player + a few enemies) and score popups ---
    this.trailTimer -= deltaTime;
    if (this.trailTimer <= 0) {
      this.trailTimer = 0.045;
      if (player.isAlive) {
        this.particles.emit('thruster', player.position.x, 0.25, player.position.z + 0.95);
      }
      let trailed = 0;
      for (const enemy of this.enemies) {
        if (!enemy.alive || trailed >= 6) continue;
        if (Math.random() < 0.4) {
          this.particles.emit('thruster', enemy.position.x, 0.25, enemy.position.z - 0.7);
          trailed++;
        }
      }
    }
    this.scorePopups.update(deltaTime);

    // --- Update boss ---
    if (this.currentBoss) {
      this.currentBoss.update(player.position, deltaTime);
    }

    // --- Update missiles ---
    this.missileManager.update(player.position, deltaTime);

    // --- Bomb damage ---
    const bombDamage = bombSystem.update(deltaTime);
    if (bombDamage > 0) {
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        if (enemy.takeDamage(bombDamage)) {
          this.onEnemyKilled(enemy, player, weaponFactory.currentType);
        }
      }
      if (this.currentBoss?.alive) {
        if (this.currentBoss.takeDamage(bombDamage)) {
          this.onBossKilled(player);
        }
      }
    }

    // --- Collision detection (using pre-allocated hitboxes) ---
    let hIdx = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const h = this.hitboxPool[hIdx++];
      h.position.copy(e.position);
      h.radius = e.config.size * 0.6;
      h.alive = e.alive;
      h.inView = e.alive ? e.isInPlayArea() : false;
    }

    // Add boss hitbox at the end of the pool (damageable during entry too)
    if (this.currentBoss?.alive) {
      const h = this.hitboxPool[hIdx++];
      h.position.copy(this.currentBoss.position);
      h.radius = this.currentBoss.hitboxRadius;
      h.alive = true;
      h.inView = true;
    }

    // Temporary view of the active hitboxes
    const activeHitboxes = this.hitboxPool;
    const activeHitboxCount = hIdx;

    // Mark remaining pool items as inactive to be safe
    for (let i = activeHitboxCount; i < this.hitboxPool.length; i++) {
      this.hitboxPool[i].alive = false;
    }

    const result = collision.check(
      player,
      this.bulletManager.getActivePlayerBullets(),
      this.bulletManager.getActiveEnemyBullets(),
      activeHitboxes,
      this.missileManager.getActiveMissiles()
    );

    // Settle the player's bullet hits first, then the player's own
    // damage — neither suppresses the other.
    // Bullet hits on enemies
    for (const hit of result.bulletHits) {
      const enemyIdx = hit.enemyIndex;

      // Boss hit
      if (this.currentBoss?.alive && enemyIdx === this.enemies.length) {
        this.currentBoss.takeDamage(hit.bullet.damage);
        this.particles.emit('spark', hit.bullet.position.x, 0.3, hit.bullet.position.z);
        if (this.audio) {
          this.playSfxAt('hit', hit.bullet.position.x, hit.bullet.position.z);
        }
        // Piercing laser projectiles fly on through the target.
        if (!hit.bullet.pierce) this.bulletManager.releaseBullet(hit.bullet);
        if (!this.currentBoss.alive && !this.bossDefeated) {
          this.onBossKilled(player);
        }
        continue;
      }

      // Enemy hit
      const enemy = this.enemies[enemyIdx];
      if (!enemy || !enemy.alive) continue;

      this.particles.emit('spark', hit.bullet.position.x, 0.3, hit.bullet.position.z);
      if (this.audio) {
        this.playSfxAt('hit', hit.bullet.position.x, hit.bullet.position.z);
      }
      if (!hit.bullet.pierce) this.bulletManager.releaseBullet(hit.bullet);

      if (enemy.takeDamage(hit.bullet.damage)) {
        this.onEnemyKilled(enemy, player, weaponFactory.currentType);
      }
    }

    // Bullet hits on missiles
    for (const hit of result.missileHits) {
      this.particles.emit('spark', hit.bullet.position.x, 0.3, hit.bullet.position.z);
      if (this.audio) {
        this.playSfxAt('hit', hit.bullet.position.x, hit.bullet.position.z);
      }
      if (!hit.bullet.pierce) this.bulletManager.releaseBullet(hit.bullet);

      if (hit.missile.takeDamage(hit.bullet.damage)) {
        // Missile destroyed!
        this.particles.emitExplosion('tiny', hit.missile.position.x, 0.5, hit.missile.position.z);
        if (this.audio) {
          this.playSfxAt('explosion_small', hit.missile.position.x, hit.missile.position.z);
        }
        this.missileManager.releaseMissile(hit.missile);
      }
    }

    // Player hit — side effects only when the hit actually lands (not
    // while invincible, where this used to re-trigger every frame).
    if (result.playerHit || result.playerEnemyCollision !== null) {
      if (player.hit()) {
        this.particles.emit('explosion', player.position.x, 0.5, player.position.z);
        this.gameScene.spawnExplosionLight(player.position, 0xff4400, 4);
        weaponFactory.resetLevel();
        this.medalSystem.breakChain();
        if (this.audio) {
          this.playSfxAt('hit', player.position.x, player.position.z);
        }

        // Remove the exact bullet/missile that hit, so it can't hit
        // again. (With swept collision it may already be past the
        // player, so searching by proximity would miss it.)
        if (result.playerHitBullet) {
          this.bulletManager.releaseBullet(result.playerHitBullet);
        }
        if (result.playerHitMissile) {
          this.particles.emitExplosion('tiny', result.playerHitMissile.position.x, 0.5, result.playerHitMissile.position.z);
          this.missileManager.releaseMissile(result.playerHitMissile);
        }
        // Ramming destroys the enemy too (no score/drop for a ram);
        // ramming the boss damages it.
        if (result.playerEnemyCollision !== null) {
          const idx = result.playerEnemyCollision;
          if (idx === this.enemies.length && this.currentBoss?.alive) {
            if (this.currentBoss.takeDamage(100)) this.onBossKilled(player);
          } else {
            const enemy = this.enemies[idx];
            if (enemy?.alive) {
              enemy.alive = false;
              enemy.mesh.visible = false;
              this.particles.emitExplosion('small', enemy.position.x, 0.5, enemy.position.z);
            }
          }
        }
      }
    }

    // --- Update drops ---
    this.dropManager.update(deltaTime);

    // --- Collect drops ---
    const collected = this.dropManager.collect(player.position);
    for (const dropType of collected) {
      if (dropType === 'medal') {
        const medalScore = this.medalSystem.collect(true);
        player.score += medalScore;
        this.scorePopups.spawn(medalScore, player.position.x, player.position.z, '#a8f2ff');
        // Play medal sound
        if (this.audio) {
          this.playSfxAt('medal', player.position.x, player.position.z);
        }
      } else if (dropType === 'bomb') {
        player.bombs = Math.min(player.bombs + 1, 9);
        if (this.audio) {
          this.playSfxAt('powerup', player.position.x, player.position.z);
        }
      } else if (dropType === 'oneup') {
        player.lives = Math.min(player.lives + 1, 9);
        if (this.audio) {
          this.playSfxAt('powerup', player.position.x, player.position.z);
        }
      } else if (dropType.startsWith('powerup_')) {
        const color = dropType.replace('powerup_', '');
        weaponFactory.pickup(Level.WEAPON_MAP[color] || 'vulcan');
        // Play powerup sound
        if (this.audio) {
          this.playSfxAt('powerup', player.position.x, player.position.z);
        }
      }
      this.particles.emit('spark', player.position.x, 0.5, player.position.z);
    }

    // --- Level complete (with delay for explosion animation) ---
    if (this.bossDefeated && !this.isComplete) {
      this.bossDefeatTimer += deltaTime;
      if (this.bossDefeatTimer >= 2.0) {
        this.isComplete = true;
      }
    }
  }

  private playSfxAt(type: SfxType, x: number, z: number): void {
    if (!this.audio) return;
    this.sfxPos.x = x;
    this.sfxPos.z = z;
    this.audio.playSfx(type, this.sfxPos);
  }

  private processEvent(event: LevelEvent): void {
    if (event.spawn) {
      this.spawnEnemyWave(event);
    } else if (event.event === 'powerup_rain') {
      this.powerupRainDuration = event.duration || 5;
      this.powerupRainTimer = 0;
    } else if (event.event === 'clear') {
      // Clear remaining enemies
      for (const enemy of this.enemies) {
        if (enemy.alive) {
          enemy.alive = false;
          enemy.mesh.visible = false;
        }
      }
    } else if (event.event === 'boss_warning') {
      this.bossWarningActive = true;
      this.bossWarningTimer = 3; // Boss spawns 3s after the warning
      // Show boss HP bar
      const bossHp = document.getElementById('hud-boss-hp');
      if (bossHp) bossHp.classList.remove('hidden');
      // Play boss warning sound and start boss BGM
      if (this.audio) {
        this.audio.playSfx('boss_warning');
        this.audio.startBossBGM(false); // Start boss theme (normal phase)
      }
    } else if (event.boss) {
      this.spawnBoss(event.boss);
    }
  }

  private spawnEnemyWave(event: LevelEvent): void {
    const originalType = event.spawn!;
    let enemyType = originalType;
    
    // Enemy Variety: 20% chance to swap with same tier (except for rare units)
    if (Math.random() < 0.2 && originalType !== 'fairy' && originalType !== 'ufo') {
      const config = this.configMap.get(originalType);
      if (config) {
        const othersInTier = Array.from(this.configMap.values()).filter(c =>
          c.tier === config.tier && c.id !== originalType && c.id !== 'fairy' && c.id !== 'ufo'
          && this.stageRoster.has(c.id)
        );
        if (othersInTier.length > 0) {
          enemyType = othersInTier[Math.floor(Math.random() * othersInTier.length)].id;
        }
      }
    }

    const config = this.configMap.get(enemyType);
    if (!config) return;

    const count = event.count || 1;
    const globalXOffset = (Math.random() - 0.5) * 2; // Slight group offset for unpredictability

    // Line formation: compress spacing and clamp the center so the whole
    // line fits the visible width (half-width ~7) instead of half of it
    // flying off-screen.
    let lineSpacing = event.spacing ?? 2;
    let lineCenter = (event.x ?? 0) + globalXOffset;
    if (event.pattern === 'line' && count > 1) {
      lineSpacing = Math.min(lineSpacing, 14 / (count - 1));
      const halfWidth = ((count - 1) / 2) * lineSpacing;
      lineCenter = THREE.MathUtils.clamp(lineCenter, -7 + halfWidth, 7 - halfWidth);
    }
    // Spawn depth: compress the z stagger for big waves so the tail does
    // not spawn past the z<-25 cleanup line and get deleted next frame.
    const zStagger = count > 1 ? Math.min(1.5, 9 / (count - 1)) : 0;

    for (let i = 0; i < count; i++) {
      const enemy = this.enemies.find(e => !e.alive);
      if (!enemy) break;

      enemy.reset(config);

      // Positioning
      let x: number;
      if (event.pattern === 'line') {
        x = lineCenter + (i - (count - 1) / 2) * lineSpacing;
      } else if (event.pattern === 'fixed') {
        x = (event.x ?? 0) + (Math.random() - 0.5) * 0.5;
      } else {
        x = (Math.random() - 0.5) * 12;
      }
      x = THREE.MathUtils.clamp(x, -7, 7);

      enemy.position.set(x, 0, -15 - i * zStagger);
      enemy.startX = x;
      enemy.spawnTime = this.elapsed;

      if (event.aggressive) {
        // Force fire almost immediately after entering
        enemy.fireTimer = Math.min(0.05, config.attack.cooldown * 0.05);
      }
    }
  }

  private spawnBoss(bossId: string): void {
    switch (bossId) {
      case 'tank_boss':
        this.currentBoss = new TankBoss(this.bulletManager, this.particles, this.gameScene);
        break;
      case 'bomber_boss':
        this.currentBoss = new BomberBoss(this.bulletManager, this.particles, this.gameScene);
        break;
      case 'carrier_boss':
        this.currentBoss = new CarrierBoss(this.bulletManager, this.particles, this.gameScene);
        break;
      default:
        console.warn(`[Level] Unknown boss: ${bossId}`);
        return;
    }
    this.currentBoss.setDifficulty(this.bossIntervalMult, this.bulletSpeedMult);
    this.scene.add(this.currentBoss.mesh);
  }

  /** Recompute difficulty multipliers and push them to the boss. */
  private updateDifficulty(score: number): void {
    const difficulty = this.difficultyManager.getDifficulty(
      this.levelNumber, this.elapsed, score
    );
    this.enemySpeedMult = this.difficultyManager.getEnemySpeedMult(difficulty);
    this.fireRateMult = this.difficultyManager.getFireRateMult(difficulty);
    this.bulletSpeedMult = this.difficultyManager.getBulletSpeedMult(difficulty);
    this.bossIntervalMult = this.difficultyManager.getBossIntervalMult(difficulty);
    this.currentBoss?.setDifficulty(this.bossIntervalMult, this.bulletSpeedMult);
  }

  /**
   * Drone carrier launch: two scout drones from its flanks, capped
   * so several carriers can't flood the screen (or the enemy pool).
   */
  private launchCarrierDrones(carrier: Enemy): void {
    const scoutConfig = this.configMap.get('scout_drone');
    if (!scoutConfig) return;
    let aliveTotal = 0;
    let aliveScouts = 0;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      aliveTotal++;
      if (e.config.id === 'scout_drone') aliveScouts++;
    }
    if (aliveScouts >= 12 || aliveTotal >= Level.ENEMY_POOL_SIZE - 4) return;

    for (const side of [-1.4, 1.4]) {
      const drone = this.enemies.find(e => !e.alive);
      if (!drone) return;
      drone.reset(scoutConfig);
      const x = THREE.MathUtils.clamp(carrier.position.x + side, -7, 7);
      drone.position.set(x, 0, carrier.position.z + 0.8);
      drone.startX = x;
      drone.spawnTime = this.elapsed;
    }
  }

  /** Trigger a sudden ambush of 1-3 scouts or 1 fighter */
  private triggerRandomAmbush(): void {
    const tiers = this.levelNumber >= 3
      ? ['scout', 'scout', 'fighter', 'fighter']
      : ['scout', 'scout', 'scout', 'fighter'];
    const chosenTier = tiers[Math.floor(Math.random() * tiers.length)];
    const options = Array.from(this.configMap.values()).filter(c => c.tier === chosenTier);
    if (options.length === 0) return;
    
    const config = options[Math.floor(Math.random() * options.length)];
    const count = chosenTier === 'scout'
      ? 1 + Math.floor(Math.random() * (this.levelNumber >= 3 ? 3 : 2))
      : (this.levelNumber >= 3 && Math.random() < 0.5 ? 2 : 1);
    
    this.spawnEnemyWave({
      time: this.elapsed,
      spawn: config.id,
      count: count,
      pattern: 'random',
      aggressive: true // Ambushes are always aggressive
    });
  }

  private onBossKilled(player: Player): void {
    if (!this.currentBoss || this.bossDefeated) return;
    player.score += this.currentBoss.score;
    this.scorePopups.spawn(this.currentBoss.score, this.currentBoss.position.x, this.currentBoss.position.z, '#ffe98a');
    this.bossDefeated = true;
    if (this.audio) {
      this.playSfxAt('explosion_boss', this.currentBoss.position.x, this.currentBoss.position.z);
    }
  }

  private onEnemyKilled(enemy: Enemy, player: Player, currentWeapon?: string): void {
    player.score += enemy.score;
    this.scorePopups.spawn(enemy.score, enemy.position.x, enemy.position.z);
    
    // Determine explosion tier based on enemy size
    const size = enemy.config.size;
    let explosionTier: 'tiny' | 'small' | 'medium' | 'large' | 'massive';
    let lightIntensity: number;
    let lightColor: number;
    
    if (size < 0.3) {
      explosionTier = 'tiny';
      lightIntensity = 2;
      lightColor = 0xffaa00;
    } else if (size < 0.5) {
      explosionTier = 'small';
      lightIntensity = 3;
      lightColor = 0xff6600;
    } else if (size < 0.8) {
      explosionTier = 'medium';
      lightIntensity = 4;
      lightColor = 0xff4400;
    } else if (size < 1.1) {
      explosionTier = 'large';
      lightIntensity = 5;
      lightColor = 0xff2200;
    } else {
      explosionTier = 'massive';
      lightIntensity = 7;
      lightColor = 0xff0000;
    }
    
    // Create scaled explosion effects
    this.particles.emitExplosion(explosionTier, enemy.position.x, 0.5, enemy.position.z);
    this.gameScene.spawnExplosionLight(enemy.position, lightColor, lightIntensity);

    // Play explosion sound based on enemy tier
    if (this.audio) {
      const tier = enemy.config.tier;
      let sfx: any = 'explosion_medium'; // Default fallback
      
      switch (tier) {
        case 'scout':
        case 'hidden':
          sfx = 'explosion_small';
          break;
        case 'fighter':
        case 'heavy':
          sfx = 'explosion_medium';
          break;
        case 'turret':
        case 'elite':
          sfx = 'explosion_large';
          break;
      }
      
      this.playSfxAt(sfx, enemy.position.x, enemy.position.z);
    }

    // Roll for drops
    const dropResult = enemy.rollDrop();
    if (dropResult) {
      this.dropManager.spawn(
        enemy.position.x,
        enemy.position.z,
        dropResult,
        currentWeapon,
        this.medalSystem.getState()
      );
    }
  }

  /**
   * Get enemies for weapon targeting (homing laser).
   */
  getAliveEnemyPositions(): THREE.Vector3[] {
    // Reused across calls (caller re-reads it every frame).
    const positions = this.alivePositions;
    positions.length = 0;
    for (const enemy of this.enemies) {
      // Only enemies that have entered the visible area — locking onto
      // spawn-zone enemies wastes the volley.
      if (enemy.alive && enemy.position.z > -10 && enemy.position.z < 12) {
        positions.push(enemy.position);
      }
    }
    if (this.currentBoss?.alive && this.currentBoss.position.z > -12) {
      positions.push(this.currentBoss.position);
    }
    return positions;
  }

  getBossName(): string {
    return this.currentBoss?.displayName ?? 'Boss';
  }

  isBossWarningActive(): boolean {
    return this.bossWarningActive;
  }

  isBossActive(): boolean {
    return !!this.currentBoss?.alive;
  }

  getBossHpPercent(): number {
    return this.currentBoss?.getHpPercent() ?? 0;
  }

  getElapsed(): number {
    return this.elapsed;
  }

  dispose(): void {
    for (const enemy of this.enemies) {
      enemy.dispose();
    }
    this.currentBoss?.dispose();
    this.dropManager.dispose();
    this.missileManager.dispose();
  }
}
