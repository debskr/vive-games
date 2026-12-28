import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Shared world bounds [minX, minZ, maxX, maxZ] in metres (Y up, ocean to -X, land to +X).
export const BOUNDS = [-250, -330, 110, 250];

// Offshore volcanic sea stacks: [x, z, radius, height]
export const STACKS = [
  [-52,  92,  8.5, 11.5],
  [-92,  54, 11.0, 16.5],
  [-48,  -8,  7.5, 10.0],
  [-124, -22, 13.5, 22.0],
  [-86, -88, 10.0, 15.0],
  [-152, -118, 12.5, 19.0],
  [-110, -184, 10.5, 15.5],
  [-156,  24,  9.0, 13.0],
  [-68, 154,  8.5, 12.5]
];

export const LIGHTHOUSE_POS = new T.Vector3(-12, 0, -172);

// Smooth coastal shoreline X(z): golden cove in south/mid, rocky headland at z ≈ -172
export function shoreX(z) {
  return (
    14
    + 6.5 * Math.sin(z * 0.022 + 0.4)
    + 3.2 * Math.sin(z * 0.058)
    - 44 * Math.exp(-(((z + 172) / 52) ** 2))
    - 16 * Math.exp(-(((z - 196) / 48) ** 2))
  );
}

// Shared coastline SDF for BOTH pacific.js water/foam and terrain/boat collisions.
export function coastline(x, z) {
  const beach = shoreX(z) - x;
  let distance = beach;
  const headland = Math.exp(-(((z + 172) / 68) ** 2));
  const southPoint = Math.exp(-(((z - 196) / 62) ** 2));
  let rock = Math.min(1, Math.max(headland * 0.96, southPoint * 0.85, T.MathUtils.smoothstep(-z, 90, 175) * 0.72));
  const slope = 0.08 + 0.24 * rock;
  let bed = -beach * (slope + 0.0009 * Math.max(0, beach));

  for (const [cx, cz, r] of STACKS) {
    const d = Math.hypot(x - cx, z - cz) - r;
    const blend = Math.max(0, 9 - Math.abs(distance - d));
    distance = Math.min(distance, d) - (blend * blend) / 36;
    rock = Math.max(rock, 1 - T.MathUtils.smoothstep(d, 3, 25));
    bed = Math.max(bed, -0.52 * d);
  }
  return { distance, bed, rock };
}

// Gradient of coastline distance pointing seaward (+water)
export function coastNormal(x, z) {
  const eps = 0.8;
  const gx = coastline(x + eps, z).distance - coastline(x - eps, z).distance;
  const gz = coastline(x, z + eps).distance - coastline(x, z - eps).distance;
  const len = Math.hypot(gx, gz) || 1;
  return { x: gx / len, z: gz / len };
}

// --- Exact CPU mirror of pacific-water.js Gerstner swells for boat buoyancy ---
const TAU = Math.PI * 2;
const SWELLS = [
  [0.92,  0.39, 97.0, 0.68,  0.24, 0.95, 0.4],
  [0.985, 0.17, 61.3, 0.46,  0.26, 1.02, 2.1],
  [0.98, -0.19, 37.7, 0.28,  0.26, 1.08, 4.3],
  [0.95,  0.31, 22.9, 0.19,  0.28, 1.14, 1.3],
  [0.87, -0.49, 13.7, 0.105, 0.24, 1.20, 3.7],
  [0.94,  0.34,  8.3, 0.058, 0.20, 1.28, 5.2]
].map(([rx, rz, len, height, steep, rate, offset]) => {
  const n = Math.hypot(rx, rz);
  const k = TAU / len;
  return { dx: rx / n, dz: rz / n, k, height, steep, omega: Math.sqrt(9.81 * k) * rate, offset };
});

function fract(v) { return v - Math.floor(v); }
function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
function band(a, b, c, d, x) { return smoothstep(a, b, x) * (1 - smoothstep(c, d, x)); }

function hashCoast(px, pz) {
  let hx = fract(px * 127.1);
  let hz = fract(pz * 311.7);
  const dotVal = hx * (hx + 34.53) + hz * (hz + 34.53);
  hx += dotVal;
  hz += dotVal;
  return fract(hx * hz);
}
function noiseCoast(px, pz) {
  const ix = Math.floor(px), iz = Math.floor(pz);
  const fx = px - ix, fz = pz - iz;
  const wx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const wz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hashCoast(ix, iz);
  const b = hashCoast(ix + 1, iz);
  const c = hashCoast(ix, iz + 1);
  const d = hashCoast(ix + 1, iz + 1);
  return (a + (b - a) * wx) + ((c + (d - c) * wx) - (a + (b - a) * wx)) * wz;
}

export function sampleWaveHeight(x, z, time, amplitude = 1) {
  const { distance: r, bed, rock } = coastline(x, z);
  const shoal = band(4, 20, 30, 74, r) * (1 - rock * 0.45);
  const gain = (0.16 + 0.84 * smoothstep(-2, 14, r)) * smoothstep(-5.5, 4.5, r) * (1 + 0.28 * shoal) * amplitude;
  const warp = (noiseCoast(x * 0.0085 + 1.7, z * 0.0085 + 4.3) - 0.5) * 1.785;
  let y = 0;
  let crest = 0;
  for (let i = 0; i < SWELLS.length; i++) {
    const s = SWELLS[i];
    const phase = s.k * (s.dx * x + s.dz * z) - time * s.omega + s.offset + warp;
    const sv = Math.sin(phase);
    y += s.height * gain * sv;
    if (sv > 0) crest += sv * s.height;
  }
  const zone = band(2, 14, 32, 66, r);
  const bend = (noiseCoast(x * 0.016, z * 0.016) - 0.5) * 8.5;
  const ridge = Math.pow(0.5 + 0.5 * Math.sin((r + bend) * 0.24 + time * 1.55), 2.8);
  const surge = 0.5 + 0.5 * Math.sin(time * 0.88 + z * 0.032 + bend * 0.35);
  y += amplitude * (ridge * 0.38 * zone + surge * 0.20 * band(-8, 0, 0, 14, r) * (1 - rock * 0.75));
  const shallowFloor = Math.max(y, bed + 0.32);
  y = y + (shallowFloor - y) * smoothstep(0.6, 4.5, r);
  return { y, crest: Math.min(1, crest / 1.35 + ridge * zone * 0.5), distance: r, bed };
}

// Compute wave height + surface slopes (dh/dx, dh/dz) for authentic pitching and rolling
export function sampleWave(x, z, time, amplitude = 1) {
  const eps = 1.6;
  const c = sampleWaveHeight(x, z, time, amplitude);
  const hx = sampleWaveHeight(x + eps, z, time, amplitude).y;
  const hz = sampleWaveHeight(x, z + eps, time, amplitude).y;
  return {
    y: c.y,
    crest: c.crest,
    distance: c.distance,
    bed: c.bed,
    slopeX: (hx - c.y) / eps,
    slopeZ: (hz - c.y) / eps
  };
}

// --- Procedural 3D Coastline, Cliffs, Sea Stacks, Lighthouse, Pier, Trees & Gulls ---
export function buildWorld(scene, lightweight) {
  let seed = 7391;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  // 1. Coastal terrain (sand cove + dramatic Big Sur headland cliffs)
  const terrainGeo = new T.PlaneGeometry(1, 1, lightweight ? 64 : 112, lightweight ? 190 : 340);
  const pos = terrainGeo.attributes.position;
  const colors = [];
  const cWet = new T.Color(0x8e6b54);
  const cSand = new T.Color(0xebd6a6);
  const cGrass = new T.Color(0x4c623d);
  const cCliff = new T.Color(0x4a403a);
  const tmpColor = new T.Color();

  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + 0.5; // 0 -> 1 inland
    const z = -340 + (pos.getY(i) + 0.5) * 620;
    const d = 340 * u * u - 14;
    const x = shoreX(z) + d;
    const { bed, rock } = coastline(x, z);
    const hills = T.MathUtils.smoothstep(d, 7, 92);
    const headlandBump = Math.exp(-(((z + 172) / 48) ** 2)) * T.MathUtils.smoothstep(d, 4, 42) * 14;
    const y = bed
      + headlandBump
      + hills * (16 + 15 * Math.sin(0.044 * z + 0.022 * x) + 10 * Math.sin(x * 0.062 - z * 0.068) + 6 * rand())
      + T.MathUtils.smoothstep(d, 0, 9) * (0.04 * rand() + 0.025 * Math.sin(z * 0.4 + d * 0.8));
    pos.setXYZ(i, x, y, z);

    tmpColor.copy(cWet).lerp(cSand, T.MathUtils.smoothstep(d, 0.8, 6.5));
    tmpColor.lerp(cCliff, T.MathUtils.smoothstep(y, 2.2, 8.5) * (0.55 + 0.45 * rock));
    tmpColor.lerp(cGrass, T.MathUtils.smoothstep(y, 7.0, 20.0) * (0.58 + 0.25 * rand()) * (1 - 0.35 * rock));
    tmpColor.multiplyScalar(0.93 + rand() * 0.12);
    colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
  }
  terrainGeo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const sandMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0.02 });
  sandMat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 terrainPoint;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nterrainPoint = position;'
    );
    shader.fragmentShader = 'varying vec3 terrainPoint;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `#include <color_fragment>
      vec2 xy = terrainPoint.xz;
      float grain = fract(52.982 * fract(dot(floor(xy * 42.), vec2(.06711, .00584))));
      float shelves = sin(8.5 * xy.x + 2.0 * sin(xy.y * .65) + .4 * sin(2.2 * xy.y));
      float w = 1. - smoothstep(22., 95., distance(terrainPoint, cameraPosition));
      diffuseColor.rgb *= 1. + w * ((grain - .5) * .20 + shelves * .045);`
    );
  };
  const terrain = new T.Mesh(terrainGeo, sandMat);
  terrain.receiveShadow = true;
  scene.add(terrain);

  // 2. Stratified Volcanic Sea Stacks (merged into a single draw call!)
  const rockMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, flatShading: true });
  const rockGeos = [];
  function addOutcrop(cx, cz, r, height) {
    const geo = new T.IcosahedronGeometry(1, lightweight ? 4 : 6);
    const p = geo.attributes.position;
    const vals = [];
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const ridge = 0.068 * Math.sin(9 * vx + 4 * vz + cx) * Math.cos(8 * vz + 3 * vy)
        + 0.036 * Math.cos(19 * vz - 14 * vy + 3 * vx);
      const taper = 1 - 0.22 * vy + ridge;
      const h = height * (vy * (0.94 + ridge) + 0.14 * vx + 0.08 * vz + 0.05 * Math.sin(vx * 11 + vz * 9));
      p.setXYZ(i, cx + r * (vx * taper + vy * 0.07), h - 1.0, cz + r * vz * taper);
      tmpColor.setHex(0x363034).lerp(new T.Color(0x987b65), T.MathUtils.smoothstep(h, 0.3, height * 0.88));
      tmpColor.multiplyScalar(0.90 + ridge * 2.1 + 0.16 * Math.sin(h * 5.5 + vz * 7.0));
      vals.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
    geo.setAttribute('color', new T.Float32BufferAttribute(vals, 3));
    geo.computeVertexNormals();
    rockGeos.push(geo);
  }
  for (const [x, z, r, h] of STACKS) {
    addOutcrop(x, z, r, h);
    addOutcrop(x + r * 0.72, z + r * 0.36, r * 0.38, h * 0.44);
    addOutcrop(x - r * 0.62, z - r * 0.48, r * 0.30, h * 0.32);
  }
  const mergedRocks = mergeGeometries(rockGeos, false);
  rockGeos.forEach(g => g.dispose());
  const rockMesh = new T.Mesh(mergedRocks, rockMat);
  rockMesh.castShadow = !lightweight;
  rockMesh.receiveShadow = true;
  scene.add(rockMesh);

  // 3. Headland Lighthouse with soft volumetric rotating beams
  const lhBaseY = 17.5;
  LIGHTHOUSE_POS.set(shoreX(-172) + 22, lhBaseY, -172);
  const lighthouse = new T.Group();
  lighthouse.position.copy(LIGHTHOUSE_POS);
  scene.add(lighthouse);

  const plinth = new T.Mesh(
    new T.CylinderGeometry(5.2, 6.6, 5.5, 12),
    new T.MeshStandardMaterial({ color: 0x5c534c, roughness: 0.9 })
  );
  plinth.position.y = -1.2;
  lighthouse.add(plinth);

  const whitePaint = new T.MeshStandardMaterial({ color: 0xf4eee4, roughness: 0.45 });
  const redPaint = new T.MeshStandardMaterial({ color: 0xc9352b, roughness: 0.42 });
  const darkIron = new T.MeshStandardMaterial({ color: 0x1c2733, roughness: 0.35, metalness: 0.65 });
  const bands = [
    [3.8, 4.3, 4.5, 2.25, whitePaint],
    [3.35, 3.8, 4.2, 6.6, redPaint],
    [2.95, 3.35, 4.2, 10.8, whitePaint],
    [2.6, 2.95, 4.0, 14.9, redPaint],
    [2.35, 2.6, 3.0, 18.4, whitePaint]
  ];
  for (const [rt, rb, h, y, mat] of bands) {
    const seg = new T.Mesh(new T.CylinderGeometry(rt, rb, h, 20), mat);
    seg.position.y = y;
    lighthouse.add(seg);
  }
  const gallery = new T.Mesh(new T.CylinderGeometry(3.2, 2.6, 0.7, 20), darkIron);
  gallery.position.y = 20.1;
  lighthouse.add(gallery);

  const lanternGlass = new T.Mesh(
    new T.CylinderGeometry(1.9, 1.9, 2.8, 16),
    new T.MeshBasicMaterial({ color: new T.Color(4.5, 3.2, 1.4) })
  );
  lanternGlass.position.y = 21.8;
  lighthouse.add(lanternGlass);

  const cap = new T.Mesh(new T.ConeGeometry(2.55, 2.2, 16), redPaint);
  cap.position.y = 24.2;
  lighthouse.add(cap);

  const beamRig = new T.Group();
  beamRig.position.y = 21.8;
  lighthouse.add(beamRig);
  const beamMat = new T.ShaderMaterial({
    uniforms: {
      uColor: { value: new T.Color(2.6, 2.0, 1.05) },
      uOpacity: { value: 0.24 }
    },
    vertexShader: /* glsl */ `
      varying float vAlong;
      varying vec3 vNormW;
      varying vec3 vPosW;
      void main() {
        vAlong = clamp(1.0 - uv.y, 0.0, 1.0);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vPosW = wp.xyz;
        vNormW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlong;
      varying vec3 vNormW;
      varying vec3 vPosW;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vPosW);
        float edge = pow(abs(dot(normalize(vNormW), viewDir)), 1.65);
        float lengthFade = smoothstep(0.0, 0.08, vAlong) * pow(1.0 - vAlong, 1.9);
        float alpha = uOpacity * edge * lengthFade;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide
  });
  const coneGeo = new T.CylinderGeometry(1.1, 11.5, 78, 18, 1, true);
  coneGeo.translate(0, -39, 0);
  coneGeo.rotateX(Math.PI / 2 - 0.06);
  const beamA = new T.Mesh(coneGeo, beamMat);
  const beamB = new T.Mesh(coneGeo, beamMat);
  beamB.rotation.y = Math.PI;
  beamRig.add(beamA, beamB);

  // 4. Wooden Cove Pier near starting beach (z ≈ 126, merged into 1 wood draw call!)
  const pierGroup = new T.Group();
  const pierZ = 126;
  const pierStart = shoreX(pierZ) + 6;
  const woodMat = new T.MeshStandardMaterial({ color: 0x6e4e34, roughness: 0.85 });
  const woodGeos = [];
  const deckGeo = new T.BoxGeometry(28, 0.45, 4.4);
  deckGeo.translate(pierStart - 13, 2.4, pierZ);
  woodGeos.push(deckGeo);
  for (let i = 0; i < 6; i++) {
    const px = pierStart - 2 - i * 4.6;
    for (const side of [-1.8, 1.8]) {
      const postGeo = new T.CylinderGeometry(0.24, 0.28, 6.2, 8);
      postGeo.translate(px, 0.2, pierZ + side);
      woodGeos.push(postGeo);
    }
  }
  const mergedPier = mergeGeometries(woodGeos, false);
  woodGeos.forEach(g => g.dispose());
  pierGroup.add(new T.Mesh(mergedPier, woodMat));
  const lampOrb = new T.Mesh(
    new T.SphereGeometry(0.32, 10, 10),
    new T.MeshBasicMaterial({ color: new T.Color(3.6, 2.2, 0.9) })
  );
  lampOrb.position.set(pierStart - 26.2, 4.3, pierZ);
  const lampPole = new T.Mesh(new T.CylinderGeometry(0.08, 0.1, 2.0, 8), darkIron);
  lampPole.position.set(pierStart - 26.2, 3.3, pierZ);
  pierGroup.add(lampPole, lampOrb);
  scene.add(pierGroup);

  // 5. Instanced Coastal Cypress / Pine Trees along the cliff ridge (2 draw calls total!)
  const treePositions = [];
  for (let i = 0; i < (lightweight ? 48 : 88); i++) {
    const z = -250 + rand() * 440;
    const d = 24 + rand() * 88;
    const x = shoreX(z) + d;
    if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 16) continue;
    const { bed } = coastline(x, z);
    const hills = T.MathUtils.smoothstep(d, 7, 92);
    const headlandBump = Math.exp(-(((z + 172) / 48) ** 2)) * T.MathUtils.smoothstep(d, 4, 42) * 14;
    const y = bed + headlandBump + hills * (16 + 15 * Math.sin(0.044 * z + 0.022 * x) + 10 * Math.sin(x * 0.062 - z * 0.068));
    if (y < 4.5) continue;
    treePositions.push({ x, y: y - 0.6, z, s: 0.75 + rand() * 1.15, rot: rand() * TAU });
  }
  const trunkInst = new T.InstancedMesh(
    new T.CylinderGeometry(0.18, 0.34, 3.8, 6),
    new T.MeshStandardMaterial({ color: 0x4c3627, roughness: 0.9 }),
    treePositions.length
  );
  const canopyInst = new T.InstancedMesh(
    new T.ConeGeometry(2.1, 6.2, 7),
    new T.MeshStandardMaterial({ color: 0x26412a, roughness: 0.85, flatShading: true }),
    treePositions.length
  );
  const dummy = new T.Object3D();
  treePositions.forEach((t, idx) => {
    dummy.position.set(t.x, t.y + 1.8 * t.s, t.z);
    dummy.rotation.set(0, t.rot, 0);
    dummy.scale.set(t.s, t.s, t.s);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(t.x, t.y + 5.2 * t.s, t.z);
    dummy.scale.set(t.s * 1.05, t.s * 1.1, t.s * 1.05);
    dummy.updateMatrix();
    canopyInst.setMatrixAt(idx, dummy.matrix);
  });
  scene.add(trunkInst, canopyInst);

  // 6. Articulated Soaring Coastal Gulls (gliding and flapping above the bay)
  const gullMat = new T.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.55 });
  const wingGeo = new T.BoxGeometry(0.95, 0.05, 0.28);
  wingGeo.translate(0.47, 0, 0);
  const gulls = [];
  const gullAnchors = [
    [-52, 24, 92, 22, 0.34],
    [-92, 30, 54, 28, -0.28],
    [-86, 26, -88, 25, 0.31],
    [-124, 35, -22, 32, -0.24],
    [-30, 38, -170, 26, 0.29],
    [-60, 21, 18, 30, -0.32],
    [-112, 28, -155, 24, 0.27]
  ];
  for (let i = 0; i < gullAnchors.length; i++) {
    const [cx, cy, cz, rad, spd] = gullAnchors[i];
    const g = new T.Group();
    const body = new T.Mesh(new T.ConeGeometry(0.14, 0.85, 5), gullMat);
    body.rotation.x = Math.PI / 2;
    const leftWing = new T.Mesh(wingGeo, gullMat);
    const rightWing = new T.Mesh(wingGeo, gullMat);
    rightWing.scale.x = -1;
    g.add(body, leftWing, rightWing);
    scene.add(g);
    gulls.push({ group: g, leftWing, rightWing, cx, cy, cz, rad, spd, phase: i * 1.37 });
  }

  function updateWorld(time, presetIndex) {
    beamRig.rotation.y = time * 0.62;
    // Lighthouse beam glows brightest at twilight & sunset
    beamMat.uniforms.uOpacity.value = [0.22, 0.38, 0.56][presetIndex] ?? 0.28;

    for (const gull of gulls) {
      const a = time * gull.spd + gull.phase;
      const gx = gull.cx + Math.cos(a) * gull.rad;
      const gz = gull.cz + Math.sin(a) * gull.rad;
      const gy = gull.cy + Math.sin(time * 0.9 + gull.phase) * 2.2;
      gull.group.position.set(gx, gy, gz);
      const tx = -Math.sin(a) * gull.spd;
      const tz = Math.cos(a) * gull.spd;
      gull.group.rotation.y = Math.atan2(tx, tz);
      gull.group.rotation.z = gull.spd > 0 ? -0.24 : 0.24;
      const flap = Math.sin(time * 5.8 + gull.phase * 2) * 0.42;
      gull.leftWing.rotation.z = flap;
      gull.rightWing.rotation.z = -flap;
    }
  }

  return { updateWorld, lighthousePos: LIGHTHOUSE_POS };
}
