/**
 * DifficultyManager — Dynamic difficulty from level, time in level,
 * and score. Wired into gameplay by Level (recomputed twice a
 * second, then handed to enemy AI / enemy fire / boss patterns).
 *
 * Stage bases are spread wide so the three stages feel clearly
 * different (players reported they all felt the same when the base
 * only moved 0.18 per stage):
 *
 *   difficulty = stageBase[level]            // 0.80 / 1.20 / 1.65
 *     + min(elapsed / 210, 1) * 0.30         // in-stage ramp
 *     + min(score / 400000, 1) * 0.10        // doing well pushes back
 *
 *   stage        start   late (ramp done, mid score)
 *   1 农田上空    0.80    ~1.15   (tutorial: slower, sparser fire)
 *   2 沙漠要塞    1.20    ~1.55
 *   3 海上决战    1.65    ~2.00   (bullet speed ~1.6x, fire
 *                                   interval ~0.55x, boss ~0.55x)
 *
 * Derived multipliers are restrained at the top end so stage 3
 * late is hard but still dodgeable, and dip below 1.0 in stage 1
 * so the opener genuinely teaches instead of just looking easy.
 *
 * There is intentionally no spawn-density multiplier: spawn counts
 * come from the level timeline (which now also escalates per
 * stage), and scaling them would fight the authored waves (and
 * the enemy pool size).
 */
export class DifficultyManager {
  /** Per-stage base difficulty (index 0 = stage 1). */
  private static readonly STAGE_BASE = [0.8, 1.2, 1.65];

  /**
   * Calculate current difficulty.
   * @param level 1-based stage number.
   * @param elapsedInLevel Seconds since the stage started.
   * @param score Current run score.
   */
  getDifficulty(level: number, elapsedInLevel: number, score: number): number {
    const base = DifficultyManager.STAGE_BASE[
      Math.min(Math.max(level, 1), DifficultyManager.STAGE_BASE.length) - 1
    ];
    const d = base
      + Math.min(Math.max(elapsedInLevel, 0) / 210, 1) * 0.3
      + Math.min(Math.max(score, 0) / 400000, 1) * 0.1;
    return Math.min(d, 2.1);
  }

  /** Enemy movement speed multiplier (0.94 in stage 1 → ~1.3). */
  getEnemySpeedMult(difficulty: number): number {
    return 1 + (difficulty - 1) * 0.3;
  }

  /** Enemy fire-rate multiplier; cooldowns are divided by this
   *  (0.83 in stage 1, i.e. intervals 1.2x → ~1.85, intervals
   *  down to ~0.54x in stage 3 late). */
  getFireRateMult(difficulty: number): number {
    return 1 + (difficulty - 1) * 0.85;
  }

  /** Enemy bullet (and missile) speed multiplier
   *  (0.88 in stage 1 → ~1.6 in stage 3 late, capped 1.65). */
  getBulletSpeedMult(difficulty: number): number {
    return Math.min(1.65, 1 + (difficulty - 1) * 0.6);
  }

  /** Boss attack interval multiplier (lower = faster):
   *  1.09 for the stage 1 boss → ~0.55 for stage 3, floor 0.52. */
  getBossIntervalMult(difficulty: number): number {
    return Math.max(0.52, 1 - (difficulty - 1) * 0.45);
  }
}
