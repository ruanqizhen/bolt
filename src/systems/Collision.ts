import * as THREE from 'three';
import { BulletData } from '../game/Bullet';
import { Player } from '../game/Player';
import { EnemyMissile } from '../game/EnemyMissile';

/**
 * CollisionResult — What happened in a collision.
 */
export interface CollisionResult {
  /** Player was hit by an enemy bullet or missile */
  playerHit: boolean;
  /** The enemy bullet that hit the player, if any (so it can be removed) */
  playerHitBullet: BulletData | null;
  /** The missile that hit the player, if any (so it can be removed) */
  playerHitMissile: EnemyMissile | null;
  /** Bullets that hit enemies (one hit per normal bullet; a piercing
   *  bullet may appear once per enemy along its path) */
  bulletHits: Array<{ bullet: BulletData; enemyIndex: number }>;
  /** Player collided with an enemy body */
  playerEnemyCollision: number | null;
  /** Bullets that hit missiles (same piercing rule as bulletHits) */
  missileHits: Array<{ bullet: BulletData; missile: EnemyMissile }>;
}

/**
 * Enemy hitbox data passed to collision checks.
 */
export interface EnemyHitbox {
  position: THREE.Vector3;
  radius: number;
  alive: boolean;
  /** Whether enemy is in the visible game area */
  inView?: boolean;
}

/**
 * Swept segment-vs-circle test in the XZ plane.
 * Returns the segment parameter t in [0, 1] of the point closest to the
 * circle centre if that point is within `radius` of the centre, else -1.
 * Using the whole segment (previous position → current position) instead
 * of just the endpoint stops fast bullets tunnelling through targets at
 * low frame rates.
 */
function segmentCircleT(
  ax: number, az: number,
  bx: number, bz: number,
  cx: number, cz: number,
  radius: number
): number {
  // Broad phase: reject if the circle centre is outside the segment's
  // bounding box expanded by the radius.
  if (
    cx < Math.min(ax, bx) - radius || cx > Math.max(ax, bx) + radius ||
    cz < Math.min(az, bz) - radius || cz > Math.max(az, bz) + radius
  ) {
    return -1;
  }

  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  let t = 0;
  if (lenSq > 0) {
    t = ((cx - ax) * dx + (cz - az) * dz) / lenSq;
    t = Math.max(0, Math.min(1, t));
  }
  const px = ax + dx * t - cx;
  const pz = az + dz * t - cz;
  return px * px + pz * pz < radius * radius ? t : -1;
}

/**
 * CollisionSystem — Handles all collision detection.
 *
 * Plain nested loops with a bounding-box broad phase. There are at most
 * ~50 enemies plus 50 missiles, so a spatial index (the old quadtree)
 * cost more than it saved — and it silently missed large-radius targets
 * whose centre sat in a neighbouring quadrant, letting bullets pass
 * through the edge of a boss. All bullet tests are swept
 * (segment vs circle) so nothing tunnels at low frame rates. Each
 * normal player bullet registers at most one hit (the first target
 * along its path); piercing laser projectiles register every target
 * along their path, each at most once per projectile.
 */
export class CollisionSystem {
  /** Radius added to a target's radius for player bullets. */
  private static readonly BULLET_RADIUS = 0.3;
  /** Radius of an enemy bullet against the player's hitbox. */
  private static readonly ENEMY_BULLET_RADIUS = 0.1;
  /** Radius of a missile against the player's body. */
  private static readonly MISSILE_RADIUS = 0.25;
  /** Radius of a missile as a target for player bullets. */
  private static readonly MISSILE_TARGET_RADIUS = 0.3;

  // Scratch lists of collidable targets, rebuilt each check() without
  // allocating.
  private enemyScratch: number[] = [];
  private missileScratch: EnemyMissile[] = [];

  /**
   * Run all collision checks for one frame. Everything is settled in one
   * pass: the player being hit never suppresses bullet hits (or vice
   * versa).
   */
  check(
    player: Player,
    playerBullets: BulletData[],
    enemyBullets: BulletData[],
    enemies: EnemyHitbox[],
    missiles: EnemyMissile[]
  ): CollisionResult {
    const result: CollisionResult = {
      playerHit: false,
      playerHitBullet: null,
      playerHitMissile: null,
      bulletHits: [],
      playerEnemyCollision: null,
      missileHits: [],
    };

    if (!player.isAlive) return result;

    // Collidable targets: live, in-view enemies and active missiles.
    // (Missiles that expired or were shot down stay in the pool's active
    // list until reclaimed, with active=false.)
    this.enemyScratch.length = 0;
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (enemy.alive && enemy.inView !== false) this.enemyScratch.push(i);
    }
    this.missileScratch.length = 0;
    for (const missile of missiles) {
      if (missile.active) this.missileScratch.push(missile);
    }

    // 1. Player bullets vs enemies + missiles. A normal bullet hits at
    //    most one target — the first one along its swept path. A
    //    piercing bullet (laser) hits every target along its path,
    //    each at most once over its whole flight (hitTargets), and is
    //    not consumed.
    for (const bullet of playerBullets) {
      if (!bullet.active) continue;
      const ax = bullet.prevPosition.x;
      const az = bullet.prevPosition.z;
      const bx = bullet.position.x;
      const bz = bullet.position.z;

      if (bullet.pierce) {
        for (const i of this.enemyScratch) {
          if (bullet.hitTargets.has(i)) continue;
          const enemy = enemies[i];
          const t = segmentCircleT(
            ax, az, bx, bz,
            enemy.position.x, enemy.position.z,
            enemy.radius + CollisionSystem.BULLET_RADIUS
          );
          if (t >= 0) {
            bullet.hitTargets.add(i);
            result.bulletHits.push({ bullet, enemyIndex: i });
          }
        }
        for (const missile of this.missileScratch) {
          if (bullet.hitTargets.has(missile)) continue;
          const t = segmentCircleT(
            ax, az, bx, bz,
            missile.position.x, missile.position.z,
            CollisionSystem.MISSILE_TARGET_RADIUS + CollisionSystem.BULLET_RADIUS
          );
          if (t >= 0) {
            bullet.hitTargets.add(missile);
            result.missileHits.push({ bullet, missile });
          }
        }
        continue;
      }

      let bestT = Infinity;
      let bestEnemy = -1;
      let bestMissile: EnemyMissile | null = null;

      for (const i of this.enemyScratch) {
        const enemy = enemies[i];
        const t = segmentCircleT(
          ax, az, bx, bz,
          enemy.position.x, enemy.position.z,
          enemy.radius + CollisionSystem.BULLET_RADIUS
        );
        if (t >= 0 && t < bestT) {
          bestT = t;
          bestEnemy = i;
          bestMissile = null;
          if (t === 0) break;
        }
      }

      if (bestT > 0) {
        for (const missile of this.missileScratch) {
          const t = segmentCircleT(
            ax, az, bx, bz,
            missile.position.x, missile.position.z,
            CollisionSystem.MISSILE_TARGET_RADIUS + CollisionSystem.BULLET_RADIUS
          );
          if (t >= 0 && t < bestT) {
            bestT = t;
            bestMissile = missile;
            bestEnemy = -1;
            if (t === 0) break;
          }
        }
      }

      if (bestEnemy >= 0) {
        result.bulletHits.push({ bullet, enemyIndex: bestEnemy });
      } else if (bestMissile) {
        result.missileHits.push({ bullet, missile: bestMissile });
      }
    }

    if (!player.isInvincible) {
      const px = player.position.x;
      const pz = player.position.z;

      // 2a. Enemy bullets vs player hitbox (swept: an enemy bullet can
      //     step further than the 0.2 hit diameter in one frame).
      for (const bullet of enemyBullets) {
        if (!bullet.active) continue;
        const t = segmentCircleT(
          bullet.prevPosition.x, bullet.prevPosition.z,
          bullet.position.x, bullet.position.z,
          px, pz,
          Player.HITBOX_RADIUS + CollisionSystem.ENEMY_BULLET_RADIUS
        );
        if (t >= 0) {
          result.playerHit = true;
          result.playerHitBullet = bullet;
          break;
        }
      }

      // 2b. Missiles vs player body (swept along the missile's path).
      if (!result.playerHit) {
        for (const missile of this.missileScratch) {
          const t = segmentCircleT(
            missile.prevPosition.x, missile.prevPosition.z,
            missile.position.x, missile.position.z,
            px, pz,
            Player.BODY_RADIUS + CollisionSystem.MISSILE_RADIUS
          );
          if (t >= 0) {
            result.playerHit = true;
            result.playerHitMissile = missile;
            break;
          }
        }
      }

      // 3. Player vs enemy bodies. Relative motion is slow, so a plain
      //    circle test is enough. Skipped while invincible (the player
      //    can pass through enemies during respawn grace) and when a
      //    bullet/missile already landed the hit this frame.
      if (!result.playerHit) {
        for (const i of this.enemyScratch) {
          const enemy = enemies[i];
          const dx = enemy.position.x - px;
          const dz = enemy.position.z - pz;
          const r = Player.BODY_RADIUS + enemy.radius;
          if (dx * dx + dz * dz < r * r) {
            result.playerEnemyCollision = i;
            break;
          }
        }
      }
    }

    return result;
  }
}
