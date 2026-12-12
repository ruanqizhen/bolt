/**
 * DifficultyManager — Dynamic difficulty from level, time in level,
 * and score. Wired into gameplay by Level (recomputed twice a
 * second, then handed to enemy AI / enemy fire / boss patterns):
 *
 *   difficulty = 1
 *     + (level - 1) * 0.18          // later stages start hotter
 *     + min(elapsed / 240, 1) * 0.25 // ramps over ~4 minutes in-level
 *     + min(score / 300000, 1) * 0.15 // doing well pushes back a bit
 *
 * Range: 1.0 (level 1 start) to ~1.76 (level 3, late, high score).
 * The old formula (1 + score/100000*0.5 + time*0.02, cap 3.0) hit
 * its cap from time alone in 100 seconds — and nothing consumed it
 * anyway. Multipliers derived from it are deliberately restrained:
 * enemy bullet speed tops out at ~1.42x, boss attack interval at
 * ~0.66x.
 *
 * There is intentionally no spawn-density multiplier: spawn counts
 * come from the level timeline, and scaling them would fight the
 * authored waves (and the enemy pool size). The old getSpawnMult
 * was dead code and has been removed rather than wired.
 */
export class DifficultyManager {
  /**
   * Calculate current difficulty.
   * @param level 1-based stage number.
   * @param elapsedInLevel Seconds since the stage started.
   * @param score Current run score.
   */
  getDifficulty(level: number, elapsedInLevel: number, score: number): number {
    const d = 1
      + Math.max(0, level - 1) * 0.18
      + Math.min(Math.max(elapsedInLevel, 0) / 240, 1) * 0.25
      + Math.min(Math.max(score, 0) / 300000, 1) * 0.15;
    return Math.min(d, 1.8);
  }

  /** Enemy movement speed multiplier (1.0 → ~1.27). */
  getEnemySpeedMult(difficulty: number): number {
    return 1 + (difficulty - 1) * 0.35;
  }

  /** Enemy fire-rate multiplier; cooldowns are divided by this
   *  (1.0 → ~1.38, i.e. intervals down to ~0.72x). */
  getFireRateMult(difficulty: number): number {
    return 1 + (difficulty - 1) * 0.5;
  }

  /** Enemy bullet (and missile) speed multiplier, capped at 1.5. */
  getBulletSpeedMult(difficulty: number): number {
    return Math.min(1.5, 1 + (difficulty - 1) * 0.55);
  }

  /** Boss attack interval multiplier (lower = faster), floor 0.6. */
  getBossIntervalMult(difficulty: number): number {
    return Math.max(0.6, 1 - (difficulty - 1) * 0.45);
  }
}
