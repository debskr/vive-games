import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sampleWaveHeight } from './world.js';

// 10-gate grand coastal archipelago circuit [x, z]
export const GATE_COORDS = [
  [-30,  106],
  [-62,   62],
  [-74,   12],
  [-52,  -46],
  [-54, -104],
  [-76, -158],
  [-130, -152],
  [-124,  -84],
  [-122,   22],
  [-94,  112]
];

// 8 optional risk-reward Solar Drift Buoys between gates [x, z]
export const BONUS_COORDS = [
  [-44,   80],
  [-70,   38],
  [-64,  -18],
  [-56,  -76],
  [-62, -132],
  [-104, -162],
  [-132, -118],
  [-110,   68]
];

export const GATE_WIDTH = 16.0;
export const GATE_TRIGGER_RADIUS = 10.2;

function mergePair(geoFactory, y, halfW) {
  const a = geoFactory();
  a.translate(-halfW, y, 0);
  const b = geoFactory();
  b.translate(halfW, y, 0);
  const merged = mergeGeometries([a, b], false);
  a.dispose();
  b.dispose();
  return merged;
}

export function createCourse(scene) {
  const buoyMat = new T.MeshStandardMaterial({ color: 0xe6eef6, roughness: 0.35, metalness: 0.2 });
  const bandMat = new T.MeshStandardMaterial({ color: 0xe3542d, roughness: 0.38, metalness: 0.12 });
  const pillarBaseMat = new T.MeshStandardMaterial({ color: 0x162b40, roughness: 0.4, metalness: 0.5 });

  // Merged paired geometries (cuts 60+ draw calls across 10 gates!)
  const halfW = GATE_WIDTH * 0.5;
  const pairFloatGeo = mergePair(() => new T.CylinderGeometry(1.15, 1.35, 1.5, 12), 0.2, halfW);
  const pairBandGeo = mergeGeometries([
    mergePair(() => new T.CylinderGeometry(1.42, 1.42, 0.45, 12), 0.45, halfW),
    mergePair(() => new T.CylinderGeometry(0.32, 0.36, 1.2, 10), 4.6, halfW)
  ], false);
  const pairMastGeo = mergePair(() => new T.CylinderGeometry(0.24, 0.38, 7.6, 10), 4.2, halfW);
  const beaconGeo = new T.OctahedronGeometry(0.68, 0);
  const archGeo = new T.TorusGeometry(halfW, 0.22, 8, 32, Math.PI);

  // Soft-fading volumetric sky shimmer for the active gate (no harsh flat top!)
  const beamGeo = new T.CylinderGeometry(0.45, 1.85, 34, 14, 1, true);
  beamGeo.translate(0, 17, 0);
  const activeBeamMat = new T.ShaderMaterial({
    uniforms: {
      uColor: { value: new T.Color(2.8, 1.8, 0.45) },
      uOpacity: { value: 0.26 }
    },
    vertexShader: /* glsl */ `
      varying float vHeight;
      varying vec3 vNormW;
      varying vec3 vPosW;
      void main() {
        vHeight = clamp(uv.y, 0.0, 1.0);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vPosW = wp.xyz;
        vNormW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vHeight;
      varying vec3 vNormW;
      varying vec3 vPosW;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vPosW);
        float edge = pow(abs(dot(normalize(vNormW), viewDir)), 1.55);
        float verticalFade = smoothstep(0.0, 0.14, vHeight) * pow(1.0 - vHeight, 2.2);
        float alpha = uOpacity * edge * verticalFade;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide
  });

  const activeBeam = new T.Mesh(beamGeo, activeBeamMat);
  activeBeam.visible = false;
  scene.add(activeBeam);

  const gates = GATE_COORDS.map(([x, z], idx) => {
    const next = GATE_COORDS[(idx + 1) % GATE_COORDS.length];
    const prev = idx === 0 ? [-24, 148] : GATE_COORDS[idx - 1];
    const dirX = next[0] - prev[0];
    const dirZ = next[1] - prev[1];
    const yaw = Math.atan2(dirX, dirZ);

    const group = new T.Group();
    group.position.set(x, 0, z);
    group.rotation.y = yaw;
    scene.add(group);

    const glowMat = new T.MeshBasicMaterial({ color: new T.Color(0.25, 1.7, 2.2) });
    group.add(
      new T.Mesh(pairFloatGeo, buoyMat),
      new T.Mesh(pairBandGeo, bandMat),
      new T.Mesh(pairMastGeo, pillarBaseMat)
    );

    const beacons = [-halfW, halfW].map(px => {
      const b = new T.Mesh(beaconGeo, glowMat);
      b.position.set(px, 8.4, 0);
      group.add(b);
      return b;
    });

    const arch = new T.Mesh(archGeo, glowMat);
    arch.position.y = 7.6;
    group.add(arch);

    return {
      index: idx,
      x,
      z,
      yaw,
      group,
      beacons,
      arch,
      glowMat,
      cleared: false,
      flash: 0
    };
  });

  // Bonus Solar Drift Buoys
  const bonusRingGeo = new T.TorusGeometry(1.65, 0.18, 8, 24);
  const bonusCoreGeo = new T.OctahedronGeometry(0.62, 0);
  const bonuses = BONUS_COORDS.map(([x, z], idx) => {
    const group = new T.Group();
    group.position.set(x, 0, z);
    scene.add(group);
    const ringMat = new T.MeshBasicMaterial({ color: new T.Color(0.35, 3.0, 3.8) });
    const coreMat = new T.MeshBasicMaterial({ color: new T.Color(4.2, 2.5, 0.45) });
    const ring = new T.Mesh(bonusRingGeo, ringMat);
    ring.position.y = 2.4;
    const core = new T.Mesh(bonusCoreGeo, coreMat);
    core.position.y = 2.4;
    const base = new T.Mesh(new T.CylinderGeometry(0.7, 0.9, 0.8, 10), buoyMat);
    base.position.y = 0.1;
    group.add(base, ring, core);
    return { index: idx, x, z, group, ring, core, collected: false };
  });

  // Victory Flare Fireworks (instanced)
  const FLARE_N = 90;
  const flareGeo = new T.SphereGeometry(0.35, 6, 6);
  const flareMat = new T.MeshBasicMaterial({ color: 0xffffff });
  const flareInst = new T.InstancedMesh(flareGeo, flareMat, FLARE_N);
  flareInst.frustumCulled = false;
  scene.add(flareInst);
  const flares = Array.from({ length: FLARE_N }, () => ({
    x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1
  }));
  const fDummy = new T.Object3D();
  const fColor = new T.Color();
  const flarePalette = [0xffcf56, 0x5eeeff, 0xff764a, 0xfff5c2];

  function clearFlares() {
    for (let i = 0; i < FLARE_N; i++) {
      flares[i].life = 0;
      fDummy.position.set(0, -100, 0);
      fDummy.scale.setScalar(0.001);
      fDummy.updateMatrix();
      flareInst.setMatrixAt(i, fDummy.matrix);
    }
    flareInst.instanceMatrix.needsUpdate = true;
  }
  clearFlares();

  function triggerVictoryFlares(originX, originZ) {
    for (let i = 0; i < FLARE_N; i++) {
      const f = flares[i];
      const burst = i % 3;
      const a = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.15) * Math.PI * 0.75;
      const spd = 8 + Math.random() * 18;
      f.x = originX + (burst - 1) * 14;
      f.y = 14 + burst * 5;
      f.z = originZ + (burst - 1) * 8;
      f.vx = Math.cos(a) * Math.cos(elev) * spd;
      f.vy = Math.sin(elev) * spd + 10;
      f.vz = Math.sin(a) * Math.cos(elev) * spd;
      f.maxLife = 1.6 + Math.random() * 1.1;
      f.life = f.maxLife;
      fColor.setHex(flarePalette[i % flarePalette.length]).multiplyScalar(2.6);
      flareInst.setColorAt(i, fColor);
    }
    if (flareInst.instanceColor) flareInst.instanceColor.needsUpdate = true;
  }

  let activeIndex = 0;

  function reset() {
    activeIndex = 0;
    for (const g of gates) {
      g.cleared = false;
      g.flash = 0;
    }
    for (const b of bonuses) {
      b.collected = false;
      b.group.visible = true;
    }
    clearFlares();
  }
  reset();

  function getNextGate() {
    return activeIndex < gates.length ? gates[activeIndex] : null;
  }

  function checkGate(bx, bz) {
    const g = getNextGate();
    if (!g) return null;
    if (Math.hypot(bx - g.x, bz - g.z) < GATE_TRIGGER_RADIUS) {
      g.cleared = true;
      g.flash = 1.0;
      activeIndex++;
      return {
        gate: g,
        clearedCount: activeIndex,
        total: gates.length,
        isFinal: activeIndex === gates.length
      };
    }
    return null;
  }

  function checkBonuses(bx, bz) {
    for (const b of bonuses) {
      if (!b.collected && Math.hypot(bx - b.x, bz - b.z) < 5.0) {
        b.collected = true;
        b.group.visible = false;
        return b;
      }
    }
    return null;
  }

  const colActive = new T.Color(4.5, 2.35, 0.35);
  const colNext = new T.Color(0.3, 2.3, 3.0);
  const colCleared = new T.Color(0.28, 1.35, 0.65);
  const colIdle = new T.Color(0.32, 0.68, 0.95);
  const colFlash = new T.Color(5.2, 5.0, 3.6);

  function update(time, dt) {
    for (const g of gates) {
      const waveY = sampleWaveHeight(g.x, g.z, time, 1).y;
      g.group.position.y = waveY;
      g.group.rotation.z = Math.sin(time * 1.45 + g.index) * 0.045;
      g.group.rotation.x = Math.cos(time * 1.15 + g.index * 0.7) * 0.035;

      const isActive = g.index === activeIndex;
      const isNext = g.index === activeIndex + 1;
      if (g.flash > 0) g.flash = Math.max(0, g.flash - dt * 2.2);

      if (g.flash > 0) {
        g.glowMat.color.copy(colCleared).lerp(colFlash, g.flash);
      } else if (isActive) {
        const pulse = 0.88 + 0.22 * Math.sin(time * 6.0);
        g.glowMat.color.copy(colActive).multiplyScalar(pulse);
      } else if (isNext) {
        g.glowMat.color.copy(colNext);
      } else if (g.cleared) {
        g.glowMat.color.copy(colCleared);
      } else {
        g.glowMat.color.copy(colIdle);
      }

      if (isActive) {
        activeBeam.visible = true;
        activeBeam.position.set(g.x, waveY + 13.5, g.z);
        activeBeam.rotation.y = time * 1.1;
        activeBeamMat.uniforms.uOpacity.value = 0.22 + 0.08 * Math.sin(time * 4.2);
      }
      for (const b of g.beacons) {
        b.rotation.y = time * (isActive ? 3.2 : 1.3) + g.index;
      }
    }
    if (activeIndex >= gates.length) activeBeam.visible = false;

    for (const b of bonuses) {
      if (b.collected) continue;
      const waveY = sampleWaveHeight(b.x, b.z, time, 1).y;
      b.group.position.y = waveY;
      b.ring.rotation.y = time * 2.2 + b.index;
      b.core.rotation.y = -time * 3.1 + b.index;
      b.core.position.y = 2.4 + Math.sin(time * 3.4 + b.index) * 0.28;
    }

    // Step victory flares
    let anyFlare = false;
    for (let i = 0; i < FLARE_N; i++) {
      const f = flares[i];
      if (f.life <= 0) continue;
      anyFlare = true;
      f.life -= dt;
      if (f.life <= 0) {
        fDummy.position.set(0, -100, 0);
        fDummy.scale.setScalar(0.001);
      } else {
        f.vy -= 9.8 * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.z += f.vz * dt;
        const sc = Math.max(0.05, (f.life / f.maxLife) * 1.4);
        fDummy.position.set(f.x, f.y, f.z);
        fDummy.scale.setScalar(sc);
      }
      fDummy.updateMatrix();
      flareInst.setMatrixAt(i, fDummy.matrix);
    }
    if (anyFlare) flareInst.instanceMatrix.needsUpdate = true;
  }

  return {
    gates,
    bonuses,
    reset,
    update,
    checkGate,
    checkBonuses,
    triggerVictoryFlares,
    getNextGate,
    get clearedCount() { return activeIndex; },
    get totalGates() { return gates.length; }
  };
}
