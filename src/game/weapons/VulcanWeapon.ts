import * as THREE from 'three';
import { Weapon, WeaponType } from './WeaponFactory';
import { BulletManager } from '../Bullet';

/**
 * VulcanWeapon — Red weapon: wide spread, strongest up close where
 * every pellet lands, weaker at range where the fan leaks past the
 * target.
 *
 * Balance (theoretical all-pellets-hit DPS): level 1 = 150,
 * level 4 = 375, level 8 = 675. The old curve (2 pellets/level at
 * 10 damage) reached 1333 DPS with a 150° fan whose edge pellets
 * flew almost sideways; pellet count now grows by 1/level and the
 * total spread is capped at 70°.
 */
export class VulcanWeapon implements Weapon {
  readonly type: WeaponType = 'vulcan';
  level = 1;

  private cooldown = 0;
  private static readonly FIRE_RATE = 0.12; // seconds between shots
  private static readonly BULLET_SPEED = 25;
  private static readonly DAMAGE = 9;
  /** Total fan width cap, degrees. */
  private static readonly MAX_SPREAD_DEG = 70;

  /** Pellets per volley at a weapon level (2 at Lv1 … 9 at Lv8). */
  static pelletsAtLevel(level: number): number {
    return Math.min(Math.max(level, 1), 8) + 1;
  }

  /** Theoretical DPS if every pellet hits. */
  static dpsAtLevel(level: number): number {
    return (VulcanWeapon.pelletsAtLevel(level) * VulcanWeapon.DAMAGE) / VulcanWeapon.FIRE_RATE;
  }



  fire(playerPos: THREE.Vector3, bulletManager: BulletManager, _deltaTime: number): boolean {
    if (this.cooldown > 0) return false;

    this.cooldown = VulcanWeapon.FIRE_RATE;

    const count = VulcanWeapon.pelletsAtLevel(this.level);
    const spreadAngle = Math.min((count - 1) * 10, VulcanWeapon.MAX_SPREAD_DEG);
    const halfSpread = THREE.MathUtils.degToRad(spreadAngle / 2);

    for (let i = 0; i < count; i++) {
      let angle: number;
      if (count === 1) {
        angle = 0;
      } else {
        angle = -halfSpread + (halfSpread * 2 * i) / (count - 1);
      }

      const vx = Math.sin(angle) * VulcanWeapon.BULLET_SPEED;
      const vz = -Math.cos(angle) * VulcanWeapon.BULLET_SPEED;

      // Slight offset per bullet to prevent overlap
      const offsetX = Math.sin(angle) * 0.3;

      bulletManager.spawnPlayerBullet(
        playerPos.x + offsetX,
        playerPos.z - 0.5,
        vx,
        vz,
        VulcanWeapon.DAMAGE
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
