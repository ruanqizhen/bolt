import * as THREE from 'three';
import { TextureManager } from '../systems/TextureManager';

/** Fixed game area aspect ratio: 10 wide × 16 tall */
export const GAME_ASPECT = 10 / 16; // 0.625

/**
 * Renderer — Initializes Three.js WebGL renderer with
 * anti-aliasing (via post-processing) and responsive resize handling.
 * Enforces a fixed 10:16 aspect ratio with black letterboxing.
 */
export class Renderer {
  public renderer: THREE.WebGLRenderer;
  private canvas: HTMLCanvasElement;
  private container: HTMLElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.container = canvas.parentElement!;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // Disabled for post-processing
      alpha: false,
      powerPreference: 'high-performance',
      // No screenshot/readback of the WebGL canvas anywhere (the title
      // gallery's toDataURL uses its own 2D sprite canvases), so don't
      // pay the preserveDrawingBuffer cost.
      preserveDrawingBuffer: false,
    });

    // No shadow casters and the ground is MeshBasicMaterial (cannot
    // receive shadows), so shadow maps would only burn fill rate.
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.8;
    this.renderer.setClearColor(0x000000, 1);

    // Let shared textures use anisotropic filtering (ground plane is
    // viewed at a grazing angle). Max anisotropy is a device property,
    // so setting it once here is enough; resize doesn't change it.
    TextureManager.getInstance().setMaxAnisotropy(
      this.renderer.capabilities.getMaxAnisotropy()
    );

    this.updateSize();
    window.addEventListener('resize', this.onResize);
  }

  /** Calculate the largest 10:16 rectangle that fits inside the window */
  private getGameSize(): { width: number; height: number } {
    const windowW = window.innerWidth;
    const windowH = window.innerHeight;
    const windowAspect = windowW / windowH;

    let width: number;
    let height: number;

    if (windowAspect > GAME_ASPECT) {
      // Window is wider than 10:16 → fit to height, black bars on sides
      height = windowH;
      width = height * GAME_ASPECT;
    } else {
      // Window is taller than 10:16 → fit to width, black bars top/bottom
      width = windowW;
      height = width / GAME_ASPECT;
    }

    return { width: Math.floor(width), height: Math.floor(height) };
  }

  private updateSize(): void {
    const { width, height } = this.getGameSize();

    // Pixel ratio first: setSize multiplies by the current ratio, so
    // setting it afterwards would leave the drawing buffer at the old
    // DPR until the next resize. PostProcessor.resize (registered
    // after this listener) then syncs the composers to the new ratio.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);

    // Position the container centered (CSS handles the centering,
    // but we set explicit width/height on the container)
    this.container.style.width = `${width}px`;
    this.container.style.height = `${height}px`;
  }

  private onResize = (): void => {
    this.updateSize();
  };

  /** Get the current game area pixel size */
  getGamePixelSize(): { width: number; height: number } {
    return this.getGameSize();
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.render(scene, camera);
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
  }
}
