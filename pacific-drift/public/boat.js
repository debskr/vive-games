import * as T from 'three';

// Procedural 3D Hydrofoil Speedboat + Instanced Wake & Spray Particle System
export function createBoat(scene) {
  const root = new T.Group();
  scene.add(root);

  const hullGroup = new T.Group();
  root.add(hullGroup);

  // Materials (clearcoat glossy marine lacquer inspired by Web3D effects.md)
  const hullWhite = new T.MeshPhysicalMaterial({
    color: 0xf7f5ef,
    roughness: 0.16,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06
  });
  const hullNavy = new T.MeshPhysicalMaterial({
    color: 0x0e2a4a,
    roughness: 0.18,
    metalness: 0.25,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06
  });
  const accentOrange = new T.MeshPhysicalMaterial({
    color: 0xff7b29,
    roughness: 0.2,
    metalness: 0.15,
    clearcoat: 0.9
  });
  const teakMat = new T.MeshStandardMaterial({ color: 0xa66b3c, roughness: 0.68, metalness: 0.05 });
  const glassMat = new T.MeshPhysicalMaterial({
    color: 0x10283d,
    roughness: 0.06,
    metalness: 0.35,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.84
  });
  const chromeMat = new T.MeshStandardMaterial({ color: 0xd9e4ee, roughness: 0.18, metalness: 0.9 });
  const seatMat = new T.MeshStandardMaterial({ color: 0x243447, roughness: 0.6 });
  const foilMat = new T.MeshStandardMaterial({ color: 0x1f2d3b, roughness: 0.32, metalness: 0.72 });

  // Forward direction is -Z (Three.js convention)
  // 1. Sculpted Deep-V Hull (main body + pointed bow + chine keel)
  const mainBody = new T.Mesh(new T.BoxGeometry(2.1, 0.74, 3.7), hullWhite);
  mainBody.position.set(0, 0.38, 0.5);
  mainBody.castShadow = true;
  hullGroup.add(mainBody);

  // Tapered bow cone (4-sided pyramid rotated cleanly to meet deck)
  const bowGeo = new T.ConeGeometry(1.48, 2.55, 4);
  bowGeo.rotateY(Math.PI / 4);
  bowGeo.rotateX(-Math.PI / 2);
  bowGeo.scale(1.0, 0.5, 1.0);
  const bow = new T.Mesh(bowGeo, hullWhite);
  bow.position.set(0, 0.38, -2.62);
  bow.castShadow = true;
  hullGroup.add(bow);

  // Deep-V lower keel + navy waterline hull
  const lowerHull = new T.Mesh(new T.BoxGeometry(1.94, 0.42, 3.65), hullNavy);
  lowerHull.position.set(0, 0.06, 0.46);
  hullGroup.add(lowerHull);

  const lowerBowGeo = new T.ConeGeometry(1.36, 2.4, 4);
  lowerBowGeo.rotateY(Math.PI / 4);
  lowerBowGeo.rotateX(-Math.PI / 2);
  lowerBowGeo.scale(1.0, 0.34, 1.0);
  const lowerBow = new T.Mesh(lowerBowGeo, hullNavy);
  lowerBow.position.set(0, 0.08, -2.52);
  hullGroup.add(lowerBow);

  // Racing accent stripes along sides
  for (const side of [-1, 1]) {
    const stripe = new T.Mesh(new T.BoxGeometry(0.06, 0.14, 3.85), accentOrange);
    stripe.position.set(side * 1.05, 0.54, 0.32);
    hullGroup.add(stripe);
  }

  // Teak foredeck inlay & cockpit floor
  const foredeck = new T.Mesh(new T.BoxGeometry(1.58, 0.06, 1.7), teakMat);
  foredeck.position.set(0, 0.76, -1.05);
  hullGroup.add(foredeck);

  const cockpitDeck = new T.Mesh(new T.BoxGeometry(1.66, 0.06, 1.95), teakMat);
  cockpitDeck.position.set(0, 0.72, 0.92);
  hullGroup.add(cockpitDeck);

  // Wraparound tinted aerodynamic windshield
  const shieldFront = new T.Mesh(new T.BoxGeometry(1.78, 0.52, 0.1), glassMat);
  shieldFront.position.set(0, 0.98, -0.35);
  shieldFront.rotation.x = -0.62;
  hullGroup.add(shieldFront);
  for (const side of [-1, 1]) {
    const shieldSide = new T.Mesh(new T.BoxGeometry(0.08, 0.44, 1.15), glassMat);
    shieldSide.position.set(side * 0.88, 0.96, 0.16);
    shieldSide.rotation.z = side * 0.16;
    hullGroup.add(shieldSide);
  }

  // Dual racing seats + pilot helmet silhouette
  for (const sx of [-0.42, 0.42]) {
    const seatBack = new T.Mesh(new T.BoxGeometry(0.56, 0.62, 0.14), seatMat);
    seatBack.position.set(sx, 1.04, 1.16);
    seatBack.rotation.x = -0.18;
    const seatBase = new T.Mesh(new T.BoxGeometry(0.56, 0.16, 0.54), seatMat);
    seatBase.position.set(sx, 0.80, 0.92);
    hullGroup.add(seatBack, seatBase);
  }
  const pilotTorso = new T.Mesh(new T.CylinderGeometry(0.2, 0.24, 0.42, 10), accentOrange);
  pilotTorso.position.set(0.42, 1.06, 0.98);
  const pilotHelmet = new T.Mesh(new T.SphereGeometry(0.18, 12, 12), hullWhite);
  pilotHelmet.position.set(0.42, 1.34, 0.96);
  const pilotVisor = new T.Mesh(new T.BoxGeometry(0.24, 0.1, 0.16), glassMat);
  pilotVisor.position.set(0.42, 1.35, 0.84);
  hullGroup.add(pilotTorso, pilotHelmet, pilotVisor);

  // Sleek sport arch / rollbar with HDR port (red) & starboard (green) navigation beacons
  const arch = new T.Mesh(new T.TorusGeometry(0.95, 0.065, 8, 20, Math.PI), chromeMat);
  arch.position.set(0, 0.84, 1.48);
  arch.rotation.x = -0.32;
  hullGroup.add(arch);

  const portLight = new T.Mesh(
    new T.SphereGeometry(0.085, 8, 8),
    new T.MeshBasicMaterial({ color: new T.Color(4.0, 0.35, 0.25) })
  );
  portLight.position.set(-0.92, 1.32, 1.36);
  const stbdLight = new T.Mesh(
    new T.SphereGeometry(0.085, 8, 8),
    new T.MeshBasicMaterial({ color: new T.Color(0.25, 3.8, 0.9) })
  );
  stbdLight.position.set(0.92, 1.32, 1.36);
  const mastBeacon = new T.Mesh(
    new T.SphereGeometry(0.09, 8, 8),
    new T.MeshBasicMaterial({ color: new T.Color(3.6, 3.0, 1.6) })
  );
  mastBeacon.position.set(0, 1.78, 1.2);
  hullGroup.add(portLight, stbdLight, mastBeacon);

  // Subtle hydrofoil struts under the hull
  const frontWing = new T.Mesh(new T.BoxGeometry(2.45, 0.06, 0.34), foilMat);
  frontWing.position.set(0, -0.34, -0.5);
  const rearWing = new T.Mesh(new T.BoxGeometry(1.75, 0.05, 0.26), foilMat);
  rearWing.position.set(0, -0.32, 1.75);
  for (const [sx, sz] of [[-0.7, -0.5], [0.7, -0.5], [0, 1.75]]) {
    const strut = new T.Mesh(new T.BoxGeometry(0.08, 0.42, 0.24), foilMat);
    strut.position.set(sx, -0.14, sz);
    hullGroup.add(strut);
  }
  hullGroup.add(frontWing, rearWing);

  // Articulated twin outboard hydro-jets + glowing HDR boost plumes
  const thrusters = [];
  const boostMat = new T.MeshBasicMaterial({
    color: new T.Color(0.6, 3.8, 5.2),
    transparent: true,
    opacity: 0.0,
    blending: T.AdditiveBlending,
    depthWrite: false
  });
  const boostCoreMat = new T.MeshBasicMaterial({
    color: new T.Color(4.5, 2.8, 0.8),
    transparent: true,
    opacity: 0.0,
    blending: T.AdditiveBlending,
    depthWrite: false
  });
  for (const sx of [-0.52, 0.52]) {
    const pod = new T.Group();
    pod.position.set(sx, 0.42, 2.42);
    const housing = new T.Mesh(new T.BoxGeometry(0.36, 0.62, 0.58), hullNavy);
    const cowl = new T.Mesh(new T.BoxGeometry(0.38, 0.18, 0.52), accentOrange);
    cowl.position.y = 0.24;
    const nozzle = new T.Mesh(new T.CylinderGeometry(0.13, 0.16, 0.28, 10), chromeMat);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(0, -0.1, 0.34);

    const flame = new T.Mesh(new T.ConeGeometry(0.24, 2.2, 10), boostMat);
    flame.rotation.x = Math.PI / 2;
    flame.position.set(0, -0.1, 1.5);
    const flameCore = new T.Mesh(new T.ConeGeometry(0.13, 1.4, 8), boostCoreMat);
    flameCore.rotation.x = Math.PI / 2;
    flameCore.position.set(0, -0.1, 1.15);

    pod.add(housing, cowl, nozzle, flame, flameCore);
    hullGroup.add(pod);
    thrusters.push({ pod, flame, flameCore });
  }

  // Subtle floating 3D waypoint chevron above the boat pointing toward next gate
  const compassRig = new T.Group();
  compassRig.position.set(0, 2.75, 0);
  root.add(compassRig);
  const arrowGeo = new T.ConeGeometry(0.26, 0.72, 4);
  arrowGeo.rotateX(-Math.PI / 2);
  const compassArrow = new T.Mesh(
    arrowGeo,
    new T.MeshBasicMaterial({ color: new T.Color(4.2, 2.4, 0.45) })
  );
  compassArrow.position.set(0, 0, -1.45);
  compassRig.add(compassArrow);

  // --- Instanced Wake Foam & Water Spray Particle System (1 draw call!) ---
  const MAX_P = 220;
  const pGeo = new T.DodecahedronGeometry(0.32, 0);
  const pMat = new T.MeshBasicMaterial({
    color: 0xeef8ff,
    transparent: true,
    opacity: 0.74,
    depthWrite: false
  });
  const particles = new T.InstancedMesh(pGeo, pMat, MAX_P);
  particles.frustumCulled = false;
  scene.add(particles);

  const pool = Array.from({ length: MAX_P }, () => ({
    x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, size: 0.4, drag: 1.5
  }));
  let cursor = 0;
  const pDummy = new T.Object3D();
  const pColor = new T.Color();

  function spawnParticle(x, y, z, vx, vy, vz, maxLife, size, colorHex = 0xf0f9ff) {
    const p = pool[cursor];
    cursor = (cursor + 1) % MAX_P;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = maxLife;
    p.maxLife = maxLife;
    p.size = size;
    pColor.setHex(colorHex);
    particles.setColorAt(cursor === 0 ? MAX_P - 1 : cursor - 1, pColor);
    if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
  }

  function resetParticles() {
    for (let i = 0; i < MAX_P; i++) {
      pool[i].life = 0;
      pDummy.position.set(0, -100, 0);
      pDummy.scale.setScalar(0.001);
      pDummy.updateMatrix();
      particles.setMatrixAt(i, pDummy.matrix);
    }
    particles.instanceMatrix.needsUpdate = true;
  }
  resetParticles();

  function emitSprayBurst(x, y, z, count = 18, spread = 7, colorHex = 0xf4fbff) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.4 + Math.random() * spread;
      spawnParticle(
        x + (Math.random() - 0.5) * 1.4,
        y + 0.3,
        z + (Math.random() - 0.5) * 1.4,
        Math.cos(a) * r,
        2.5 + Math.random() * 5.2,
        Math.sin(a) * r,
        0.55 + Math.random() * 0.45,
        0.55 + Math.random() * 0.75,
        colorHex
      );
    }
  }

  let wakeAcc = 0;
  function stepParticles(dt, state) {
    const speedAbs = Math.abs(state.speed);
    if (state.inWater && speedAbs > 3.2) {
      wakeAcc += dt * (18 + speedAbs * 2.4);
      const sinY = Math.sin(state.yaw);
      const cosY = Math.cos(state.yaw);
      const fx = -sinY, fz = -cosY;
      const rx = cosY, rz = -sinY;

      while (wakeAcc >= 1) {
        wakeAcc -= 1;
        const side = Math.random() > 0.5 ? 1 : -1;
        const sternX = state.x - fx * 2.35 + rx * side * (0.75 + Math.random() * 0.35);
        const sternZ = state.z - fz * 2.35 + rz * side * (0.75 + Math.random() * 0.35);
        const sprayBoost = state.boosting ? 1.55 : 1.0;
        const carve = Math.abs(state.steerVisual) * 5.5;
        spawnParticle(
          sternX,
          state.y + 0.12,
          sternZ,
          rx * side * (1.6 + carve + Math.random() * 1.6) - fx * 2.4,
          0.9 + Math.random() * (1.2 + speedAbs * 0.09) * sprayBoost,
          rz * side * (1.6 + carve + Math.random() * 1.6) - fz * 2.4,
          0.55 + Math.random() * 0.55,
          (0.45 + Math.min(0.85, speedAbs * 0.022)) * (state.boosting ? 1.2 : 1.0),
          state.boosting ? 0x9ef6ff : 0xf2faff
        );
      }
    }

    for (let i = 0; i < MAX_P; i++) {
      const p = pool[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        pDummy.position.set(0, -100, 0);
        pDummy.scale.setScalar(0.001);
        pDummy.updateMatrix();
        particles.setMatrixAt(i, pDummy.matrix);
        continue;
      }
      p.vy -= 9.5 * dt;
      p.vx *= Math.max(0, 1 - 1.6 * dt);
      p.vz *= Math.max(0, 1 - 1.6 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = p.life / p.maxLife;
      const sc = p.size * (0.35 + 0.95 * (1 - t)) * Math.min(1, t * 2.5);
      pDummy.position.set(p.x, p.y, p.z);
      pDummy.scale.setScalar(Math.max(0.01, sc));
      pDummy.rotation.set(p.life * 2, p.life * 3, 0);
      pDummy.updateMatrix();
      particles.setMatrixAt(i, pDummy.matrix);
    }
    particles.instanceMatrix.needsUpdate = true;
  }

  function updateVisuals(x, y, z, yaw, pitch, roll, steerVisual, boostAmt, time, nextGatePos) {
    root.position.set(x, y, z);
    root.rotation.set(0, yaw, 0);
    hullGroup.rotation.set(pitch, 0, roll);

    // Thruster steering & boost flame pulse
    const pulse = 0.85 + 0.25 * Math.sin(time * 42);
    boostMat.opacity = boostAmt * 0.72;
    boostCoreMat.opacity = boostAmt * 0.92;
    for (const t of thrusters) {
      t.pod.rotation.y = -steerVisual * 0.55;
      t.flame.scale.set(0.7 + boostAmt * 0.5, 0.4 + boostAmt * 1.3 * pulse, 0.7 + boostAmt * 0.5);
      t.flameCore.scale.set(0.6 + boostAmt * 0.4, 0.4 + boostAmt * 1.15 * pulse, 0.6 + boostAmt * 0.4);
    }

    // 3D floating compass chevron smoothly points to next gate
    if (nextGatePos) {
      compassRig.visible = true;
      const dx = nextGatePos.x - x;
      const dz = nextGatePos.z - z;
      const targetYaw = Math.atan2(-dx, -dz);
      compassRig.rotation.y = targetYaw - yaw;
      compassRig.position.y = 2.65 + Math.sin(time * 4.5) * 0.14;
    } else {
      compassRig.visible = false;
    }
  }

  return { root, updateVisuals, stepParticles, emitSprayBurst, resetParticles };
}
