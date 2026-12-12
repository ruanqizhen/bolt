/**
 * GameLoop — Fixed-timestep game loop using requestAnimationFrame.
 * Updates systems in the correct order each frame.
 */
export class GameLoop {
  private isRunning = false;
  private lastTime = 0;
  private animationFrameId = 0;
  private fpsElement: HTMLElement | null = null;

  // FPS tracking
  private frameCount = 0;
  private fpsTimer = 0;
  private currentFps = 0;

  // Max delta to prevent spiral of death
  private static readonly MAX_DELTA = 1 / 30; // 33ms

  private updateCallback: (deltaTime: number) => void;
  private renderCallback: () => void;

  // Bound once in the constructor so the rAF loop doesn't allocate a
  // fresh bound function every frame.
  private readonly boundLoop: (currentTime: number) => void;

  constructor(
    updateCallback: (deltaTime: number) => void,
    renderCallback: () => void
  ) {
    this.updateCallback = updateCallback;
    this.renderCallback = renderCallback;
    this.fpsElement = document.getElementById('fps-counter');
    this.boundLoop = this.loop.bind(this);
  }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  stop(): void {
    this.isRunning = false;
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = 0;
    }
  }

  private loop(currentTime: number): void {
    if (!this.isRunning) return;

    this.animationFrameId = requestAnimationFrame(this.boundLoop);

    // Real elapsed time, used for FPS accounting. The capped value
    // below must not feed the FPS timer: at low frame rates the cap
    // (33ms) is smaller than the real frame time, so accumulating it
    // made the counter report more frames per "second" than reality.
    const rawDeltaTime = Math.max(0, (currentTime - this.lastTime) / 1000);
    this.lastTime = currentTime;

    // Cap delta to prevent physics explosion after tab switch
    const deltaTime = Math.min(rawDeltaTime, GameLoop.MAX_DELTA);

    // Update FPS counter from real time
    this.frameCount++;
    this.fpsTimer += rawDeltaTime;
    if (this.fpsTimer >= 1.0) {
      this.currentFps = Math.round(this.frameCount / this.fpsTimer);
      this.frameCount = 0;
      this.fpsTimer = 0;
      if (this.fpsElement) {
        this.fpsElement.textContent = `帧率：${this.currentFps}`;
      }
    }

    // Game logic update
    this.updateCallback(deltaTime);

    // Render
    this.renderCallback();
  }

  getFps(): number {
    return this.currentFps;
  }
}
