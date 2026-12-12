import * as THREE from 'three';
import { SPRITE_KEYS, paintSprite } from './SpritePainter';

/**
 * TextureManager — generates all game textures from code-drawn
 * sprites (see SpritePainter). No image files are loaded; keys keep
 * the old PNG paths (e.g. 'enemies/scout_drone.png') so callers are
 * unchanged.
 */
export class TextureManager {
  private cache = new Map<string, THREE.Texture>();
  private static instance: TextureManager;
  /** Anisotropy cap for ground/background textures (1 = off). */
  private maxAnisotropy = 1;

  static getInstance(): TextureManager {
    if (!TextureManager.instance) {
      TextureManager.instance = new TextureManager();
    }
    return TextureManager.instance;
  }

  /**
   * Generate all game textures. Kept async for API compatibility;
   * painting is synchronous and instant.
   */
  async preloadAll(): Promise<void> {
    for (const key of SPRITE_KEYS) {
      // Skip already-cached textures: overwriting would leak the old
      // GPU texture (never disposed) on repeat calls.
      if (!this.cache.has(key)) {
        this.cache.set(key, this.createTexture(key));
      }
    }
  }

  /**
   * Set the anisotropy cap (e.g. renderer.capabilities.getMaxAnisotropy()).
   * Applies to ground/background textures ('bg/...'), both already
   * cached and created later; sprites are billboards and don't need it.
   */
  setMaxAnisotropy(value: number): void {
    this.maxAnisotropy = Math.max(1, value);
    for (const [key, texture] of this.cache) {
      if (key.startsWith('bg/') && texture.anisotropy !== this.maxAnisotropy) {
        texture.anisotropy = this.maxAnisotropy;
        texture.needsUpdate = true;
      }
    }
  }

  private createTexture(key: string): THREE.Texture {
    const canvas = paintSprite(key);
    if (!canvas) {
      console.warn(`[TextureManager] No painter for: ${key}, using fallback`);
      return this.createFallbackTexture();
    }
    const texture = new THREE.CanvasTexture(canvas);
    // LinearMipmapLinear so the generated mipmaps are actually used
    // (plain LinearFilter minification shimmers at grazing angles).
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    // Apply sRGB to everything except backgrounds
    if (!key.startsWith('bg/')) {
      texture.colorSpace = THREE.SRGBColorSpace;
    } else {
      texture.anisotropy = this.maxAnisotropy;
    }
    return texture;
  }

  /**
   * Create a fallback texture (purple checker pattern) for missing sprites.
   */
  private createFallbackTexture(): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#ff00ff';
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 32, 32);
    ctx.fillRect(32, 32, 32, 32);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('MISSING', 32, 36);

    const texture = new THREE.CanvasTexture(canvas);
    // Nearest on purpose: the MISSING checker must stay crisp.
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    return texture;
  }

  /**
   * Get a cached texture by key (e.g. 'enemies/scout_drone.png').
   * Paints on demand if preloadAll has not run yet.
   */
  get(key: string): THREE.Texture {
    let texture = this.cache.get(key);
    if (!texture) {
      texture = this.createTexture(key);
      this.cache.set(key, texture);
    }
    return texture;
  }

  /** Get enemy texture by enemy ID. */
  getEnemy(enemyId: string): THREE.Texture {
    return this.get(`enemies/${enemyId}.png`);
  }

  /** Get boss texture by boss ID. */
  getBoss(bossId: string): THREE.Texture {
    return this.get(`bosses/${bossId}.png`);
  }

  /** Create a SpriteMaterial from a texture key. */
  createSpriteMaterial(key: string): THREE.SpriteMaterial {
    return new THREE.SpriteMaterial({
      map: this.get(key),
      transparent: true,
    });
  }

  dispose(): void {
    this.cache.forEach((t) => t.dispose());
    this.cache.clear();
  }
}
