import * as THREE from 'three';
import { createVehicleLiveryTexture } from '../utils/textures';
import { VehicleClassId, VEHICLE_CATALOG, VehicleVariantColors } from './VehicleCatalog';

export interface VehicleVisualRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  frontWheelPivots: THREE.Group[];
  wheelMeshes: THREE.Object3D[];
  brakeLightMat: THREE.MeshStandardMaterial;
  dangerRingMat: THREE.MeshBasicMaterial;
  exhaustOffsets: THREE.Vector3[];
  rearWheelOffsets: THREE.Vector3[];
  dispose: () => void;
}

// Shared reusable geometries & materials across all vehicles to stay lean on draw calls & memory
const sharedTireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 16);
sharedTireGeo.rotateZ(Math.PI / 2);

const sharedRimGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.36, 10);
sharedRimGeo.rotateZ(Math.PI / 2);

const sharedHubGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.39, 8);
sharedHubGeo.rotateZ(Math.PI / 2);

const sharedTireMat = new THREE.MeshStandardMaterial({
  color: 0x16181d,
  roughness: 0.88,
  metalness: 0.06,
});

const sharedRimMat = new THREE.MeshStandardMaterial({
  color: 0xd8dee8,
  roughness: 0.22,
  metalness: 0.88,
});

const sharedDarkTrimMat = new THREE.MeshStandardMaterial({
  color: 0x1c2028,
  roughness: 0.62,
  metalness: 0.36,
});

const sharedChromeMat = new THREE.MeshStandardMaterial({
  color: 0xeaf0f8,
  roughness: 0.14,
  metalness: 0.96,
});

const sharedGlassMat = new THREE.MeshStandardMaterial({
  color: 0x101c2d,
  roughness: 0.08,
  metalness: 0.92,
});

const sharedHeadlightMat = new THREE.MeshStandardMaterial({
  color: 0xfff5dc,
  emissive: 0xffe4a8,
  emissiveIntensity: 2.2,
  roughness: 0.1,
  metalness: 0.1,
});

const sharedAmberMarkerMat = new THREE.MeshBasicMaterial({
  color: new THREE.Color(2.1, 1.25, 0.22),
  toneMapped: false,
});

const liveryCache = new Map<string, THREE.CanvasTexture>();

function getLiveryTexture(classId: VehicleClassId, variant: VehicleVariantColors): THREE.CanvasTexture {
  const key = `${classId}:${variant.body}:${variant.stripe}:${variant.accent}`;
  let tex = liveryCache.get(key);
  if (!tex) {
    tex = createVehicleLiveryTexture(variant.body, variant.stripe, variant.accent, classId);
    liveryCache.set(key, tex);
  }
  return tex;
}

function addWheel(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  radiusScale: number,
  widthScale: number,
  isFront: boolean,
  frontPivots: THREE.Group[],
  wheelMeshes: THREE.Object3D[],
): void {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);

  const spinGroup = new THREE.Group();
  const tire = new THREE.Mesh(sharedTireGeo, sharedTireMat);
  tire.scale.set(widthScale, radiusScale, radiusScale);
  tire.castShadow = true;

  const rim = new THREE.Mesh(sharedRimGeo, sharedRimMat);
  rim.scale.set(widthScale, radiusScale, radiusScale);

  const hub = new THREE.Mesh(sharedHubGeo, sharedDarkTrimMat);
  hub.scale.set(widthScale, radiusScale, radiusScale);

  spinGroup.add(tire, rim, hub);
  pivot.add(spinGroup);
  parent.add(pivot);

  if (isFront) frontPivots.push(pivot);
  wheelMeshes.push(spinGroup);
}

function addBox(
  parent: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  castShadow = true,
  rotX = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.rotation.x = rotX;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

export function buildVehicleRig(classId: VehicleClassId, variantIndex: number): VehicleVisualRig {
  const spec = VEHICLE_CATALOG[classId];
  const variant = spec.variants[variantIndex % spec.variants.length];
  const livery = getLiveryTexture(classId, variant);

  const paintMat = new THREE.MeshPhysicalMaterial({
    map: livery,
    roughness: classId === 'racing' || classId === 'muscle' ? 0.22 : 0.34,
    metalness: classId === 'truck' || classId === 'bus' ? 0.38 : 0.56,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
  });

  const secondaryMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(variant.stripe),
    roughness: 0.36,
    metalness: 0.45,
  });

  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xff2218,
    emissive: 0xff1e10,
    emissiveIntensity: 0.75,
    roughness: 0.18,
    metalness: 0.1,
  });

  const root = new THREE.Group();
  const headingGroup = new THREE.Group();
  // Base sculpted geometry is authored facing -Z; rotate Math.PI so vehicles face +Z (chasing toward camera!)
  headingGroup.rotation.y = Math.PI;
  root.add(headingGroup);

  const bodyGroup = new THREE.Group();
  headingGroup.add(bodyGroup);

  const frontWheelPivots: THREE.Group[] = [];
  const wheelMeshes: THREE.Object3D[] = [];
  const exhaustOffsets: THREE.Vector3[] = [];
  const rearWheelOffsets: THREE.Vector3[] = [];
  const ownedGeos: THREE.BufferGeometry[] = [];

  const trackGeo = <T extends THREE.Mesh>(m: T): T => {
    ownedGeos.push(m.geometry);
    return m;
  };

  // Edge-danger underside strobe ring (invisible when safe, glows hot crimson-orange near road cliff)
  const dangerGeo = new THREE.RingGeometry(
    Math.min(spec.width, spec.length) * 0.46,
    Math.max(spec.width, spec.length) * 0.62,
    20,
  );
  dangerGeo.rotateX(-Math.PI / 2);
  ownedGeos.push(dangerGeo);
  const dangerRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 0.45, 0.12),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const dangerRing = new THREE.Mesh(dangerGeo, dangerRingMat);
  dangerRing.position.y = 0.08;
  root.add(dangerRing);

  // Vehicle faces -Z (driving forward down the skyway away from camera)
  if (classId === 'racing') {
    // Low, wide sculpted GT supercar
    trackGeo(addBox(bodyGroup, 2.04, 0.44, 4.35, 0, 0.56, 0, paintMat));
    // Front aerodynamic nose wedge + splitter
    trackGeo(addBox(bodyGroup, 1.98, 0.24, 1.15, 0, 0.42, -1.85, paintMat, true, 0.18));
    trackGeo(addBox(bodyGroup, 2.12, 0.08, 0.46, 0, 0.24, -2.22, sharedDarkTrimMat));
    // Sculpted side skirts & intakes
    trackGeo(addBox(bodyGroup, 2.16, 0.22, 2.2, 0, 0.36, 0.05, sharedDarkTrimMat));
    // Teardrop canopy cabin
    trackGeo(addBox(bodyGroup, 1.46, 0.44, 1.82, 0, 0.94, 0.1, paintMat));
    trackGeo(addBox(bodyGroup, 1.48, 0.34, 1.05, 0, 0.92, -0.58, sharedGlassMat, false, -0.42));
    trackGeo(addBox(bodyGroup, 1.4, 0.3, 0.92, 0, 0.92, 0.72, sharedGlassMat, false, 0.38));
    // Elevated carbon GT rear wing + dual pylons
    trackGeo(addBox(bodyGroup, 2.14, 0.07, 0.42, 0, 1.24, 1.98, sharedDarkTrimMat, true, -0.14));
    trackGeo(addBox(bodyGroup, 0.08, 0.42, 0.3, -0.68, 1.0, 1.92, sharedDarkTrimMat));
    trackGeo(addBox(bodyGroup, 0.08, 0.42, 0.3, 0.68, 1.0, 1.92, sharedDarkTrimMat));
    trackGeo(addBox(bodyGroup, 0.06, 0.22, 0.46, -1.08, 1.26, 1.98, paintMat));
    trackGeo(addBox(bodyGroup, 0.06, 0.22, 0.46, 1.08, 1.26, 1.98, paintMat));
    // Rear diffuser & exhausts
    trackGeo(addBox(bodyGroup, 1.88, 0.26, 0.3, 0, 0.34, 2.12, sharedDarkTrimMat));
    // Headlights & wide LED brake light bar
    trackGeo(addBox(bodyGroup, 0.44, 0.12, 0.14, -0.66, 0.56, -2.14, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.44, 0.12, 0.14, 0.66, 0.56, -2.14, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 1.76, 0.13, 0.1, 0, 0.68, 2.18, brakeLightMat, false));

    addWheel(headingGroup, -0.96, 0.4, -1.36, 0.94, 1.08, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 0.96, 0.4, -1.36, 0.94, 1.08, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, -1.0, 0.43, 1.38, 1.02, 1.24, false, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.0, 0.43, 1.38, 1.02, 1.24, false, frontWheelPivots, wheelMeshes);
    exhaustOffsets.push(new THREE.Vector3(-0.42, 0.34, 2.26), new THREE.Vector3(0.42, 0.34, 2.26));
    rearWheelOffsets.push(new THREE.Vector3(-0.98, 0.08, 1.38), new THREE.Vector3(0.98, 0.08, 1.38));
  } else if (classId === 'muscle') {
    // Aggressive fastback V8 street interceptor
    trackGeo(addBox(bodyGroup, 2.08, 0.56, 4.62, 0, 0.64, 0, paintMat));
    // Raised supercharger hood scoop
    trackGeo(addBox(bodyGroup, 0.72, 0.2, 1.25, 0, 0.98, -1.12, sharedDarkTrimMat));
    trackGeo(addBox(bodyGroup, 0.62, 0.12, 0.14, 0, 1.02, -1.72, sharedChromeMat));
    // Fastback greenhouse
    trackGeo(addBox(bodyGroup, 1.66, 0.48, 1.98, 0, 1.08, 0.22, paintMat));
    trackGeo(addBox(bodyGroup, 1.68, 0.38, 0.85, 0, 1.05, -0.68, sharedGlassMat, false, -0.36));
    trackGeo(addBox(bodyGroup, 1.56, 0.36, 1.02, 0, 1.04, 1.05, sharedGlassMat, false, 0.44));
    // Ducktail spoiler + chrome bumpers
    trackGeo(addBox(bodyGroup, 2.04, 0.16, 0.28, 0, 0.98, 2.24, sharedDarkTrimMat, true, -0.28));
    trackGeo(addBox(bodyGroup, 2.14, 0.2, 0.24, 0, 0.42, -2.32, sharedChromeMat));
    trackGeo(addBox(bodyGroup, 2.14, 0.2, 0.24, 0, 0.42, 2.32, sharedChromeMat));
    // Quad headlights & twin muscle tail lamps
    trackGeo(addBox(bodyGroup, 0.44, 0.16, 0.1, -0.7, 0.68, -2.32, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.44, 0.16, 0.1, 0.7, 0.68, -2.32, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.62, 0.18, 0.1, -0.64, 0.72, 2.33, brakeLightMat, false));
    trackGeo(addBox(bodyGroup, 0.62, 0.18, 0.1, 0.64, 0.72, 2.33, brakeLightMat, false));

    addWheel(headingGroup, -0.98, 0.42, -1.42, 1.0, 1.08, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 0.98, 0.42, -1.42, 1.0, 1.08, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, -1.02, 0.45, 1.44, 1.06, 1.24, false, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.02, 0.45, 1.44, 1.06, 1.24, false, frontWheelPivots, wheelMeshes);
    exhaustOffsets.push(new THREE.Vector3(-0.62, 0.34, 2.4), new THREE.Vector3(0.62, 0.34, 2.4));
    rearWheelOffsets.push(new THREE.Vector3(-1.0, 0.08, 1.44), new THREE.Vector3(1.0, 0.08, 1.44));
  } else if (classId === 'pickup') {
    // Lifted Baja V8 Pickup with open bed, rollbar & spare tire
    trackGeo(addBox(bodyGroup, 2.22, 0.64, 5.1, 0, 0.84, 0, paintMat));
    // Front cab
    trackGeo(addBox(bodyGroup, 1.98, 0.72, 1.85, 0, 1.46, -0.46, paintMat));
    trackGeo(addBox(bodyGroup, 2.02, 0.52, 1.56, 0, 1.44, -0.52, sharedGlassMat, false));
    // Open truck bed recess (dark bedliner + side rails)
    trackGeo(addBox(bodyGroup, 1.78, 0.12, 2.05, 0, 1.13, 1.48, sharedDarkTrimMat));
    trackGeo(addBox(bodyGroup, 0.14, 0.36, 2.1, -0.96, 1.22, 1.48, paintMat));
    trackGeo(addBox(bodyGroup, 0.14, 0.36, 2.1, 0.96, 1.22, 1.48, paintMat));
    trackGeo(addBox(bodyGroup, 2.06, 0.34, 0.14, 0, 1.22, 2.48, paintMat));
    // Tubular rollbar + floodlight bar
    trackGeo(addBox(bodyGroup, 1.86, 0.12, 0.12, 0, 1.88, 0.54, sharedChromeMat));
    trackGeo(addBox(bodyGroup, 0.12, 0.76, 0.12, -0.88, 1.52, 0.54, sharedChromeMat));
    trackGeo(addBox(bodyGroup, 0.12, 0.76, 0.12, 0.88, 1.52, 0.54, sharedChromeMat));
    trackGeo(addBox(bodyGroup, 1.1, 0.14, 0.14, 0, 2.0, 0.52, sharedAmberMarkerMat, false));
    // Angled spare tire inside bed
    const spare = new THREE.Mesh(sharedTireGeo, sharedTireMat);
    spare.position.set(0, 1.38, 1.64);
    spare.rotation.set(0.5, 0, Math.PI / 2);
    spare.scale.set(0.95, 1.05, 1.05);
    bodyGroup.add(spare);
    // Heavy bullbar & grille
    trackGeo(addBox(bodyGroup, 2.1, 0.38, 0.26, 0, 0.72, -2.6, sharedDarkTrimMat));
    trackGeo(addBox(bodyGroup, 1.1, 0.36, 0.12, 0, 0.86, -2.56, sharedChromeMat));
    // Lights
    trackGeo(addBox(bodyGroup, 0.42, 0.2, 0.1, -0.78, 0.88, -2.56, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.42, 0.2, 0.1, 0.78, 0.88, -2.56, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.26, 0.38, 0.1, -0.92, 0.96, 2.57, brakeLightMat, false));
    trackGeo(addBox(bodyGroup, 0.26, 0.38, 0.1, 0.92, 0.96, 2.57, brakeLightMat, false));

    addWheel(headingGroup, -1.06, 0.5, -1.62, 1.18, 1.24, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.06, 0.5, -1.62, 1.18, 1.24, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, -1.06, 0.5, 1.58, 1.18, 1.24, false, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.06, 0.5, 1.58, 1.18, 1.24, false, frontWheelPivots, wheelMeshes);
    exhaustOffsets.push(new THREE.Vector3(0.66, 0.5, 2.6));
    rearWheelOffsets.push(new THREE.Vector3(-1.05, 0.1, 1.58), new THREE.Vector3(1.05, 0.1, 1.58));
  } else if (classId === 'suv') {
    // Muscular tactical V8 SUV
    trackGeo(addBox(bodyGroup, 2.26, 0.72, 4.92, 0, 0.86, 0, paintMat));
    // Full-length enclosed cabin
    trackGeo(addBox(bodyGroup, 2.08, 0.74, 3.24, 0, 1.54, 0.36, paintMat));
    trackGeo(addBox(bodyGroup, 2.12, 0.54, 2.98, 0, 1.52, 0.34, sharedGlassMat, false));
    // Roof rack + cargo pod
    trackGeo(addBox(bodyGroup, 1.76, 0.1, 2.35, 0, 1.98, 0.45, sharedDarkTrimMat));
    trackGeo(addBox(bodyGroup, 1.18, 0.24, 1.65, 0, 2.08, 0.55, secondaryMat));
    // Front bullbar & heavy side step bars
    trackGeo(addBox(bodyGroup, 2.18, 0.44, 0.28, 0, 0.72, -2.52, sharedDarkTrimMat));
    trackGeo(addBox(bodyGroup, 2.42, 0.14, 2.55, 0, 0.48, 0, sharedDarkTrimMat));
    // Rear tailgate spare wheel
    const rearSpare = new THREE.Mesh(sharedTireGeo, sharedTireMat);
    rearSpare.position.set(0, 1.04, 2.54);
    rearSpare.rotation.set(0, Math.PI / 2, 0);
    rearSpare.scale.set(0.85, 0.92, 0.92);
    bodyGroup.add(rearSpare);
    // Lights
    trackGeo(addBox(bodyGroup, 0.46, 0.2, 0.1, -0.78, 0.92, -2.47, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.46, 0.2, 0.1, 0.78, 0.92, -2.47, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.32, 0.42, 0.1, -0.92, 1.02, 2.48, brakeLightMat, false));
    trackGeo(addBox(bodyGroup, 0.32, 0.42, 0.1, 0.92, 1.02, 2.48, brakeLightMat, false));

    addWheel(headingGroup, -1.08, 0.48, -1.52, 1.14, 1.18, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.08, 0.48, -1.52, 1.14, 1.18, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, -1.08, 0.48, 1.54, 1.14, 1.18, false, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.08, 0.48, 1.54, 1.14, 1.18, false, frontWheelPivots, wheelMeshes);
    exhaustOffsets.push(new THREE.Vector3(-0.68, 0.46, 2.52), new THREE.Vector3(0.68, 0.46, 2.52));
    rearWheelOffsets.push(new THREE.Vector3(-1.06, 0.1, 1.54), new THREE.Vector3(1.06, 0.1, 1.54));
  } else if (classId === 'bus') {
    // Long streamlined Metro Express Transit Coach
    trackGeo(addBox(bodyGroup, 2.6, 2.18, 8.45, 0, 1.58, 0, paintMat));
    // Lower skirt band
    trackGeo(addBox(bodyGroup, 2.64, 0.42, 8.5, 0, 0.64, 0, sharedDarkTrimMat));
    // Panoramic dark tinted window belt around entire coach
    trackGeo(addBox(bodyGroup, 2.65, 0.92, 7.65, 0, 1.92, -0.1, sharedGlassMat, false));
    // Front angled windshield + glowing amber route destination header
    trackGeo(addBox(bodyGroup, 2.44, 1.08, 0.14, 0, 1.88, -4.22, sharedGlassMat, false));
    trackGeo(addBox(bodyGroup, 1.64, 0.24, 0.12, 0, 2.52, -4.23, sharedAmberMarkerMat, false));
    // 3 roof HVAC pods
    trackGeo(addBox(bodyGroup, 1.72, 0.26, 1.4, 0, 2.78, -2.0, secondaryMat));
    trackGeo(addBox(bodyGroup, 1.72, 0.26, 1.6, 0, 2.78, 0.4, secondaryMat));
    trackGeo(addBox(bodyGroup, 1.72, 0.24, 1.3, 0, 2.78, 2.6, secondaryMat));
    // Rear vent grille & huge vertical brake light columns
    trackGeo(addBox(bodyGroup, 1.82, 0.72, 0.1, 0, 1.06, 4.24, sharedDarkTrimMat));
    trackGeo(addBox(bodyGroup, 0.56, 0.24, 0.1, -0.84, 0.88, -4.24, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.56, 0.24, 0.1, 0.84, 0.88, -4.24, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.34, 0.96, 0.12, -1.04, 1.24, 4.24, brakeLightMat, false));
    trackGeo(addBox(bodyGroup, 0.34, 0.96, 0.12, 1.04, 1.24, 4.24, brakeLightMat, false));
    // Upper rear roof brake strip
    trackGeo(addBox(bodyGroup, 2.1, 0.14, 0.12, 0, 2.54, 4.24, brakeLightMat, false));

    addWheel(headingGroup, -1.2, 0.52, -2.75, 1.22, 1.22, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.2, 0.52, -2.75, 1.22, 1.22, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, -1.2, 0.52, 2.35, 1.22, 1.35, false, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.2, 0.52, 2.35, 1.22, 1.35, false, frontWheelPivots, wheelMeshes);
    exhaustOffsets.push(new THREE.Vector3(-0.92, 0.42, 4.3));
    rearWheelOffsets.push(new THREE.Vector3(-1.2, 0.1, 2.35), new THREE.Vector3(1.2, 0.1, 2.35));
  } else {
    // IRON RIG SEMI TRUCK (Heavy long-nose tractor + corrugated cargo box)
    // Tractor hood & bumper
    trackGeo(addBox(bodyGroup, 2.18, 1.05, 1.92, 0, 1.15, -3.55, paintMat));
    trackGeo(addBox(bodyGroup, 2.52, 0.42, 0.32, 0, 0.64, -4.6, sharedChromeMat));
    trackGeo(addBox(bodyGroup, 1.46, 0.92, 0.14, 0, 1.18, -4.52, sharedChromeMat));
    // Tractor cab + sleeper
    trackGeo(addBox(bodyGroup, 2.38, 1.76, 1.95, 0, 1.72, -1.75, paintMat));
    trackGeo(addBox(bodyGroup, 2.42, 0.62, 1.5, 0, 2.02, -1.96, sharedGlassMat, false));
    // Aero cab roof fairing + amber marker lights
    trackGeo(addBox(bodyGroup, 2.26, 0.48, 1.35, 0, 2.8, -1.52, paintMat, true, 0.24));
    trackGeo(addBox(bodyGroup, 1.65, 0.14, 0.14, 0, 2.66, -2.74, sharedAmberMarkerMat, false));
    // Twin vertical chrome exhaust stacks
    trackGeo(addBox(bodyGroup, 0.18, 2.45, 0.18, -1.26, 1.92, -0.82, sharedChromeMat));
    trackGeo(addBox(bodyGroup, 0.18, 2.45, 0.18, 1.26, 1.92, -0.82, sharedChromeMat));
    // Heavy fuel tanks under cab
    trackGeo(addBox(bodyGroup, 2.46, 0.48, 1.45, 0, 0.68, -1.78, sharedChromeMat));
    // Corrugated heavy freight box trailer
    trackGeo(addBox(bodyGroup, 2.68, 2.46, 5.42, 0, 2.04, 1.94, secondaryMat));
    // Steel trailer frame rails & rear underride guard
    trackGeo(addBox(bodyGroup, 2.26, 0.32, 5.5, 0, 0.72, 1.92, sharedDarkTrimMat));
    trackGeo(addBox(bodyGroup, 2.5, 0.18, 0.18, 0, 0.56, 4.66, sharedChromeMat));
    // Rear amber top markers + massive brake light cluster
    trackGeo(addBox(bodyGroup, 2.24, 0.14, 0.12, 0, 3.22, 4.66, sharedAmberMarkerMat, false));
    trackGeo(addBox(bodyGroup, 0.52, 0.22, 0.12, -0.84, 0.92, -4.55, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.52, 0.22, 0.12, 0.84, 0.92, -4.55, sharedHeadlightMat, false));
    trackGeo(addBox(bodyGroup, 0.62, 0.28, 0.12, -0.86, 0.92, 4.67, brakeLightMat, false));
    trackGeo(addBox(bodyGroup, 0.62, 0.28, 0.12, 0.86, 0.92, 4.67, brakeLightMat, false));

    // 6 heavy wheels (front steer + twin rear drive/trailer axles)
    addWheel(headingGroup, -1.24, 0.54, -3.45, 1.28, 1.28, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.24, 0.54, -3.45, 1.28, 1.28, true, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, -1.24, 0.54, 1.65, 1.28, 1.4, false, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.24, 0.54, 1.65, 1.28, 1.4, false, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, -1.24, 0.54, 3.28, 1.28, 1.4, false, frontWheelPivots, wheelMeshes);
    addWheel(headingGroup, 1.24, 0.54, 3.28, 1.28, 1.4, false, frontWheelPivots, wheelMeshes);
    exhaustOffsets.push(new THREE.Vector3(-1.26, 3.16, -0.82), new THREE.Vector3(1.26, 3.16, -0.82));
    rearWheelOffsets.push(new THREE.Vector3(-1.22, 0.1, 3.28), new THREE.Vector3(1.22, 0.1, 3.28));
  }

  return {
    root,
    bodyGroup,
    frontWheelPivots,
    wheelMeshes,
    brakeLightMat,
    dangerRingMat,
    exhaustOffsets,
    rearWheelOffsets,
    dispose: () => {
      for (const geo of ownedGeos) geo.dispose();
      paintMat.dispose();
      secondaryMat.dispose();
      brakeLightMat.dispose();
      dangerRingMat.dispose();
    },
  };
}
