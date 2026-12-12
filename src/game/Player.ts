import * as THREE from 'three';
import { InputState, Input } from '../systems/Input';
import { Camera } from '../core/Camera';
import { Renderer } from '../core/Renderer';
import { TextureManager } from '../systems/TextureManager';

/**
 * Player — The player's fighter jet entity.
 * Handles movement, health, invincibility, and visual representation.
 */
export class Player {
  public mesh: THREE.Group;
  public position: THREE.Vector3;

  // Stats
  public lives = 3;
  public bombs = 3;
  public score = 0;

  // State
  public isAlive = true;
  public isInvincible = false;
  private invincibleTimer = 0;
  private static readonly INVINCIBLE_DURATION = 2.0; // seconds
  private renderer: Renderer;

  // Movement
  private static readonly NORMAL_SPEED = 6;
  private static readonly SLOW_SPEED = 3;

  // Hitbox
  public static readonly HITBOX_RADIUS = 0.1;
  public static readonly BODY_RADIUS = 1.2;

  // Visual components
  private bodyMesh!: THREE.Mesh;
  private hitboxMesh!: THREE.Mesh;
  private thrusterMesh!: THREE.Mesh;
  private shieldMesh!: THREE.Mesh;
  private glowMesh!: THREE.Mesh;
  private flashTimer = 0;

  constructor(renderer: Renderer) {
    this.renderer = renderer;
    this.mesh = new THREE.Group();
    this.position = this.mesh.position;
    this.createVisuals();
  }

  private createVisuals(): void {
    const tm = TextureManager.getInstance();

    // Body mesh - textured plane for player ship sprite
    const bodyGeom = new THREE.PlaneGeometry(1.4, 1.8);
    const bodyMat = new THREE.MeshBasicMaterial({
      map: tm.get('player/ship.png'),
      transparent: true,
      alphaTest: 0.1,
      side: THREE.DoubleSide,
      depthTest: true,
    });
    this.bodyMesh = new THREE.Mesh(bodyGeom, bodyMat);
    this.bodyMesh.rotation.x = -Math.PI / 2;
    this.bodyMesh.position.y = 0.15;
    this.bodyMesh.renderOrder = 999;
    this.mesh.add(this.bodyMesh);

    // Glow silhouette — sits on Layer 1 to receive exclusive Bloom
    const glowGeom = new THREE.PlaneGeometry(1.4 * 1.1, 1.8 * 1.1);
    const glowMat = new THREE.MeshBasicMaterial({
      map: tm.get('player/ship.png'),
      color: 0x00ccff,   // Cyan tint
      transparent: true,
      opacity: 0.9,      // High opacity, bloom strength handles the fade
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
      alphaTest: 0.05,
    });
    this.glowMesh = new THREE.Mesh(glowGeom, glowMat);
    this.glowMesh.rotation.x = -Math.PI / 2;
    this.glowMesh.position.y = 0.12;
    this.glowMesh.renderOrder = 998;
    this.glowMesh.layers.set(1); // Bloom goes here
    this.mesh.add(this.glowMesh);

    // Hitbox glow (center point for danmaku games)
    const hitboxGeom = new THREE.SphereGeometry(Player.HITBOX_RADIUS, 16, 16);
    const hitboxMat = new THREE.MeshBasicMaterial({
      color: 0x00ffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
    });
    this.hitboxMesh = new THREE.Mesh(hitboxGeom, hitboxMat);
    this.hitboxMesh.position.y = 0.15;
    this.hitboxMesh.layers.set(1);
    this.mesh.add(this.hitboxMesh);

    // Energy shield (visible when invincible)
    const shieldGeom = new THREE.SphereGeometry(1.5, 32, 32);
    const shieldMat = new THREE.MeshBasicMaterial({
      color: 0x2266ee, // Darker base blue to prevent overwhelming bloom
      transparent: true,
      opacity: 0.15, // Lower initial opacity
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.shieldMesh = new THREE.Mesh(shieldGeom, shieldMat);
    this.shieldMesh.position.y = 0.1;
    this.shieldMesh.visible = false;
    this.shieldMesh.layers.set(1);
    this.mesh.add(this.shieldMesh);

    // Ground shadow circle (no bloom for shadow)
    const shadowGeom = new THREE.CircleGeometry(0.8, 16);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeom, shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -0.12;
    this.mesh.add(shadowMesh);

    // Thruster flame (animated) — orange outer
    const thrusterGeom = new THREE.ConeGeometry(0.18, 0.7, 8);
    const thrusterMat = new THREE.MeshBasicMaterial({
      color: 0xff5500,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.thrusterMesh = new THREE.Mesh(thrusterGeom, thrusterMat);
    this.thrusterMesh.position.set(0, 0.08, 0.6);
    this.thrusterMesh.rotation.x = Math.PI / 2;
    this.thrusterMesh.layers.set(1);
    this.mesh.add(this.thrusterMesh);

    // Inner blue core thruster
    const innerThrusterGeom = new THREE.ConeGeometry(0.1, 0.5, 8);
    const innerThrusterMat = new THREE.MeshBasicMaterial({
      color: 0x88ddff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const innerThruster = new THREE.Mesh(innerThrusterGeom, innerThrusterMat);
    innerThruster.position.set(0, 0.08, 0.55);
    innerThruster.rotation.x = Math.PI / 2;
    innerThruster.layers.set(1);
    this.mesh.add(innerThruster);
  }

  update(deltaTime: number, input: InputState, dragDelta: { dx: number; dy: number } | null, camera: Camera): void {
    if (!this.isAlive) return;

    // --- Movement ---
    const speed = input.slow ? Player.SLOW_SPEED : Player.NORMAL_SPEED;
    this.position.x += input.moveX * speed * deltaTime;
    this.position.z -= input.moveY * speed * deltaTime;

    // Mouse/touch drag
    if (dragDelta) {
      const worldSize = camera.getVisibleSize();
      const pixelSize = this.renderer.getGamePixelSize();
      
      const sensitivityX = worldSize.width / pixelSize.width;
      const sensitivityZ = worldSize.height / pixelSize.height;
      
      this.position.x += dragDelta.dx * sensitivityX;
      this.position.z += dragDelta.dy * sensitivityZ;
    }

    // Clamp to the visible ground trapezoid (the tilt makes it
    // asymmetric: z in ~[-16.6, 12.9], wider at the top). The old
    // symmetric ±0.45*size clamp overshot the bottom edge and the
    // sides near the bottom. Margin keeps the ship sprite on screen.
    const bounds = camera.getGroundBounds();
    const margin = 0.7;
    // Upward reach stays at the old clamp's ~-13.2 (the visible top
    // edge at -16.6 is the enemy spawn zone, not player space);
    // only the bottom/side overshoot is fixed.
    this.position.z = THREE.MathUtils.clamp(
      this.position.z, Math.max(bounds.top + margin, -13.2), bounds.bottom - margin
    );
    const zFrac = (this.position.z - bounds.top) / (bounds.bottom - bounds.top);
    const halfW = THREE.MathUtils.lerp(bounds.halfWidthTop, bounds.halfWidthBottom, zFrac) - margin;
    this.position.x = THREE.MathUtils.clamp(this.position.x, -halfW, halfW);

    // Tilt when moving laterally (keyboard or mouse/touch drag)
    const dragTilt = dragDelta ? THREE.MathUtils.clamp(-dragDelta.dx * 0.008, -0.5, 0.5) : 0;
    const targetTilt = THREE.MathUtils.clamp(-input.moveX * 0.3 + dragTilt, -0.6, 0.6);
    this.bodyMesh.rotation.z += (targetTilt - this.bodyMesh.rotation.z) * Math.min(1, deltaTime * 12);

    // --- Invincibility shield ---
    if (this.isInvincible) {
      this.invincibleTimer -= deltaTime;
      this.flashTimer += deltaTime;
      // Shield visible
      this.shieldMesh.visible = true;
      // Pulse shield
      const shieldScale = 1 + Math.sin(this.flashTimer * 10) * 0.1;
      this.shieldMesh.scale.set(shieldScale, shieldScale, shieldScale);
      (this.shieldMesh.material as THREE.MeshBasicMaterial).opacity = 0.15 + Math.sin(this.flashTimer * 5) * 0.05;
      // Flash body
      this.mesh.visible = Math.sin(this.flashTimer * 20) > 0;
      if (this.invincibleTimer <= 0) {
        this.isInvincible = false;
        this.mesh.visible = true;
        this.shieldMesh.visible = false;
      }
    }

    // --- Thruster animation ---
    const time = performance.now() * 0.001;
    const thrusterScale = 0.7 + Math.sin(time * 30) * 0.3 + Math.sin(time * 45) * 0.2;
    this.thrusterMesh.scale.y = thrusterScale;
    this.thrusterMesh.scale.x = 1 + Math.sin(time * 25) * 0.2;
    this.thrusterMesh.scale.z = 1 + Math.sin(time * 25) * 0.2;
    (this.thrusterMesh.material as THREE.MeshBasicMaterial).opacity = 0.7 + Math.sin(time * 30) * 0.25;

    // --- Hitbox pulse when shooting ---
    if (input.shoot) {
      (this.hitboxMesh.material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(time * 20) * 0.3;
    } else {
      (this.hitboxMesh.material as THREE.MeshBasicMaterial).opacity = 0.9;
    }
  }

  /**
   * Called when the player is hit by an enemy or bullet.
   */
  /** Returns true if the hit actually landed (not invincible/dead). */
  hit(): boolean {
    if (this.isInvincible || !this.isAlive) return false;

    this.lives--;
    if (this.lives <= 0) {
      this.die();
    } else {
      // Start invincibility
      this.isInvincible = true;
      this.invincibleTimer = Player.INVINCIBLE_DURATION;
      this.flashTimer = 0;
    }
    return true;
  }

  /** Reset lives/bombs for a brand-new game. */
  resetStats(): void {
    this.lives = 3;
    this.bombs = 3;
  }

  /** Refill lives/bombs when using a continue. */
  refillForContinue(): void {
    this.lives = 3;
    this.bombs = Math.max(this.bombs, 3);
  }

  private die(): void {
    this.isAlive = false;
    this.mesh.visible = false;
  }

  /**
   * Respawn the player at the starting position.
   * Called when player dies but has continues remaining.
   * Does NOT reset lives or bombs - those are preserved.
   */
  respawn(): void {
    this.isAlive = true;
    this.mesh.visible = true;
    this.isInvincible = true;
    this.invincibleTimer = Player.INVINCIBLE_DURATION;
    this.flashTimer = 0;
    this.position.set(0, 0, 5);
  }

  dispose(): void {
    this.mesh.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (child.material instanceof THREE.Material) {
          child.material.dispose();
        }
      }
    });
  }
}
