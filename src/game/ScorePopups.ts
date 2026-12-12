import * as THREE from 'three';

/**
 * ScorePopups — floating "+100" score text that rises and fades
 * where an enemy died. Pooled sprites; textures cached per text.
 */
export class ScorePopups {
  private pool: { sprite: THREE.Sprite; life: number; maxLife: number }[] = [];
  private textureCache = new Map<string, THREE.CanvasTexture>();
  private static readonly MAX = 24;

  constructor(private scene: THREE.Scene) {
    for (let i = 0; i < ScorePopups.MAX; i++) {
      const mat = new THREE.SpriteMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 1000;
      scene.add(sprite);
      this.pool.push({ sprite, life: 0, maxLife: 1 });
    }
  }

  spawn(points: number, x: number, z: number, color = '#ffd98a'): void {
    const slot = this.pool.find((p) => p.life <= 0) || this.pool[0];
    const text = `+${points.toLocaleString()}`;
    const mat = slot.sprite.material as THREE.SpriteMaterial;
    mat.map = this.textureFor(text, color);
    mat.opacity = 1;
    mat.needsUpdate = true;
    const scale = points >= 5000 ? 2.6 : points >= 1000 ? 2.0 : 1.45;
    slot.sprite.scale.set(scale, scale * 0.42, 1);
    slot.sprite.position.set(x, 1.1, z);
    slot.sprite.visible = true;
    slot.maxLife = 0.95;
    slot.life = slot.maxLife;
  }

  update(deltaTime: number): void {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= deltaTime;
      if (p.life <= 0) {
        p.sprite.visible = false;
        continue;
      }
      p.sprite.position.y += deltaTime * 1.5;
      p.sprite.position.z += deltaTime * 0.7; // drift toward the player
      const t = p.life / p.maxLife;
      (p.sprite.material as THREE.SpriteMaterial).opacity = Math.min(1, t * 2.2);
    }
  }

  private textureFor(text: string, color: string): THREE.CanvasTexture {
    const key = `${text}|${color}`;
    let tex = this.textureCache.get(key);
    if (tex) return tex;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 108;
    const g = canvas.getContext('2d')!;
    g.font = 'bold 62px "SF Mono", Consolas, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = color;
    g.shadowBlur = 16;
    g.fillStyle = color;
    g.fillText(text, 128, 56);
    g.shadowBlur = 0;
    g.fillStyle = '#ffffff';
    g.globalAlpha = 0.85;
    g.fillText(text, 128, 56);
    tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textureCache.set(key, tex);
    return tex;
  }
}
