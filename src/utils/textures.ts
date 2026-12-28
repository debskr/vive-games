import * as THREE from 'three';

export interface CitadelTextures {
  deckAlbedo: THREE.CanvasTexture;
  deckBump: THREE.CanvasTexture;
  deckRoughness: THREE.CanvasTexture;
  metalBump: THREE.CanvasTexture;
  medallionMap: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

function deterministicHash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function createCitadelTextures(): CitadelTextures {
  const deckAlbedo = createDeckAlbedo();
  const deckBump = createDeckBump();
  const deckRoughness = createDeckRoughness();
  const metalBump = createBrushedMetalBump();
  const medallionMap = createSolarMedallionTexture();
  const contactShadow = createContactShadowTexture();

  for (const tex of [deckAlbedo, deckBump, deckRoughness, metalBump]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }

  return {
    deckAlbedo,
    deckBump,
    deckRoughness,
    metalBump,
    medallionMap,
    contactShadow,
    dispose: () => {
      deckAlbedo.dispose();
      deckBump.dispose();
      deckRoughness.dispose();
      metalBump.dispose();
      medallionMap.dispose();
      contactShadow.dispose();
    },
  };
}

function createDeckAlbedo(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Warm slate-basalt base
  ctx.fillStyle = '#252a33';
  ctx.fillRect(0, 0, size, size);

  // Subtle architectural tile variation (4x4 plates)
  const tile = size / 4;
  for (let gx = 0; gx < 4; gx += 1) {
    for (let gy = 0; gy < 4; gy += 1) {
      const v = deterministicHash(gx + 3, gy + 7);
      const shade = Math.floor(33 + v * 12);
      ctx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 12})`;
      ctx.fillRect(gx * tile + 3, gy * tile + 3, tile - 6, tile - 6);

      // Corner rivet accents
      ctx.fillStyle = 'rgba(218, 174, 102, 0.22)';
      ctx.fillRect(gx * tile + 8, gy * tile + 8, 4, 4);
      ctx.fillRect((gx + 1) * tile - 12, (gy + 1) * tile - 12, 4, 4);
    }
  }

  // Fine mineral grain
  for (let i = 0; i < 1800; i += 1) {
    const x = Math.floor(deterministicHash(i, 1) * size);
    const y = Math.floor(deterministicHash(i, 2) * size);
    const alpha = 0.03 + deterministicHash(i, 3) * 0.05;
    ctx.fillStyle = i % 2 === 0 ? `rgba(255,244,224,${alpha})` : `rgba(8,10,16,${alpha})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Panel seams
  ctx.strokeStyle = '#12161d';
  ctx.lineWidth = 4;
  for (let i = 0; i <= 4; i += 1) {
    const pos = i * tile;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  // Diagonal brass conduit inlay lines
  ctx.strokeStyle = 'rgba(224, 169, 88, 0.28)';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, size - 20, size - 20);
  ctx.beginPath();
  ctx.moveTo(0, size * 0.5);
  ctx.lineTo(size, size * 0.5);
  ctx.moveTo(size * 0.5, 0);
  ctx.lineTo(size * 0.5, size);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(6, 6);
  tex.anisotropy = 4;
  return tex;
}

function createDeckBump(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#a0a0a0';
  ctx.fillRect(0, 0, size, size);

  const tile = size / 4;
  ctx.strokeStyle = '#252525';
  ctx.lineWidth = 5;
  for (let i = 0; i <= 4; i += 1) {
    const pos = i * tile;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  ctx.strokeStyle = '#d4d4d4';
  ctx.lineWidth = 2;
  for (let gx = 0; gx < 4; gx += 1) {
    for (let gy = 0; gy < 4; gy += 1) {
      ctx.strokeRect(gx * tile + 5, gy * tile + 5, tile - 10, tile - 10);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.repeat.set(6, 6);
  return tex;
}

function createDeckRoughness(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#b4b4b4';
  ctx.fillRect(0, 0, size, size);

  const tile = size / 4;
  for (let gx = 0; gx < 4; gx += 1) {
    for (let gy = 0; gy < 4; gy += 1) {
      const r = Math.floor(148 + deterministicHash(gx + 11, gy + 19) * 46);
      ctx.fillStyle = `rgb(${r},${r},${r})`;
      ctx.fillRect(gx * tile + 2, gy * tile + 2, tile - 4, tile - 4);
    }
  }

  // Polished metallic inlay strips have lower roughness
  ctx.strokeStyle = '#4c4c4c';
  ctx.lineWidth = 3;
  ctx.strokeRect(5, 5, size - 10, size - 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.repeat.set(6, 6);
  return tex;
}

function createBrushedMetalBump(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 2) {
    const shade = Math.floor(110 + deterministicHash(y, 42) * 38);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(0, y, size, 1);
  }

  ctx.strokeStyle = '#383838';
  ctx.lineWidth = 3;
  ctx.strokeRect(6, 6, size - 12, size - 12);

  const tex = new THREE.CanvasTexture(canvas);
  tex.repeat.set(2, 2);
  return tex;
}

function createSolarMedallionTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Outer compass ring
  ctx.strokeStyle = 'rgba(244, 189, 86, 0.82)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(c, c, 224, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(56, 224, 255, 0.62)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(c, c, 198, 0, Math.PI * 2);
  ctx.stroke();

  // Inner solar star ticks
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2;
    const major = i % 2 === 0;
    const r0 = major ? 120 : 162;
    const r1 = 220;
    ctx.strokeStyle = major ? 'rgba(244, 189, 86, 0.85)' : 'rgba(56, 224, 255, 0.45)';
    ctx.lineWidth = major ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0);
    ctx.lineTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Center octagonal ring
  ctx.strokeStyle = 'rgba(244, 189, 86, 0.9)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  for (let i = 0; i <= 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = c + Math.cos(a) * 92;
    const y = c + Math.sin(a) * 92;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(6, 9, 14, 0.65)');
  grad.addColorStop(0.55, 'rgba(6, 9, 14, 0.28)');
  grad.addColorStop(1, 'rgba(6, 9, 14, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
