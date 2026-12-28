import * as THREE from 'three';

export interface RoadTextureSuite {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export function createAsphaltTextures(): RoadTextureSuite {
  const size = 1024;

  // 1. Albedo Canvas
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d')!;

  // Base dark warm-charcoal asphalt
  ctx.fillStyle = '#252931';
  ctx.fillRect(0, 0, size, size);

  // Subtle lane wear bands (darker worn rubber tracks)
  const laneCenters = [0.22, 0.42, 0.58, 0.78];
  for (const lc of laneCenters) {
    const x = lc * size;
    const grad = ctx.createLinearGradient(x - 62, 0, x + 62, 0);
    grad.addColorStop(0, 'rgba(14,16,21,0)');
    grad.addColorStop(0.28, 'rgba(12,14,18,0.42)');
    grad.addColorStop(0.5, 'rgba(28,31,38,0.12)');
    grad.addColorStop(0.72, 'rgba(12,14,18,0.42)');
    grad.addColorStop(1, 'rgba(14,16,21,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - 62, 0, 124, size);
  }

  // Deterministic asphalt aggregate noise
  let seed = 4219;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 42000; i += 1) {
    const x = Math.floor(nextRand() * size);
    const y = Math.floor(nextRand() * size);
    const v = nextRand();
    const bright = v > 0.5 ? 54 + Math.floor(v * 34) : 18 + Math.floor(v * 24);
    ctx.fillStyle = `rgb(${bright},${bright + 1},${bright + 4})`;
    ctx.fillRect(x, y, v > 0.85 ? 2 : 1, v > 0.9 ? 2 : 1);
  }

  // Subtle longitudinal tar seams
  ctx.strokeStyle = 'rgba(10, 12, 16, 0.55)';
  ctx.lineWidth = 3;
  for (const seamX of [size * 0.33, size * 0.67]) {
    ctx.beginPath();
    ctx.moveTo(seamX, 0);
    for (let y = 0; y <= size; y += 64) {
      ctx.lineTo(seamX + (nextRand() - 0.5) * 4, y);
    }
    ctx.stroke();
  }

  // Red & white apex rumble curbs on outermost UV edges (0..0.055 and 0.945..1.0)
  const curbW = Math.floor(size * 0.055);
  const stripeCount = 8;
  const stripeH = size / stripeCount;
  for (let i = 0; i < stripeCount; i += 1) {
    const isRed = i % 2 === 0;
    ctx.fillStyle = isRed ? '#d93d2b' : '#ebe6db';
    ctx.fillRect(0, i * stripeH, curbW, stripeH);
    ctx.fillRect(size - curbW, i * stripeH, curbW, stripeH);
    // Subtle dark groove between curb blocks
    ctx.fillStyle = 'rgba(15,15,20,0.4)';
    ctx.fillRect(0, i * stripeH, curbW, 3);
    ctx.fillRect(size - curbW, i * stripeH, curbW, 3);
  }

  // Crisp bright white shoulder border lines
  ctx.fillStyle = 'rgba(244, 240, 232, 0.88)';
  ctx.fillRect(curbW + 8, 0, 10, size);
  ctx.fillRect(size - curbW - 18, 0, 10, size);

  // Double golden-amber centerline
  ctx.fillStyle = '#f2b138';
  ctx.fillRect(size * 0.5 - 12, 0, 8, size);
  ctx.fillRect(size * 0.5 + 4, 0, 8, size);

  // Dashed lane dividers at 0.28 and 0.72
  ctx.fillStyle = 'rgba(242, 238, 228, 0.78)';
  const dashCount = 4;
  const dashPeriod = size / dashCount;
  for (let i = 0; i < dashCount; i += 1) {
    const y0 = i * dashPeriod + 26;
    const h = dashPeriod * 0.48;
    ctx.fillRect(size * 0.28 - 4, y0, 8, h);
    ctx.fillRect(size * 0.72 - 4, y0, 8, h);
  }

  // 2. Roughness Map (glossier in tire tracks, rougher on shoulders & paint)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = 512;
  roughCanvas.height = 512;
  const rctx = roughCanvas.getContext('2d')!;
  rctx.fillStyle = '#b4b4b4';
  rctx.fillRect(0, 0, 512, 512);
  for (const lc of laneCenters) {
    const x = lc * 512;
    const grad = rctx.createLinearGradient(x - 32, 0, x + 32, 0);
    grad.addColorStop(0, 'rgba(180,180,180,0)');
    grad.addColorStop(0.5, 'rgba(105,105,105,0.75)');
    grad.addColorStop(1, 'rgba(180,180,180,0)');
    rctx.fillStyle = grad;
    rctx.fillRect(x - 32, 0, 64, 512);
  }
  for (let i = 0; i < 12000; i += 1) {
    const x = Math.floor(nextRand() * 512);
    const y = Math.floor(nextRand() * 512);
    const g = 115 + Math.floor(nextRand() * 95);
    rctx.fillStyle = `rgb(${g},${g},${g})`;
    rctx.fillRect(x, y, 2, 2);
  }

  // 3. Bump Map
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 512;
  bumpCanvas.height = 512;
  const bctx = bumpCanvas.getContext('2d')!;
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 18000; i += 1) {
    const x = Math.floor(nextRand() * 512);
    const y = Math.floor(nextRand() * 512);
    const g = 75 + Math.floor(nextRand() * 110);
    bctx.fillStyle = `rgb(${g},${g},${g})`;
    bctx.fillRect(x, y, 2, 2);
  }
  // Raised rumble curb ribs
  const rCurbW = Math.floor(512 * 0.055);
  for (let i = 0; i < 16; i += 1) {
    bctx.fillStyle = i % 2 === 0 ? '#d8d8d8' : '#585858';
    bctx.fillRect(0, i * 32, rCurbW, 24);
    bctx.fillRect(512 - rCurbW, i * 32, rCurbW, 24);
  }

  const configure = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(colorCanvas, true),
    roughnessMap: configure(roughCanvas, false),
    bumpMap: configure(bumpCanvas, false),
  };
}

export function createVehicleLiveryTexture(
  baseHex: string,
  stripeHex: string,
  accentHex: string,
  style: 'racing' | 'pickup' | 'bus' | 'truck' | 'suv' | 'muscle',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle metallic clearcoat gradient
  const sheen = ctx.createLinearGradient(0, 0, 512, 512);
  sheen.addColorStop(0, 'rgba(255,255,255,0.12)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 512, 512);

  if (style === 'racing') {
    // Twin center racing stripes + carbon pin-stripes
    ctx.fillStyle = stripeHex;
    ctx.fillRect(214, 0, 34, 512);
    ctx.fillRect(264, 0, 34, 512);
    ctx.fillStyle = accentHex;
    ctx.fillRect(204, 0, 6, 512);
    ctx.fillRect(302, 0, 6, 512);
    // Number roundel
    ctx.fillStyle = '#f8f5ec';
    ctx.beginPath();
    ctx.arc(256, 256, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111520';
    ctx.font = '900 44px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('07', 256, 258);
  } else if (style === 'muscle') {
    ctx.fillStyle = stripeHex;
    ctx.fillRect(220, 0, 72, 512);
    ctx.fillStyle = accentHex;
    ctx.fillRect(210, 0, 6, 512);
    ctx.fillRect(296, 0, 6, 512);
  } else if (style === 'bus') {
    // Express transit horizontal livery bands
    ctx.fillStyle = stripeHex;
    ctx.fillRect(0, 290, 512, 62);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 352, 512, 18);
    ctx.fillRect(0, 276, 512, 10);
  } else if (style === 'truck') {
    // Corrugated freight ribs & hazard stripe
    for (let x = 0; x < 512; x += 24) {
      ctx.fillStyle = 'rgba(0,0,0,0.14)';
      ctx.fillRect(x, 0, 6, 512);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(x + 6, 0, 4, 512);
    }
    ctx.fillStyle = stripeHex;
    ctx.fillRect(0, 380, 512, 46);
    ctx.fillStyle = accentHex;
    for (let x = -512; x < 1024; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 426);
      ctx.lineTo(x + 24, 426);
      ctx.lineTo(x + 48, 380);
      ctx.lineTo(x + 24, 380);
      ctx.closePath();
      ctx.fill();
    }
  } else if (style === 'pickup') {
    // Baja side accent stripe
    ctx.fillStyle = stripeHex;
    ctx.fillRect(0, 320, 512, 34);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 354, 512, 14);
  } else if (style === 'suv') {
    // Tactical trim band
    ctx.fillStyle = stripeHex;
    ctx.fillRect(0, 360, 512, 42);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 348, 512, 8);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
