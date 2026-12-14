import { Renderer } from './core/Renderer';
import { Camera } from './core/Camera';
import { GameScene } from './core/Scene';
import { GameLoop } from './core/GameLoop';
import { Input } from './systems/Input';
import { ParticleSystem } from './systems/Particles';
import { CollisionSystem } from './systems/Collision';
import { AudioManager } from './systems/Audio';
import { GameTimer } from './systems/GameTimer';
import { TextureManager } from './systems/TextureManager';
import { paintSprite } from './systems/SpritePainter';
import enemyConfigs from './assets/configs/enemies.json';
import { PostProcessor } from './core/PostProcessor';
import { Player } from './game/Player';
import { BulletManager } from './game/Bullet';
import { WeaponFactory } from './game/weapons/WeaponFactory';
import { VulcanWeapon } from './game/weapons/VulcanWeapon';
import { LaserWeapon } from './game/weapons/LaserWeapon';
import { HomingLaserWeapon } from './game/weapons/HomingLaserWeapon';
import { BombSystem } from './game/weapons/BombSystem';
import { Level } from './game/Level';
import { GameState, GameScreen } from './game/GameState';
import { WeaponType } from './game/weapons/WeaponFactory';

import level1Data from './assets/configs/level1.json';
import level2Data from './assets/configs/level2.json';
import level3Data from './assets/configs/level3.json';

const levelDataMap = [level1Data, level2Data, level3Data];

/**
 * Bolt (雷电) — Main Game
 */
class Game {
  private renderer: Renderer;
  private camera: Camera;
  private gameScene: GameScene;
  private gameLoop: GameLoop;
  private input: Input;
  private audio: AudioManager;
  private postProcessor: PostProcessor;

  // Systems
  private player!: Player;
  private bulletManager!: BulletManager;
  private particles!: ParticleSystem;
  private displayedScore = 0;
  private collision!: CollisionSystem;
  private weaponFactory!: WeaponFactory;
  private homingWeapon!: HomingLaserWeapon;
  private bombSystem!: BombSystem;
  private level!: Level;
  private state: GameState;
  private paused = false;

  // UI refs
  private screens = {
    title: null as HTMLElement | null,
    gameover: null as HTMLElement | null,
    levelclear: null as HTMLElement | null,
    victory: null as HTMLElement | null,
    hud: null as HTMLElement | null,
    help: null as HTMLElement | null,
  };

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    if (!canvas) throw new Error('Canvas not found');

    // Core
    this.renderer = new Renderer(canvas);
    this.camera = new Camera();
    this.gameScene = new GameScene();
    this.input = new Input();
    this.audio = new AudioManager();
    this.state = new GameState();

    // Post-processing with FXAA and brightness adjustment
    const gameSize = this.renderer.getGamePixelSize();
    this.postProcessor = new PostProcessor(
      this.renderer.renderer,
      this.gameScene.scene,
      this.camera.camera,
      gameSize.width,
      gameSize.height
    );

    // Enable balanced bloom for player, enemies, and bullets
    this.postProcessor.setBloomStrength(1.2); // Balanced bloom intensity

    // UI elements
    this.screens.title = document.getElementById('screen-title');
    this.screens.gameover = document.getElementById('screen-gameover');
    this.screens.levelclear = document.getElementById('screen-levelclear');
    this.screens.victory = document.getElementById('screen-victory');
    this.screens.hud = document.getElementById('hud');
    this.screens.help = document.getElementById('screen-help');

    // Init game objects
    this.initGameSystems();

    // Button handlers
    this.setupButtons();

    // Key bindings
    this.setupKeyBindings();

    // Resize handling for post-processing
    window.addEventListener('resize', () => {
      const { width, height } = this.renderer.getGamePixelSize();
      this.postProcessor.resize(width, height);
    });

    // Game loop (always runs for background rendering)
    this.gameLoop = new GameLoop(
      (dt) => this.update(dt),
      () => this.render()
    );
    this.gameLoop.start();

    // Show title (also refreshes the high-score display)
    this.showScreen('title');

    // Auto-pause when the tab is hidden mid-game
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state.screen === 'playing' && !this.paused) {
        this.setPaused(true);
      }
    });
  }

  private setPaused(paused: boolean): void {
    if (this.state.screen !== 'playing') paused = false;
    this.paused = paused;
    const el = document.getElementById('screen-pause');
    if (el) el.style.display = paused ? 'flex' : 'none';
    this.input.resetState();
    if (paused) {
      this.audio.pauseBGM();
    } else {
      this.audio.resumeBGM(`stage${this.state.currentLevel}`, true);
    }
  }

  private initGameSystems(): void {
    // Player
    this.player = new Player(this.renderer);
    this.gameScene.scene.add(this.player.mesh);
    this.player.position.set(0, 0, 5);

    // Bullets & Particles
    this.bulletManager = new BulletManager(this.gameScene.scene);
    this.particles = new ParticleSystem(this.gameScene.scene);
    this.collision = new CollisionSystem();
    this.bombSystem = new BombSystem();

    // Weapons
    this.weaponFactory = new WeaponFactory();
    this.weaponFactory.registerWeapon(new VulcanWeapon());
    this.weaponFactory.registerWeapon(new LaserWeapon());
    this.homingWeapon = new HomingLaserWeapon();
    this.weaponFactory.registerWeapon(this.homingWeapon);
    this.weaponFactory.switchWeapon('vulcan');

    // Level system
    this.level = new Level(
      this.gameScene.scene,
      this.bulletManager,
      this.particles,
      this.gameScene,
      this.audio
    );
  }

  private setupButtons(): void {
    // Helper to add responsive click/touch handler
    const addResponsiveListener = (id: string, callback: () => void) => {
      const btn = document.getElementById(id);
      if (!btn) return;

      // Pulse sound on hover/touch
      btn.addEventListener('mouseenter', () => {
        this.audio.playSfx('menu_hover');
      });
      btn.addEventListener('touchstart', () => {
        this.audio.playSfx('menu_hover');
      }, { passive: true });

      // Action handler with double-fire prevention
      let lastTrigger = 0;
      const handleAction = (e: Event) => {
        const now = Date.now();
        if (now - lastTrigger < 500) return;
        lastTrigger = now;

        // Ensure audio context is initialized on first interaction
        this.audio.init();
        
        this.audio.playSfx('menu_select');
        callback();
      };

      btn.addEventListener('click', handleAction);
      btn.addEventListener('touchend', (e) => {
        e.preventDefault(); // Prevent simulated click
        handleAction(e);
      });
    };

    addResponsiveListener('btn-start', () => {
      this.startGame();
    });

    addResponsiveListener('btn-show-help', () => {
      this.showScreen('help');
    });

    addResponsiveListener('btn-help-back', () => {
      this.showScreen('title');
    });

    addResponsiveListener('btn-continue', () => {
      if (this.state.useContinue()) {
        this.audio.playSfx('continue');
        this.player.refillForContinue();
        this.player.respawn();
        this.showScreen('playing');
        this.audio.resumeBGM(`stage${this.state.currentLevel}`);
        this.updateHUD();
      }
    });

    addResponsiveListener('btn-title', () => {
      this.state.reset();
      this.showScreen('title');
    });

    addResponsiveListener('btn-nextlevel', () => {
      this.state.nextLevel();
      this.startLevel(this.state.currentLevel);
      this.showScreen('playing');
    });

    addResponsiveListener('btn-restart', () => {
      this.startGame();
    });

    addResponsiveListener('btn-title2', () => {
      this.state.reset();
      this.showScreen('title');
    });
  }

  private setupKeyBindings(): void {
    window.addEventListener('keydown', (e) => {
      // FPS counter toggle (hidden by default)
      if (e.code === 'KeyF' && !e.repeat) {
        const fps = document.getElementById('fps-counter');
        if (fps) fps.style.display = fps.style.display === 'block' ? 'none' : 'block';
        return;
      }

      // Title screen: any key starts
      if (this.state.screen === 'title' && (e.code === 'Space' || e.code === 'Enter')) {
        this.audio.init();
        this.startGame();
        return;
      }

      if (this.state.screen !== 'playing') return;

      // Pause / resume
      if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
        this.setPaused(!this.paused);
        return;
      }
      if (this.paused) {
        if (e.code === 'KeyM') this.audio.toggleMute();
        return;
      }

      if (e.code === 'Digit1') {
        this.weaponFactory.switchWeapon('vulcan');
        this.updateHUD();
      } else if (e.code === 'Digit2') {
        this.weaponFactory.switchWeapon('laser');
        this.updateHUD();
      } else if (e.code === 'Digit3') {
        this.weaponFactory.switchWeapon('homing');
        this.updateHUD();
      } else if (e.code === 'KeyU') {
        this.weaponFactory.upgrade();
        this.updateHUD();
      } else if (e.code === 'KeyM') {
        this.audio.toggleMute();
      }
    });
  }

  private startGame(): void {
    this.state.startGame();
    this.player.resetStats();
    this.player.respawn();
    this.player.score = 0;
    this.displayedScore = 0;
    this.weaponFactory.switchWeapon('vulcan');
    this.weaponFactory.resetLevel();
    this.startLevel(1);
    this.showScreen('playing');
    this.audio.startBGM('stage1');
  }

  private startLevel(levelNum: number): void {
    const data = levelDataMap[levelNum - 1] || levelDataMap[0];
    this.level.loadLevel(data as any, levelNum);
    this.player.position.set(0, 0, 5);

    const levelEl = document.getElementById('hud-level');
    if (levelEl) levelEl.textContent = `第 ${levelNum} 关`;

    // Stage title card (CSS animation, pointer-events: none)
    const stageNames = ['农田上空', '沙漠要塞', '海上决战'];
    const card = document.getElementById('stage-card');
    const cardTitle = document.getElementById('stage-card-title');
    const cardSub = document.getElementById('stage-card-sub');
    if (card && cardTitle && cardSub) {
      cardTitle.textContent = `STAGE ${levelNum}`;
      cardSub.textContent = stageNames[levelNum - 1] || '';
      card.classList.remove('show');
      void card.offsetWidth; // restart the fade animation
      card.classList.add('show');
    }

    if (levelNum === 3) {
      this.gameScene.setEnvironment('ocean', 3);
      this.audio.transitionBGM('stage3', 0.5);
    } else if (levelNum === 2) {
      this.gameScene.setEnvironment('land', 2);
      this.audio.transitionBGM('stage2', 0.5);
    } else {
      this.gameScene.setEnvironment('land', 1);
      this.audio.transitionBGM('stage1', 0.5);
    }

    this.audio.playSfx('level_start');
    this.updateHUD();
  }

  private showScreen(screen: GameScreen | 'playing'): void {
    // Hide all
    if (this.screens.title) this.screens.title.style.display = 'none';
    if (this.screens.gameover) this.screens.gameover.style.display = 'none';
    if (this.screens.levelclear) this.screens.levelclear.style.display = 'none';
    if (this.screens.victory) this.screens.victory.style.display = 'none';
    if (this.screens.hud) this.screens.hud.style.display = 'none';
    if (this.screens.help) this.screens.help.style.display = 'none';

    if (screen !== 'playing' && this.paused) {
      this.paused = false;
      const pauseEl = document.getElementById('screen-pause');
      if (pauseEl) pauseEl.style.display = 'none';
    }

    switch (screen) {
      case 'title': {
        if (this.screens.title) this.screens.title.style.display = 'flex';
        // Refresh high score every time we return to the title
        const hs = document.getElementById('title-highscore');
        if (hs) {
          hs.textContent = this.state.highScore > 0
            ? `HIGH SCORE: ${this.state.highScore.toLocaleString()}`
            : '';
        }
        break;
      }
      case 'help':
        if (this.screens.help) this.screens.help.style.display = 'flex';
        break;
      case 'playing':
        if (this.screens.hud) this.screens.hud.style.display = 'block';
        break;
      case 'game_over': {
        if (this.screens.gameover) this.screens.gameover.style.display = 'flex';
        const el = document.getElementById('gameover-score');
        if (el) el.textContent = `得分：${this.player.score.toLocaleString()}`;
        const cl = document.getElementById('continues-left');
        if (cl) cl.textContent = String(this.state.continues);
        const continueBtn = document.getElementById('btn-continue') as HTMLButtonElement | null;
        if (continueBtn) continueBtn.disabled = this.state.continues <= 0;
        break;
      }
      case 'level_clear': {
        if (this.screens.levelclear) this.screens.levelclear.style.display = 'flex';
        const el = document.getElementById('levelclear-score');
        if (el) el.textContent = `得分：${this.player.score.toLocaleString()}`;
        this.audio.playSfx('level_clear');
        break;
      }
      case 'victory': {
        if (this.screens.victory) this.screens.victory.style.display = 'flex';
        const el = document.getElementById('victory-score');
        if (el) el.textContent = `最终得分：${this.player.score.toLocaleString()}`;
        this.state.saveHighScore(this.player.score);
        this.audio.playSfx('victory');
        this.audio.startBGM('victory');
        break;
      }
    }

    this.state.screen = screen === 'playing' ? 'playing' : screen as GameScreen;
  }

  private update(deltaTime: number): void {
    if (this.paused) return;

    // Always update scene for background animation
    this.gameScene.update(deltaTime);

    // Always tick game timers when playing
    if (this.state.screen === 'playing') {
      GameTimer.getInstance().update(deltaTime);
    }

    if (this.state.screen !== 'playing') return;

    // 1. Input
    const inputState = this.input.getState();
    const dragDelta = this.input.getDragDelta();

    // 2. Player
    this.player.update(deltaTime, inputState, dragDelta, this.camera);

    // 3. Check player death
    if (!this.player.isAlive) {
      this.audio.playSfx('explosion_large', { x: this.player.position.x, z: this.player.position.z });
      this.state.saveHighScore(this.player.score);
      this.state.gameOver();
      this.showScreen('game_over');
      this.audio.playSfx('game_over');
      this.audio.stopBGM();
      return;
    }

    // 4. Weapons
    this.weaponFactory.update(deltaTime);
    this.homingWeapon.enemyPositions = this.level.getAliveEnemyPositions();

    if (inputState.shoot && this.player.isAlive) {
      const weaponType = this.weaponFactory.currentType;
      if (this.weaponFactory.fire(this.player.position, this.bulletManager, deltaTime)) {
        // Play weapon-specific sound
        const sfxMap: Record<WeaponType, 'shoot_vulcan' | 'shoot_laser' | 'shoot_homing'> = {
          vulcan: 'shoot_vulcan',
          laser: 'shoot_laser',
          homing: 'shoot_homing',
        };
        this.audio.playSfx(sfxMap[weaponType], { x: this.player.position.x, z: this.player.position.z });
        // Muzzle flash at the nose
        this.particles.emit('spark', this.player.position.x, 0.35, this.player.position.z - 1.0);
      }
    }

    // 5. Bomb
    if (inputState.bomb && this.player.bombs > 0 && this.player.isAlive && !this.bombSystem.active) {
      this.player.bombs--;
      this.bombSystem.trigger(this.player.position, this.bulletManager, this.particles, this.gameScene);
      this.audio.playSfx('bomb', { x: this.player.position.x, z: this.player.position.z });
    }

    // 6. Level system
    this.level.update(deltaTime, this.player, this.weaponFactory, this.collision, this.bombSystem);

    // 7. Level complete check
    if (this.level.isComplete) {
      this.state.levelCleared();
      this.showScreen(this.state.screen);
      this.audio.stopBGM();
      return;
    }

    // 8. Update bullets
    this.bulletManager.update(deltaTime);

    // 9. Update particles
    this.particles.update(deltaTime);

    // 10. Camera shake
    const shake = this.bombSystem.getShakeIntensity();
    this.camera.camera.position.x = shake > 0 ? (Math.random() - 0.5) * shake * 0.5 : 0;

    // 11. HUD
    this.updateHUD();
  }

  private render(): void {
    this.postProcessor.render();
  }

  private updateHUD(): void {
    const scoreEl = document.getElementById('hud-score');
    const livesEl = document.getElementById('hud-lives');
    const bombsEl = document.getElementById('hud-bombs');
    const weaponEl = document.getElementById('hud-weapon');
    const bossHpEl = document.getElementById('hud-boss-hp');
    const bossHpFill = document.getElementById('boss-hp-bar-fill');

    if (scoreEl) {
      // Rolling score display
      if (this.displayedScore !== this.player.score) {
        const diff = this.player.score - this.displayedScore;
        this.displayedScore += Math.sign(diff) * Math.max(1, Math.ceil(Math.abs(diff) / 9));
        if (Math.abs(this.player.score - this.displayedScore) < 1) {
          this.displayedScore = this.player.score;
        }
      }
      scoreEl.textContent = `得分：${this.displayedScore.toLocaleString()}`;
    }
    if (livesEl) livesEl.textContent = '❤'.repeat(Math.max(0, this.player.lives));
    if (bombsEl) bombsEl.textContent = `💣 ×${this.player.bombs}`;

    const typeNames: Record<string, string> = {
      vulcan: '🔴 火神炮',
      laser: '🔵 激光',
      homing: '🟣 诱导激光',
    };
    if (weaponEl) {
      const typeName = typeNames[this.weaponFactory.currentType] || '未知';
      weaponEl.textContent = `${typeName} Lv.${this.weaponFactory.currentLevel}`;
    }

    // Boss HP: label is 警告 during the warning, the boss name in the fight
    const bossLabel = document.getElementById('boss-hp-label');
    if (this.level.isBossActive()) {
      if (bossHpEl) bossHpEl.classList.remove('hidden');
      const enraged = this.level.isBossEnraged();
      if (bossLabel) {
        bossLabel.textContent = enraged
          ? `⚠ 狂暴 · ${this.level.getBossName()}`
          : this.level.getBossName();
      }
      if (bossHpFill) {
        bossHpFill.style.width = `${this.level.getBossHpPercent() * 100}%`;
        bossHpFill.classList.toggle('enraged', enraged);
      }
    } else if (this.level.isBossWarningActive()) {
      if (bossHpEl) bossHpEl.classList.remove('hidden');
      if (bossLabel) bossLabel.textContent = '警告';
      if (bossHpFill) bossHpFill.style.width = '100%';
    } else {
      if (bossHpEl) bossHpEl.classList.add('hidden');
    }

    // Medal chain
    const chain = this.level.medalSystem.getChain();
    if (chain > 0 && scoreEl) {
      scoreEl.textContent += ` | 🏅×${chain}`;
    }
  }
}

// Start
window.addEventListener('DOMContentLoaded', async () => {
  // Preload all textures before initializing game
  const tm = TextureManager.getInstance();
  await tm.preloadAll();
  fillTitleGallery();
  new Game();
});

/** Title-screen enemy gallery, painted from the code-drawn sprites. */
function fillTitleGallery(): void {
  const gallery = document.getElementById('title-gallery');
  if (!gallery) return;
  const picks = ['scout_drone', 'interceptor', 'heavy_fighter', 'elite_interceptor', 'alien_core', 'ufo'];
  const byId = new Map((enemyConfigs as { id: string; score: number }[]).map((c) => [c.id, c]));
  const items: { key: string; label: string; score: string }[] = picks.map((id) => ({
    key: `enemies/${id}.png`,
    label: id.replace(/_/g, ' '),
    score: String(byId.get(id)?.score ?? ''),
  }));
  items.push({ key: 'bosses/tank_boss.png', label: 'boss', score: '5000+' });
  items.push({ key: 'player/ship.png', label: 'you', score: '—' });
  for (const item of items) {
    const canvas = paintSprite(item.key);
    if (!canvas) continue;
    const wrap = document.createElement('div');
    wrap.className = 'gallery-item';
    const img = document.createElement('img');
    img.src = canvas.toDataURL();
    img.alt = item.label;
    const name = document.createElement('span');
    name.textContent = item.label;
    const score = document.createElement('b');
    score.textContent = item.score;
    wrap.append(img, name, score);
    gallery.appendChild(wrap);
  }
}
