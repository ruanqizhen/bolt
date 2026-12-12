import * as THREE from 'three';
import { Weapon, WeaponType } from './WeaponFactory';
import { BulletManager } from '../Bullet';

/**
 * HomingLaserWeapon — Purple weapon: auto-tracking multi-target.
 * Best at clearing scattered small fry (no aiming, hits are near
 * guaranteed); single-target DPS is deliberately below vulcan/laser
 * but no longer a scratch: level 1 = 120 DPS, level 4 = 240,
 * level 8 = 467 (old: ~53 DPS per target at every level).
 *
 * When there are fewer enemies than projectiles, the extra
 * projectiles pile onto the same targets (round-robin over the
 * nearest-first list) instead of flying off into empty space — that
 * is what makes the level-8 boss fight ~467 DPS rather than one
 * projectile's worth.
 */
export class HomingLaserWeapon implements Weapon {
  readonly type: WeaponType = 'homing';
  level = 1;

  private cooldown = 0;
  private static readonly TEMP_VEC_DIR = new THREE.Vector3();
  private static readonly TEMP_VEC_TARGET = new THREE.Vector3();
  private static readonly TEMP_VEC_SPAWN = new THREE.Vector3();
  private static readonly FIRE_RATE = 0.15;
  private static readonly BULLET_SPEED = 80;

  /** Number of homing projectiles per level */
  private static readonly TARGETS_PER_LEVEL = [1, 1, 2, 2, 3, 3, 4, 5];
  /** Damage per projectile per level (total DPS still grows because
   *  projectile count grows faster than per-hit damage shrinks). */
  private static readonly DAMAGE_PER_LEVEL = [18, 19, 17, 18, 16, 17, 15, 14];

  /** Total DPS if every projectile hits (e.g. all piled on a boss). */
  static dpsAtLevel(level: number): number {
    const i = Math.min(Math.max(level, 1), 8) - 1;
    return (HomingLaserWeapon.TARGETS_PER_LEVEL[i] * HomingLaserWeapon.DAMAGE_PER_LEVEL[i])
      / HomingLaserWeapon.FIRE_RATE;
  }

  /** Enemy positions to target — set externally each frame */
  public enemyPositions: THREE.Vector3[] = [];

  fire(playerPos: THREE.Vector3, bulletManager: BulletManager, _deltaTime: number): boolean {
    if (this.cooldown > 0) return false;

    this.cooldown = HomingLaserWeapon.FIRE_RATE;

    const levelIndex = Math.min(this.level - 1, 7);
    const targetCount = HomingLaserWeapon.TARGETS_PER_LEVEL[levelIndex];
    const damage = HomingLaserWeapon.DAMAGE_PER_LEVEL[levelIndex];

    // Sort enemies by distance to player
    const sorted = [...this.enemyPositions]
      .map((pos) => ({ pos, dist: pos.distanceTo(playerPos) }))
      .sort((a, b) => a.dist - b.dist);

    for (let i = 0; i < targetCount; i++) {
      let vx = 0;
      let vz = -HomingLaserWeapon.BULLET_SPEED;
      let targetPos: THREE.Vector3 | null = null;

      if (sorted.length > 0) {
        // Round-robin: extra projectiles share the nearest targets
        // instead of wasting the volley when targets are scarce.
        targetPos = sorted[i % sorted.length].pos;
        const dir = HomingLaserWeapon.TEMP_VEC_DIR
          .subVectors(targetPos, playerPos)
          .normalize();
        vx = dir.x * HomingLaserWeapon.BULLET_SPEED;
        vz = dir.z * HomingLaserWeapon.BULLET_SPEED;
      } else {
        // No target — spread upward with slight angle
        const angle = (i - targetCount / 2) * 0.3;
        vx = Math.sin(angle) * HomingLaserWeapon.BULLET_SPEED;
        vz = -Math.cos(angle) * HomingLaserWeapon.BULLET_SPEED;
        targetPos = HomingLaserWeapon.TEMP_VEC_TARGET.set(
          playerPos.x + vx * 0.5,
          0,
          playerPos.z + vz * 0.5
        );
      }

      const offsetX = (i - (targetCount - 1) / 2) * 0.4;
      const spawnX = playerPos.x + offsetX;
      const spawnZ = playerPos.z - 0.3;

      // Draw the visual beam
      bulletManager.drawHomingBeam(
        HomingLaserWeapon.TEMP_VEC_SPAWN.set(spawnX, 0.2, spawnZ),
        targetPos
      );

      // Spawn invisible projectile for collision (type 2 is not rendered by
      // BulletManager). It steers toward the target position each frame,
      // so moving enemies are actually tracked, not just initially aimed at.
      bulletManager.spawnPlayerBullet(
        spawnX,
        spawnZ,
        vx,
        vz,
        damage,
        2,
        sorted.length > 0 ? targetPos : null
      );
    }

    return true;
  }

  update(deltaTime: number): void {
    if (this.cooldown > 0) {
      this.cooldown -= deltaTime;
    }
  }
}
