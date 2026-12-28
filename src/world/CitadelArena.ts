import * as THREE from 'three';
import type { CitadelTextures } from '../utils/textures';
import { disposeObject3D } from '../utils/dispose';

export interface PylonCollider {
  x: number;
  z: number;
  radius: number;
}

export const ARENA_APOTHEM = 18.8; // inscribed radius to flat octagonal parapet wall
export const ARENA_OUTER_RADIUS = ARENA_APOTHEM / Math.cos(Math.PI / 8); // ~20.35

export const PYLON_COLLIDERS: readonly PylonCollider[] = [
  { x: -8.1, z: -8.1, radius: 1.78 },
  { x: 8.1, z: -8.1, radius: 1.78 },
  { x: -8.1, z: 8.1, radius: 1.78 },
  { x: 8.1, z: 8.1, radius: 1.78 },
];

export class CitadelArena {
  readonly group = new THREE.Group();
  readonly opaqueGroup = new THREE.Group();
  readonly ambientGroup = new THREE.Group();

  private readonly capacitorMats: THREE.MeshStandardMaterial[] = [];
  private readonly floatingSpires: { mesh: THREE.Object3D; baseY: number; phase: number; speed: number }[] = [];
  private readonly dustMesh: THREE.InstancedMesh;
  private readonly dustData: { x: number; y: number; z: number; phase: number; speed: number; scale: number }[] = [];
  private readonly dummy = new THREE.Object3D();

  constructor(textures: CitadelTextures) {
    this.group.add(this.opaqueGroup);
    this.group.add(this.ambientGroup);

    this.buildSkyDome();
    this.buildMainDeck(textures);
    this.buildPerimeterBastions(textures);
    this.buildCoverPylons(textures);
    this.buildBackgroundSpires(textures);
    this.dustMesh = this.buildAmbientDust();
    this.ambientGroup.add(this.dustMesh);
  }

  update(elapsed: number, reducedMotion: boolean): void {
    const t = reducedMotion ? 0 : elapsed;

    // Subtle energy pulse on capacitor cores
    const pulse = 1.65 + Math.sin(t * 2.6) * 0.35;
    for (const mat of this.capacitorMats) {
      mat.emissiveIntensity = pulse;
    }

    // Gentle hover drift on distant floating spires
    for (const spire of this.floatingSpires) {
      spire.mesh.position.y = spire.baseY + Math.sin(t * spire.speed + spire.phase) * 0.55;
    }

    // Sunlit dust motes drifting across the citadel deck
    for (let i = 0; i < this.dustData.length; i += 1) {
      const d = this.dustData[i];
      const y = d.y + Math.sin(t * d.speed + d.phase) * 0.65;
      const x = d.x + Math.cos(t * 0.35 + d.phase) * 0.45;
      this.dummy.position.set(x, y, d.z);
      this.dummy.rotation.set(t * 0.4 + d.phase, t * 0.6, 0);
      this.dummy.scale.setScalar(d.scale);
      this.dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Keeps an entity inside the octagonal arena and outside the 4 cover pylons.
   * Returns true if any collision occurred.
   */
  resolveEntityBounds(pos: THREE.Vector3, radius: number): boolean {
    let hit = false;

    // 1. Octagonal perimeter constraint (8 inward half-planes)
    const maxDist = ARENA_APOTHEM - radius;
    for (let i = 0; i < 8; i += 1) {
      const angle = (i * Math.PI) / 4;
      const nx = Math.cos(angle);
      const nz = Math.sin(angle);
      const proj = pos.x * nx + pos.z * nz;
      if (proj > maxDist) {
        const push = proj - maxDist;
        pos.x -= nx * push;
        pos.z -= nz * push;
        hit = true;
      }
    }

    // 2. Inner cover pylon cylinders
    for (const pylon of PYLON_COLLIDERS) {
      const dx = pos.x - pylon.x;
      const dz = pos.z - pylon.z;
      const minDist = pylon.radius + radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq) || 0.0001;
        const push = minDist - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
        hit = true;
      }
    }

    return hit;
  }

  /** Checks whether a projectile point hits the arena outer walls or a cover pylon. */
  hitsObstacle(x: number, z: number, radius = 0.2): boolean {
    const maxDist = ARENA_APOTHEM - radius;
    for (let i = 0; i < 8; i += 1) {
      const angle = (i * Math.PI) / 4;
      if (x * Math.cos(angle) + z * Math.sin(angle) > maxDist) {
        return true;
      }
    }
    for (const pylon of PYLON_COLLIDERS) {
      const dx = x - pylon.x;
      const dz = z - pylon.z;
      const minDist = pylon.radius + radius;
      if (dx * dx + dz * dz < minDist * minDist) {
        return true;
      }
    }
    return false;
  }

  dispose(): void {
    disposeObject3D(this.group);
  }

  private buildSkyDome(): void {
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#0c1730') },
        uMidSky: { value: new THREE.Color('#273a5e') },
        uHorizon: { value: new THREE.Color('#e08a58') },
        uNadir: { value: new THREE.Color('#131926') },
        uSunColor: { value: new THREE.Color('#ffe09e') },
        uSunDir: { value: new THREE.Vector3(-0.48, 0.24, -0.84).normalize() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position + vec3(1e-5));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        uniform vec3 uZenith;
        uniform vec3 uMidSky;
        uniform vec3 uHorizon;
        uniform vec3 uNadir;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;

        void main() {
          vec3 dir = normalize(vDir + vec3(1e-5));
          float y = dir.y;
          vec3 col;
          if (y >= 0.0) {
            float t1 = pow(max(0.0001, y), 0.45);
            float t2 = pow(max(0.0001, y), 1.15);
            col = mix(uHorizon, uMidSky, clamp(t1 * 1.4, 0.0, 1.0));
            col = mix(col, uZenith, clamp(t2, 0.0, 1.0));
          } else {
            float b = pow(max(0.0001, -y), 0.55);
            col = mix(uHorizon * 0.68, uNadir, clamp(b * 1.35, 0.0, 1.0));
          }

          float sunDot = clamp(dot(dir, normalize(uSunDir + vec3(1e-5))), 0.0, 1.0);
          float disc = smoothstep(0.9965, 0.9992, sunDot);
          float halo = pow(max(0.0001, sunDot), 10.0) * 0.34 + pow(max(0.0001, sunDot), 64.0) * 0.48;
          col += uSunColor * (disc * 1.55 + halo);

          // Subtle golden horizon cloud band
          float band = exp(-abs(y - 0.04) * 14.0) * (0.5 + 0.5 * sin(dir.x * 9.0 + dir.z * 7.0));
          col += vec3(0.96, 0.62, 0.36) * band * 0.14;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const sky = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 20), skyMat);
    sky.frustumCulled = false;
    this.ambientGroup.add(sky);
  }

  private buildMainDeck(textures: CitadelTextures): void {
    const deckMat = new THREE.MeshStandardMaterial({
      color: '#cfd8e4',
      map: textures.deckAlbedo,
      bumpMap: textures.deckBump,
      bumpScale: 0.055,
      roughnessMap: textures.deckRoughness,
      roughness: 0.78,
      metalness: 0.22,
      envMapIntensity: 0.9,
    });

    const bronzeMat = new THREE.MeshStandardMaterial({
      color: '#c49658',
      bumpMap: textures.metalBump,
      bumpScale: 0.025,
      metalness: 0.86,
      roughness: 0.34,
      envMapIntensity: 1.2,
    });

    const slateUnderMat = new THREE.MeshStandardMaterial({
      color: '#181e28',
      metalness: 0.45,
      roughness: 0.62,
      envMapIntensity: 0.7,
    });

    // Main octagonal deck slab (aligned so flat edges face N/S/E/W + diagonals)
    const deckGeom = new THREE.CylinderGeometry(ARENA_OUTER_RADIUS + 0.8, ARENA_OUTER_RADIUS + 1.4, 1.2, 8);
    const deckMesh = new THREE.Mesh(deckGeom, deckMat);
    deckMesh.position.y = -0.6;
    deckMesh.rotation.y = Math.PI / 8;
    deckMesh.receiveShadow = true;
    this.opaqueGroup.add(deckMesh);

    // Tapered architectural citadel substructure underneath
    const lowerDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(ARENA_OUTER_RADIUS + 0.2, ARENA_OUTER_RADIUS * 0.64, 4.6, 8),
      slateUnderMat,
    );
    lowerDeck.position.y = -3.5;
    lowerDeck.rotation.y = Math.PI / 8;
    this.opaqueGroup.add(lowerDeck);

    // Outer bronze bevel rim around deck
    const rimRing = new THREE.Mesh(
      new THREE.TorusGeometry(ARENA_OUTER_RADIUS + 0.25, 0.28, 8, 8),
      bronzeMat,
    );
    rimRing.rotation.x = Math.PI / 2;
    rimRing.rotation.z = Math.PI / 8;
    rimRing.position.y = 0.05;
    this.opaqueGroup.add(rimRing);

    // Center inlaid solar compass medallion decal
    const medallionMat = new THREE.MeshBasicMaterial({
      map: textures.medallionMap,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const medallion = new THREE.Mesh(new THREE.PlaneGeometry(11.6, 11.6), medallionMat);
    medallion.rotation.x = -Math.PI / 2;
    medallion.position.y = 0.02;
    this.ambientGroup.add(medallion);

    // Subtle glowing floor conduit channels radiating from the medallion edge to the 4 cover pylons
    const conduitMat = new THREE.MeshStandardMaterial({
      color: '#0d1b24',
      emissive: '#22c7f0',
      emissiveIntensity: 1.2,
      roughness: 0.32,
      metalness: 0.15,
    });
    this.capacitorMats.push(conduitMat);

    const conduitGeom = new THREE.BoxGeometry(0.16, 0.025, 4.4);
    for (let i = 0; i < 4; i += 1) {
      const angle = (i * Math.PI) / 2 + Math.PI / 4;
      const strip = new THREE.Mesh(conduitGeom, conduitMat);
      strip.position.set(Math.sin(angle) * 8.1, 0.015, Math.cos(angle) * 8.1);
      strip.rotation.y = angle;
      this.opaqueGroup.add(strip);
    }

    // Mid-arena subtle brass guide octagon ring
    const innerGuide = new THREE.Mesh(new THREE.RingGeometry(13.2, 13.36, 8), new THREE.MeshBasicMaterial({
      color: '#d9a452',
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    innerGuide.rotation.x = -Math.PI / 2;
    innerGuide.rotation.z = Math.PI / 8;
    innerGuide.position.y = 0.025;
    this.ambientGroup.add(innerGuide);
  }

  private buildPerimeterBastions(textures: CitadelTextures): void {
    const stoneMat = new THREE.MeshStandardMaterial({
      color: '#2d3544',
      bumpMap: textures.metalBump,
      bumpScale: 0.03,
      roughness: 0.62,
      metalness: 0.3,
      envMapIntensity: 0.85,
    });

    const bronzeMat = new THREE.MeshStandardMaterial({
      color: '#cf9e59',
      bumpMap: textures.metalBump,
      bumpScale: 0.02,
      roughness: 0.32,
      metalness: 0.88,
      envMapIntensity: 1.25,
    });

    const railGlowMat = new THREE.MeshStandardMaterial({
      color: '#1d1408',
      emissive: '#ffaa38',
      emissiveIntensity: 1.85,
      roughness: 0.3,
      metalness: 0.1,
    });

    const edgeLen = 2 * ARENA_APOTHEM * Math.tan(Math.PI / 8); // ~15.57
    const wallGeom = new THREE.BoxGeometry(edgeLen - 1.1, 0.92, 0.9);
    const capGeom = new THREE.BoxGeometry(edgeLen - 0.9, 0.18, 1.04);
    const glowBarGeom = new THREE.BoxGeometry(edgeLen - 2.2, 0.12, 0.14);

    for (let i = 0; i < 8; i += 1) {
      const angle = (i * Math.PI) / 4;
      const wallGroup = new THREE.Group();
      wallGroup.position.set(
        Math.cos(angle) * (ARENA_APOTHEM + 0.45),
        0,
        Math.sin(angle) * (ARENA_APOTHEM + 0.45),
      );
      wallGroup.rotation.y = -angle + Math.PI / 2;

      const wall = new THREE.Mesh(wallGeom, stoneMat);
      wall.position.y = 0.46;
      wall.castShadow = true;
      wall.receiveShadow = true;
      wallGroup.add(wall);

      const cap = new THREE.Mesh(capGeom, bronzeMat);
      cap.position.y = 0.98;
      cap.castShadow = true;
      wallGroup.add(cap);

      const glowBar = new THREE.Mesh(glowBarGeom, railGlowMat);
      glowBar.position.set(0, 0.64, 0.46);
      wallGroup.add(glowBar);

      this.opaqueGroup.add(wallGroup);
    }

    // 8 Corner obelisk bastions at vertices
    const obeliskBaseGeom = new THREE.CylinderGeometry(0.95, 1.22, 1.9, 6);
    const obeliskSpireGeom = new THREE.CylinderGeometry(0.32, 0.72, 2.6, 6);
    const beaconGeom = new THREE.OctahedronGeometry(0.38, 0);

    for (let i = 0; i < 8; i += 1) {
      const angle = (i * Math.PI) / 4 + Math.PI / 8;
      const dist = ARENA_OUTER_RADIUS + 0.42;
      const colGroup = new THREE.Group();
      colGroup.position.set(Math.cos(angle) * dist, 0, Math.sin(angle) * dist);

      const base = new THREE.Mesh(obeliskBaseGeom, stoneMat);
      base.position.y = 0.95;
      base.castShadow = true;
      base.receiveShadow = true;
      colGroup.add(base);

      const collar = new THREE.Mesh(new THREE.CylinderGeometry(1.04, 1.04, 0.24, 6), bronzeMat);
      collar.position.y = 1.92;
      colGroup.add(collar);

      const spire = new THREE.Mesh(obeliskSpireGeom, stoneMat);
      spire.position.y = 3.25;
      spire.castShadow = true;
      colGroup.add(spire);

      const beacon = new THREE.Mesh(beaconGeom, railGlowMat);
      beacon.position.y = 4.95;
      colGroup.add(beacon);

      this.opaqueGroup.add(colGroup);
    }
  }

  private buildCoverPylons(textures: CitadelTextures): void {
    const stoneMat = new THREE.MeshStandardMaterial({
      color: '#343e4f',
      bumpMap: textures.metalBump,
      bumpScale: 0.035,
      roughness: 0.56,
      metalness: 0.34,
      envMapIntensity: 0.95,
    });

    const bronzeMat = new THREE.MeshStandardMaterial({
      color: '#d4a35d',
      bumpMap: textures.metalBump,
      bumpScale: 0.02,
      roughness: 0.28,
      metalness: 0.9,
      envMapIntensity: 1.3,
    });

    const coreMat = new THREE.MeshStandardMaterial({
      color: '#0b1824',
      emissive: '#28d8ff',
      emissiveIntensity: 1.8,
      roughness: 0.22,
      metalness: 0.1,
    });
    this.capacitorMats.push(coreMat);

    const plinthGeom = new THREE.CylinderGeometry(1.55, 1.82, 0.72, 8);
    const bodyGeom = new THREE.CylinderGeometry(1.18, 1.38, 2.25, 8);
    const coreGeom = new THREE.CylinderGeometry(0.92, 0.92, 0.65, 8);
    const crownGeom = new THREE.CylinderGeometry(0.75, 1.24, 0.68, 8);
    const finGeom = new THREE.BoxGeometry(0.22, 2.1, 0.42);

    for (const col of PYLON_COLLIDERS) {
      const pylon = new THREE.Group();
      pylon.position.set(col.x, 0, col.z);

      const plinth = new THREE.Mesh(plinthGeom, stoneMat);
      plinth.position.y = 0.36;
      plinth.rotation.y = Math.PI / 8;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      pylon.add(plinth);

      const lowerRing = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 1.56, 0.18, 8), bronzeMat);
      lowerRing.position.y = 0.78;
      lowerRing.rotation.y = Math.PI / 8;
      pylon.add(lowerRing);

      const body = new THREE.Mesh(bodyGeom, stoneMat);
      body.position.y = 1.98;
      body.rotation.y = Math.PI / 8;
      body.castShadow = true;
      body.receiveShadow = true;
      pylon.add(body);

      // Luminous energy capacitor band
      const core = new THREE.Mesh(coreGeom, coreMat);
      core.position.y = 2.05;
      core.scale.set(1.36, 1, 1.36);
      pylon.add(core);

      // 4 sculpted bronze buttress fins around the core
      for (let f = 0; f < 4; f += 1) {
        const a = (f * Math.PI) / 2 + Math.PI / 4;
        const fin = new THREE.Mesh(finGeom, bronzeMat);
        fin.position.set(Math.cos(a) * 1.34, 1.85, Math.sin(a) * 1.34);
        fin.rotation.y = -a + Math.PI / 2;
        fin.castShadow = true;
        pylon.add(fin);
      }

      const crown = new THREE.Mesh(crownGeom, bronzeMat);
      crown.position.y = 3.42;
      crown.rotation.y = Math.PI / 8;
      crown.castShadow = true;
      pylon.add(crown);

      const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), coreMat);
      finial.position.y = 4.18;
      pylon.add(finial);

      this.opaqueGroup.add(pylon);
    }
  }

  private buildBackgroundSpires(textures: CitadelTextures): void {
    const obsidianMat = new THREE.MeshStandardMaterial({
      color: '#1b2434',
      bumpMap: textures.metalBump,
      bumpScale: 0.03,
      roughness: 0.65,
      metalness: 0.42,
      envMapIntensity: 0.8,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: '#b88948',
      roughness: 0.38,
      metalness: 0.85,
      envMapIntensity: 1.0,
    });
    const windowMat = new THREE.MeshStandardMaterial({
      color: '#20140a',
      emissive: '#ff9d42',
      emissiveIntensity: 1.35,
      roughness: 0.4,
    });

    for (let i = 0; i < 14; i += 1) {
      const angle = (i / 14) * Math.PI * 2 + 0.18;
      const dist = 36 + (i % 3) * 11;
      const height = 14 + (i % 4) * 6;
      const width = 2.4 + (i % 3) * 1.1;

      const spireGroup = new THREE.Group();
      const baseY = -12 - (i % 3) * 2.5;
      spireGroup.position.set(Math.cos(angle) * dist, baseY, Math.sin(angle) * dist);
      spireGroup.rotation.y = -angle;

      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(width * 0.55, width, height, 6),
        obsidianMat,
      );
      shaft.position.y = height * 0.5;
      spireGroup.add(shaft);

      const underTail = new THREE.Mesh(
        new THREE.ConeGeometry(width * 0.92, height * 0.55, 6),
        obsidianMat,
      );
      underTail.rotation.x = Math.PI;
      underTail.position.y = -height * 0.27;
      spireGroup.add(underTail);

      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(width * 0.72, width * 0.72, 0.55, 6),
        goldMat,
      );
      collar.position.y = height * 0.86;
      spireGroup.add(collar);

      const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.4, height * 0.45, 0.4), windowMat);
      beacon.position.set(0, height * 0.55, width * 0.62);
      spireGroup.add(beacon);

      this.ambientGroup.add(spireGroup);
      this.floatingSpires.push({
        mesh: spireGroup,
        baseY,
        phase: i * 0.9,
        speed: 0.45 + (i % 3) * 0.15,
      });
    }
  }

  private buildAmbientDust(): THREE.InstancedMesh {
    const count = 90;
    const geom = new THREE.OctahedronGeometry(0.08, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffdf9e',
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const inst = new THREE.InstancedMesh(geom, mat, count);
    inst.frustumCulled = false;

    for (let i = 0; i < count; i += 1) {
      const angle = ((i * 2.39996) % (Math.PI * 2));
      const r = 3 + ((i * 7.13) % 18);
      this.dustData.push({
        x: Math.cos(angle) * r,
        y: 0.6 + ((i * 1.93) % 5.2),
        z: Math.sin(angle) * r,
        phase: i * 0.77,
        speed: 0.5 + (i % 5) * 0.16,
        scale: 0.5 + (i % 4) * 0.22,
      });
    }
    return inst;
  }
}
