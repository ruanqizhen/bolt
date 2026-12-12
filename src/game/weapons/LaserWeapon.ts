import * as THREE from 'three';
import { Weapon, WeaponType } from './WeaponFactory';
import { BulletManager } from '../Bullet';

/**
 * LaserWeapon — Blue weapon: highest single-target DPS and true
 * penetration. Beams are rapid narrow projectiles flagged `pierce`:
 * collision lets them pass through enemies (each enemy is damaged
 * at most once per projectile) instead of dying on first hit, so a
 * lined-up column takes full damage from every beam.
 *
 * Balance (all beams on one target): level 1 = 180 DPS,
 * level 4 = 410, level 8 = 800. The old version had a flat 120 DPS
 * at every level — upgrading only split the same damage across more
 * beams, and the advertised penetration was never implemented.
 */
export class LaserWeapon implements Weapon {
  readonly type: WeaponType = 'laser';
  level = 1;

  private cooldown = 0;
  private static readonly FIRE_RATE = 0.03; // Very fast fire rate for beam effect
  private static readonly BULLET_SPEED = 40;
  /** Total DPS (all beams combined) per level, index = level - 1. */
  private static readonly DPS_PER_LEVEL = [180, 240, 320, 410, 510, 600, 700, 800];

  /** Total DPS if every beam hits the same target. */
  static dpsAtLevel(level: number): number {
    return LaserWeapon.DPS_PER_LEVEL[Math.min(Math.max(level, 1), 8) - 1];
  }

  /** Number of parallel beams per level */
  private static readonly BEAMS_PER_LEVEL = [1, 1, 2, 2, 3, 3, 4, 4];
  /** Width spread per beam */
  private static readonly BEAM_SPREAD = 0.3;

  fire(playerPos: THREE.Vector3, bulletManager: BulletManager, _deltaTime: number): boolean {
    if (this.cooldown > 0) return false;

    this.cooldown = LaserWeapon.FIRE_RATE;

    const beamCount = LaserWeapon.BEAMS_PER_LEVEL[Math.min(this.level - 1, 7)];
    const damagePerBullet = (LaserWeapon.dpsAtLevel(this.level) * LaserWeapon.FIRE_RATE) / beamCount;

    for (let i = 0; i < beamCount; i++) {
      let offsetX = 0;
      if (beamCount > 1) {
        offsetX = (-((beamCount - 1) / 2) + i) * LaserWeapon.BEAM_SPREAD;
      }

      bulletManager.spawnPlayerBullet(
        playerPos.x + offsetX,
        playerPos.z - 0.5,
        0,
        -LaserWeapon.BULLET_SPEED,
        damagePerBullet,
        1, // Type 1: Blue Laser
        null,
        true // pierce: fly through enemies, damaging each once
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
