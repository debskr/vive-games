import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const ImpactShader = {
  uniforms: {
    tDiffuse: { value: null },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uShockProgress: { value: 1.0 },
    uShockStrength: { value: 0.0 },
    uChromatic: { value: 0.0 },
    uWashColor: { value: new THREE.Color(1.0, 0.55, 0.18) },
    uWashStrength: { value: 0.0 },
    uSpeedVignette: { value: 0.18 },
    uAspect: { value: 16 / 9 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uCenter;
    uniform float uShockProgress;
    uniform float uShockStrength;
    uniform float uChromatic;
    uniform vec3 uWashColor;
    uniform float uWashStrength;
    uniform float uSpeedVignette;
    uniform float uAspect;
    varying vec2 vUv;

    void main() {
      vec2 uv = vUv;

      // Dormant fast path except subtle cinematic speed vignette
      vec2 centered = (uv - 0.5) * vec2(uAspect, 1.0);
      float vigDist = length(centered);

      if (uShockStrength > 0.001) {
        vec2 delta = (uv - uCenter) * vec2(uAspect, 1.0);
        float dist = length(delta);
        float ring = exp(-pow((dist - uShockProgress * 1.15) * 9.5, 2.0));
        vec2 dir = delta / max(0.0001, dist);
        uv -= (dir / vec2(uAspect, 1.0)) * ring * uShockStrength * 0.022;
      }

      vec3 col;
      if (uChromatic > 0.0005) {
        vec2 caOffset = (uv - 0.5) * uChromatic * 0.014;
        float r = texture2D(tDiffuse, clamp(uv + caOffset, 0.001, 0.999)).r;
        float g = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).g;
        float b = texture2D(tDiffuse, clamp(uv - caOffset, 0.001, 0.999)).b;
        col = vec3(r, g, b);
      } else {
        col = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
      }

      // Subtle warm cinematic framing vignette
      float vignette = smoothstep(0.68, 1.38, vigDist) * uSpeedVignette;
      col *= (1.0 - vignette * 0.42);

      // Brief optical impact flash tint
      if (uWashStrength > 0.001) {
        col = mix(col, col + uWashColor * 0.52, uWashStrength);
      }

      gl_FragColor = vec4(max(vec3(0.0), col), 1.0);
    }
  `,
};

export class ImpactPostPass {
  readonly pass: ShaderPass;

  private shockAge = 1;
  private shockDuration = 0.45;
  private shockPeak = 0;
  private chromatic = 0;
  private wash = 0;
  private reducedMotion = false;

  constructor() {
    this.pass = new ShaderPass(ImpactShader);
  }

  setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.reset();
    }
  }

  setAspect(aspect: number): void {
    this.pass.uniforms.uAspect.value = Math.max(0.5, aspect);
  }

  reset(): void {
    this.shockAge = 1;
    this.shockPeak = 0;
    this.chromatic = 0;
    this.wash = 0;
    this.pass.uniforms.uShockStrength.value = 0;
    this.pass.uniforms.uChromatic.value = 0;
    this.pass.uniforms.uWashStrength.value = 0;
  }

  triggerImpact(
    screenX: number,
    screenY: number,
    strength = 1.0,
    washHex = 0xff8c33,
  ): void {
    if (this.reducedMotion) return;
    this.pass.uniforms.uCenter.value.set(
      Math.max(0.1, Math.min(0.9, screenX)),
      Math.max(0.1, Math.min(0.9, screenY)),
    );
    this.shockAge = 0;
    this.shockDuration = 0.42;
    this.shockPeak = Math.min(1.3, strength);
    this.chromatic = Math.min(1.2, this.chromatic + strength * 0.72);
    this.wash = Math.min(0.55, this.wash + strength * 0.24);
    (this.pass.uniforms.uWashColor.value as THREE.Color).setHex(washHex);
  }

  update(dt: number, whipEnergy: number): void {
    if (this.shockAge < 1) {
      this.shockAge = Math.min(1, this.shockAge + dt / this.shockDuration);
      const env = (1 - this.shockAge) * (1 - this.shockAge);
      this.pass.uniforms.uShockProgress.value = this.shockAge;
      this.pass.uniforms.uShockStrength.value = this.shockPeak * env;
    } else {
      this.pass.uniforms.uShockStrength.value = 0;
    }

    this.chromatic *= Math.exp(-dt * 7.5);
    if (this.chromatic < 0.002) this.chromatic = 0;
    this.pass.uniforms.uChromatic.value = this.chromatic;

    this.wash *= Math.exp(-dt * 8.5);
    if (this.wash < 0.002) this.wash = 0;
    this.pass.uniforms.uWashStrength.value = this.wash;

    const targetVig = this.reducedMotion ? 0.14 : 0.16 + Math.min(0.32, whipEnergy * 0.22);
    this.pass.uniforms.uSpeedVignette.value = targetVig;
  }
}
