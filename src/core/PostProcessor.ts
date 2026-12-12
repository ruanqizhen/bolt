import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/**
 * PostProcessor — Manages post-processing effects (FXAA, Bloom)
 * Uses selective bloom: only objects on layer 1 contribute glow.
 *
 * Pass order (main composer): Render → BloomMix → FXAA.
 * FXAA runs last so it anti-aliases the final composited image
 * (including bloom edges), not just the base scene.
 *
 * Layer handling: the main render sees layers 0+1, so every object —
 * including layer-1-only glow meshes — is drawn exactly once, with
 * normal depth testing. The bloom composer renders layer 1 alone,
 * and the mix pass adds ONLY the extracted glow (see render()), not
 * the layer-1 scene image. Previously the mix added the whole
 * bloom buffer (layer-1 base image + glow) on top of a main render
 * that excluded layer 1: layer-1-only objects appeared via that
 * additive copy (no depth test against the main scene), and any
 * object on both layers 0+1 (particles, bullets) was drawn twice —
 * once in the main pass and again as the additive base image —
 * blowing out its brightness.
 */
export class PostProcessor {
  private composer: EffectComposer;
  private bloomComposer: EffectComposer;
  private renderPass: RenderPass;
  private bloomRenderPass: RenderPass;
  private bloomPass: UnrealBloomPass;
  private bloomMixPass: ShaderPass;
  private fxaaPass: ShaderPass;
  private bloomLayer: THREE.Layers;
  private scene: THREE.Scene;
  private camera: THREE.Camera;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number
  ) {
    this.scene = scene;
    this.camera = camera;

    // Main render sees layer 0 (world) and layer 1 (bloom objects);
    // render() temporarily narrows this to layer 1 for the bloom pass.
    this.camera.layers.enable(0);
    this.camera.layers.enable(1);

    // === Selective Bloom Setup ===
    // Layer 1 is for bloom objects (player, enemies, bullets)
    this.bloomLayer = new THREE.Layers();
    this.bloomLayer.set(1);

    // Bloom pass configuration. Strength is overridden by main
    // (setBloomStrength(1.2)); radius 0.5 spreads the glow over the
    // mip chain instead of the old 0.1, which concentrated it into a
    // tight, mushy blob around bright cores.
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      1.4,    // strength (main overrides to 1.2)
      0.5,    // radius - wider, softer falloff
      0.21    // threshold - sharper highlights, less "blobby" glow
    );

    // Separate render pass for bloom (only renders layer 1)
    this.bloomRenderPass = new RenderPass(scene, camera);

    // Separate composer for bloom
    this.bloomComposer = new EffectComposer(renderer);
    this.bloomComposer.renderToScreen = false;
    this.bloomComposer.addPass(this.bloomRenderPass);
    this.bloomComposer.addPass(this.bloomPass);

    // === Main composer ===
    this.composer = new EffectComposer(renderer);

    // Render pass for main scene (layers 0+1)
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    // Add the extracted bloom glow to the main image
    const MixShader = {
      uniforms: {
        tDiffuse: { value: null }, // Automatically bound to main composer output
        tBloom: { value: null },   // Manually bound to bloom glow texture
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tBloom;
        varying vec2 vUv;
        void main() {
          vec4 color = texture2D(tDiffuse, vUv);
          vec4 bloomColor = texture2D(tBloom, vUv);
          vec3 rgb = color.rgb + bloomColor.rgb;
          // Vignette: darken toward the corners
          float dist = distance(vUv, vec2(0.5));
          rgb *= smoothstep(0.95, 0.45, dist) * 0.38 + 0.62;
          // Faint CRT scanlines
          float scan = sin(vUv.y * 1400.0) * 0.5 + 0.5;
          rgb *= 0.965 + scan * 0.035;
          gl_FragColor = vec4(rgb, color.a);
        }
      `
    };

    this.bloomMixPass = new ShaderPass(MixShader);
    this.bloomMixPass.material.depthTest = false;
    this.bloomMixPass.material.depthWrite = false;
    this.composer.addPass(this.bloomMixPass);

    // FXAA anti-aliasing, last, on the final composited image.
    // (EffectComposer marks the last enabled pass renderToScreen.)
    this.fxaaPass = new ShaderPass(FXAAShader);
    this.composer.addPass(this.fxaaPass);

    // Sync composer sizes/pixel ratio/FXAA resolution with the
    // renderer's current state.
    this.resize(width, height);
  }

  /**
   * Set bloom intensity (0 = no bloom, 2 = maximum)
   */
  setBloomStrength(strength: number): void {
    this.bloomPass.strength = THREE.MathUtils.clamp(strength, 0, 2);
  }

  resize(width: number, height: number): void {
    // The renderer may have changed DPR (window moved across monitors,
    // browser zoom); the composers cache their own pixel ratio, so
    // push the current one before resizing or the render targets stay
    // at the old resolution. Renderer.updateSize runs first (its
    // resize listener was registered before main's), so this reads
    // the already-updated ratio.
    const pixelRatio = this.composer.renderer.getPixelRatio();
    this.composer.setPixelRatio(pixelRatio);
    this.bloomComposer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomComposer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
    this.fxaaPass.material.uniforms['resolution'].value.set(
      1 / (width * pixelRatio),
      1 / (height * pixelRatio)
    );
  }

  render(): void {
    // Save original camera layers (0+1 for the main render)
    const originalLayers = this.camera.layers.mask;

    // Step 1: Render only layer 1 (bloom objects) to bloom buffer.
    // RenderPass clears its target, so no manual clear is needed.
    this.camera.layers.mask = this.bloomLayer.mask;
    this.bloomComposer.render();

    // Step 2: Restore camera layers before main render
    this.camera.layers.mask = originalLayers;

    // Step 3: Point the mix pass at the glow-only texture.
    // UnrealBloomPass composites the blurred mips into
    // renderTargetsHorizontal[0], then blends that additively over
    // its input (the layer-1 scene image) in readBuffer. Adding
    // readBuffer in the mix would re-add the layer-1 base image —
    // double-drawing anything also visible in the main pass — so
    // take the pre-blend glow texture instead. It's half resolution,
    // which is fine for a blur. (Private field, stable in the
    // pinned three 0.173; fall back to readBuffer if it vanishes.)
    const glowTexture = (
      this.bloomPass as unknown as {
        renderTargetsHorizontal?: THREE.WebGLRenderTarget[];
      }
    ).renderTargetsHorizontal?.[0]?.texture;
    this.bloomMixPass.uniforms['tBloom'].value =
      glowTexture ?? this.bloomComposer.readBuffer.texture;

    // Step 4: Render main scene (layers 0+1) + glow, then FXAA
    this.composer.render();
  }

  dispose(): void {
    this.bloomPass.dispose();
    this.bloomMixPass.dispose();
    this.fxaaPass.dispose();
    this.composer.dispose();
    this.bloomComposer.dispose();
  }
}
