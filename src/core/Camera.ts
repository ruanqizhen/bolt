import * as THREE from 'three';
import { GAME_ASPECT } from './Renderer';

/**
 * Camera — PerspectiveCamera with FOV=50° and 15° tilt angle,
 * providing the 2.5D top-down perspective.
 * Uses a fixed 10:16 aspect ratio matching the game area.
 */
export class Camera {
  public camera: THREE.PerspectiveCamera;

  /** The tilt angle in degrees (pitch down from vertical) */
  private static readonly TILT_DEGREES = 15;
  private static readonly FOV = 50;
  private static readonly NEAR = 0.1;
  private static readonly FAR = 1000;

  /** Camera height above the play field */
  private static readonly HEIGHT = 30;

  // Scratch vectors for getVisibleSize (avoid per-call allocation;
  // Player calls it every frame for movement clamping).
  private readonly cornerRay = new THREE.Vector3();
  private readonly cornerDir = new THREE.Vector3();

  constructor() {
    // Always use the fixed game aspect ratio (10:16)
    this.camera = new THREE.PerspectiveCamera(
      Camera.FOV,
      GAME_ASPECT,
      Camera.NEAR,
      Camera.FAR
    );

    this.setupPosition();
  }

  private setupPosition(): void {
    const tiltRad = THREE.MathUtils.degToRad(Camera.TILT_DEGREES);

    // Camera sits high above and slightly behind the play field
    const offsetZ = Math.sin(tiltRad) * Camera.HEIGHT;
    const offsetY = Math.cos(tiltRad) * Camera.HEIGHT;

    this.camera.position.set(0, offsetY, offsetZ);
    this.camera.lookAt(0, 0, 0);
  }

  /**
   * Returns the visible width and height of the play field at y=0.
   * Useful for clamping player movement.
   *
   * Computed exactly: cast a ray through each frustum corner and
   * intersect it with the y=0 ground plane. The old approximation
   * (2·tan(fov/2)·distance) ignored the 15° tilt, so the reported
   * height was the extent perpendicular to the view direction, not
   * the ground extent. With the tilt the visible ground quad is a
   * trapezoid — the far (top) edge is wider and farther away than
   * the near edge — so width/height here are the full extents of
   * that quad (max corner span), and a symmetric ±half clamp is
   * slightly generous near the bottom edge.
   */
  getVisibleSize(): { width: number; height: number } {
    // matrixWorld may not have been updated yet if this is called
    // before the first render.
    this.camera.updateMatrixWorld();

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const ndcX of [-1, 1]) {
      for (const ndcY of [-1, 1]) {
        // Point on the frustum corner ray, in world space.
        this.cornerRay.set(ndcX, ndcY, 0.5).unproject(this.camera);
        this.cornerDir.copy(this.cornerRay).sub(this.camera.position);

        // Intersect with the y=0 plane. All four corner rays point
        // downward for this camera; guard anyway.
        if (this.cornerDir.y >= 0) continue;
        const t = -this.camera.position.y / this.cornerDir.y;
        const hitX = this.camera.position.x + this.cornerDir.x * t;
        const hitZ = this.camera.position.z + this.cornerDir.z * t;

        minX = Math.min(minX, hitX);
        maxX = Math.max(maxX, hitX);
        minZ = Math.min(minZ, hitZ);
        maxZ = Math.max(maxZ, hitZ);
      }
    }

    if (!isFinite(minX)) {
      // Fallback (shouldn't happen with the fixed tilt/FOV):
      // untilted approximation.
      const vFov = THREE.MathUtils.degToRad(this.camera.fov);
      const height = 2 * Math.tan(vFov / 2) * this.camera.position.length();
      return { width: height * this.camera.aspect, height };
    }

    return { width: maxX - minX, height: maxZ - minZ };
  }

  /**
   * Exact visible ground trapezoid at y=0: z range plus the visible
   * half-width at the far (top) and near (bottom) edges. The tilt
   * makes the far edge wider (half-width ~10.0 at z~-16.6) than the
   * near edge (~7.8 at z~12.9), and the z range is asymmetric
   * around 0 — so a symmetric ±half clamp derived from
   * getVisibleSize() let the player slide past the bottom edge and
   * off the sides near the bottom. Player interpolates the
   * half-width by z instead.
   */
  getGroundBounds(): { top: number; bottom: number; halfWidthTop: number; halfWidthBottom: number } {
    this.camera.updateMatrixWorld();
    const hits: { x: number; z: number }[] = [];
    for (const ndcX of [-1, 1]) {
      for (const ndcY of [-1, 1]) {
        this.cornerRay.set(ndcX, ndcY, 0.5).unproject(this.camera);
        this.cornerDir.copy(this.cornerRay).sub(this.camera.position);
        if (this.cornerDir.y >= 0) continue;
        const t = -this.camera.position.y / this.cornerDir.y;
        hits.push({
          x: this.camera.position.x + this.cornerDir.x * t,
          z: this.camera.position.z + this.cornerDir.z * t,
        });
      }
    }
    if (hits.length < 4) {
      // Fallback (shouldn't happen with the fixed tilt/FOV).
      const { width, height } = this.getVisibleSize();
      return { top: -height / 2, bottom: height / 2, halfWidthTop: width / 2, halfWidthBottom: width / 2 };
    }
    const top = Math.min(...hits.map(h => h.z));
    const bottom = Math.max(...hits.map(h => h.z));
    const halfWidthTop = Math.max(...hits.filter(h => h.z === top).map(h => Math.abs(h.x)));
    const halfWidthBottom = Math.max(...hits.filter(h => h.z === bottom).map(h => Math.abs(h.x)));
    return { top, bottom, halfWidthTop, halfWidthBottom };
  }

  dispose(): void {
    // No resize listener needed — aspect is fixed
  }
}
