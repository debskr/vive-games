import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';

type CanvasSample = {
  ok: boolean;
  reason: string;
  variance?: number;
  colorBuckets?: number;
};

const SHOT_DIR = path.resolve(process.cwd(), 'test-screenshots');

async function sampleCanvas(page: import('@playwright/test').Page): Promise<CanvasSample> {
  const canvas = page.locator('#game-canvas');
  const box = await canvas.boundingBox();
  if (!box || box.width < 32 || box.height < 32) {
    return { ok: false, reason: 'canvas-too-small' };
  }

  const buffer = await page.screenshot({ animations: 'disabled' });
  const png = PNG.sync.read(buffer);
  let min = 255;
  let max = 0;
  let alphaPixels = 0;
  const buckets = new Set<string>();
  const stride = Math.max(1, Math.floor((png.width * png.height) / 4096));

  for (let pixel = 0; pixel < png.width * png.height; pixel += stride) {
    const offset = pixel * 4;
    const r = png.data[offset];
    const g = png.data[offset + 1];
    const b = png.data[offset + 2];
    const a = png.data[offset + 3];
    min = Math.min(min, r, g, b);
    max = Math.max(max, r, g, b);
    if (a > 0) alphaPixels += 1;
    buckets.add(`${r >> 4},${g >> 4},${b >> 4},${a >> 6}`);
  }

  const variance = max - min;
  return {
    ok: alphaPixels > 256 && (variance > 12 || buckets.size > 6),
    reason: 'sampled',
    variance,
    colorBuckets: buckets.size,
  };
}

test('Roadbender renders head-on reverse-chase 3D highway, curves & hills with real inputs, drops flip cubes, and reaches Game Over', async ({ page }, testInfo) => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const prefix = testInfo.project.name.includes('mobile') ? 'mobile' : 'desktop';

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('#game-canvas')).toBeVisible();
  await expect(page.locator('#start-button')).toBeVisible();
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10);

  // 1. Live animated head-on Title scene
  const titleSample = await sampleCanvas(page);
  expect(titleSample, JSON.stringify(titleSample)).toMatchObject({ ok: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${prefix}-01-title.png`) });

  // 2. Start game via real button click
  await page.locator('#start-button').click();
  await page.waitForFunction(() => window.__THREE_GAME_DIAGNOSTICS__?.phase === 'playing');
  await page.waitForTimeout(400);

  // 3. Steer curves + hills & drop green hazard cubes with real desktop or mobile touch controls
  if (testInfo.project.name.includes('mobile')) {
    const pad = page.locator('#touch-pad');
    await expect(pad).toBeVisible();
    const box = await pad.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.88, box.y + box.height * 0.15, { steps: 6 });
      await page.waitForTimeout(420);
      await page.mouse.move(box.x + box.width * 0.14, box.y + box.height * 0.85, { steps: 6 });
      await page.waitForTimeout(420);
      await page.mouse.up();
    }
    await page.locator('#touch-cube-btn').click();
  } else {
    await page.keyboard.down('KeyD');
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(420);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
    await page.keyboard.down('KeyA');
    await page.keyboard.down('KeyS');
    await page.keyboard.press('Space');
    await page.waitForTimeout(420);
    await page.keyboard.up('KeyA');
    await page.keyboard.up('KeyS');
  }

  const activeDiag = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__);
  expect(activeDiag).toBeTruthy();
  expect(Math.abs(activeDiag!.roadBend)).toBeGreaterThan(0.05);
  expect(activeDiag!.activeCars + activeDiag!.fallingCars + activeDiag!.wreckedCars).toBeGreaterThan(0);

  const activeSample = await sampleCanvas(page);
  expect(activeSample, JSON.stringify(activeSample)).toMatchObject({ ok: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${prefix}-02-active.png`) });

  // 4. Deterministic Flip-Cube + Hill Crest Showcase state
  await page.evaluate(async () => {
    window.__THREE_GAME_TEST_HOOKS__?.seed(42);
    await window.__THREE_GAME_TEST_HOOKS__?.setState('whip');
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(SHOT_DIR, `${prefix}-03-flip-cubes.png`) });

  // 5. Deterministic Game Over (All Cars Destroyed) state + instant Play Again
  await page.evaluate(async () => {
    await window.__THREE_GAME_TEST_HOOKS__?.setState('gameover');
  });
  await expect(page.locator('#end-title')).toHaveText('GAME OVER');
  await page.screenshot({ path: path.join(SHOT_DIR, `${prefix}-04-gameover.png`) });

  await page.locator('#replay-button').click();
  await page.waitForFunction(() => window.__THREE_GAME_DIAGNOSTICS__?.phase === 'playing');

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
