import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Game } from './game';

const VERTEX = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/**
 * Ports of the two Unity image effects the game uses: MotionBlur and NoiseEffect.
 */
export class Effects {
  motionBlur: { enabled: boolean; amount: number } = { enabled: false, amount: 0.8 };
  noise: {
    enabled: boolean;
    grain?: THREE.Texture;
    scratch?: THREE.Texture;
    params?: Record<string, number>;
  } = { enabled: false };

  private scene: THREE.WebGLRenderTarget;
  private accum: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private accumReady = false;
  private blurQuad: FullScreenQuad;
  private noiseQuad: FullScreenQuad;
  private copyQuad: FullScreenQuad;
  private scratchTimeLeft = 0;
  private scratchX = 0;
  private scratchY = 0;

  constructor(private game: Game) {
    const rt = () => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.scene = rt();
    this.accum = [rt(), rt()];
    this.blurQuad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { tSource: { value: null }, tAccum: { value: null }, accumOrig: { value: 0.2 } },
        vertexShader: VERTEX,
        fragmentShader: `uniform sampler2D tSource; uniform sampler2D tAccum; uniform float accumOrig; varying vec2 vUv;
          void main() { gl_FragColor = vec4(mix(texture2D(tAccum, vUv).rgb, texture2D(tSource, vUv).rgb, accumOrig), 1.0); }`,
      }),
    );
    this.noiseQuad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: null },
          tGrain: { value: null },
          tScratch: { value: null },
          grainOffsetScale: { value: new THREE.Vector4() },
          scratchOffsetScale: { value: new THREE.Vector4() },
          intensity: { value: new THREE.Vector2() },
        },
        vertexShader: VERTEX,
        fragmentShader: `uniform sampler2D tDiffuse; uniform sampler2D tGrain; uniform sampler2D tScratch;
          uniform vec4 grainOffsetScale; uniform vec4 scratchOffsetScale; uniform vec2 intensity; varying vec2 vUv;
          void main() {
            vec4 col = texture2D(tDiffuse, vUv);
            vec3 grain = texture2D(tGrain, vUv * grainOffsetScale.zw + grainOffsetScale.xy).rgb * 2.0 - 1.0;
            col.rgb += grain * intensity.x;
            vec3 scratch = texture2D(tScratch, vUv * scratchOffsetScale.zw + scratchOffsetScale.xy).rgb * 2.0 - 1.0;
            col.rgb += scratch * intensity.y;
            gl_FragColor = col;
          }`,
      }),
    );
    this.copyQuad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: null } },
        vertexShader: VERTEX,
        fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; void main() { gl_FragColor = texture2D(tDiffuse, vUv); }`,
      }),
    );
  }

  reset(): void {
    this.motionBlur.enabled = false;
    this.noise.enabled = false;
    this.accumReady = false;
  }

  resize(width: number, height: number): void {
    const pr = this.game.renderer.getPixelRatio();
    for (const rt of [this.scene, ...this.accum]) rt.setSize(width * pr, height * pr);
    this.accumReady = false;
  }

  render(camera: THREE.Camera, dt: number): void {
    const r = this.game.renderer;
    if (!this.motionBlur.enabled && !this.noise.enabled) {
      r.setRenderTarget(null);
      r.render(this.game.scene, camera);
      return;
    }
    r.setRenderTarget(this.scene);
    r.render(this.game.scene, camera);
    let result = this.scene.texture;

    if (this.motionBlur.enabled) {
      const [prev, next] = this.accum;
      const m = this.blurQuad.material as THREE.ShaderMaterial;
      m.uniforms.tSource.value = this.scene.texture;
      m.uniforms.tAccum.value = this.accumReady ? prev.texture : this.scene.texture;
      m.uniforms.accumOrig.value = 1 - Math.min(0.92, Math.max(0, this.motionBlur.amount));
      r.setRenderTarget(next);
      this.blurQuad.render(r);
      this.accum.reverse();
      this.accumReady = true;
      result = next.texture;
    }

    if (this.noise.enabled && this.noise.grain && this.noise.params) {
      const p = this.noise.params;
      if (this.scratchTimeLeft <= 0) {
        this.scratchTimeLeft = (Math.random() * 2) / p.scratchFPS;
        this.scratchX = Math.random();
        this.scratchY = Math.random();
      }
      this.scratchTimeLeft -= dt;
      const grain = this.noise.grain.image as { width: number; height: number } | undefined;
      const scratch = (this.noise.scratch ?? this.noise.grain).image as { width: number; height: number } | undefined;
      if (grain?.width && scratch?.width) {
        const m = this.noiseQuad.material as THREE.ShaderMaterial;
        const w = this.game.width;
        const h = this.game.height;
        const grainScale = 1 / p.grainSize;
        m.uniforms.tDiffuse.value = result;
        m.uniforms.tGrain.value = this.noise.grain;
        m.uniforms.tScratch.value = this.noise.scratch ?? this.noise.grain;
        m.uniforms.grainOffsetScale.value.set(Math.random(), Math.random(), (w / grain.width) * grainScale, (h / grain.height) * grainScale);
        m.uniforms.scratchOffsetScale.value.set(
          this.scratchX + Math.random() * p.scratchJitter,
          this.scratchY + Math.random() * p.scratchJitter,
          w / scratch.width,
          h / scratch.height,
        );
        m.uniforms.intensity.value.set(
          p.grainIntensityMin + Math.random() * (p.grainIntensityMax - p.grainIntensityMin),
          p.scratchIntensityMin + Math.random() * (p.scratchIntensityMax - p.scratchIntensityMin),
        );
        r.setRenderTarget(null);
        this.noiseQuad.render(r);
        return;
      }
    }
    (this.copyQuad.material as THREE.ShaderMaterial).uniforms.tDiffuse.value = result;
    r.setRenderTarget(null);
    this.copyQuad.render(r);
  }
}
