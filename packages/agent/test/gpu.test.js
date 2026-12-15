import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gpuCandidates, pickGpu, isAcceptable, coherentCores } from '../src/gpu.js';
import { generateFingerprint } from '../src/fingerprint.js';

test('descarta renderizadores por software, variantes raras y Direct3D en Mac', () => {
  assert.equal(isAcceptable('windows', 'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0), or similar'), false);
  assert.equal(isAcceptable('linux', 'llvmpipe, or similar'), false);
  assert.equal(isAcceptable('windows', 'ANGLE (Intel, Intel(R) HD Graphics Direct3D11 vs_4_0 ps_4_0)'), false);
  assert.equal(isAcceptable('macos', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar'), false);
  assert.equal(isAcceptable('macos', 'Apple M1, or similar'), true);
  for (const os of ['windows', 'macos', 'linux']) {
    const list = gpuCandidates(os);
    assert.ok(list.length > 0);
    assert.ok(Math.abs(list.reduce((s, g) => s + g.share, 0) - 1) < 1e-9);
    assert.ok(list.every((g) => isAcceptable(os, g.renderer)));
  }
});

test('pickGpu respeta la distribución y los núcleos de Apple Silicon son reales', () => {
  assert.deepEqual(pickGpu('windows', () => 0), { vendor: gpuCandidates('windows')[0].vendor, renderer: gpuCandidates('windows')[0].renderer });
  assert.equal(coherentCores('macos', 'Apple M1, or similar', 4), 8);
  assert.equal(coherentCores('macos', 'Apple M1, or similar', 16), 12);
  assert.equal(coherentCores('windows', 'X, or similar', 16), 16);
});

test('las huellas generadas usan GPUs aceptables', async () => {
  for (const os of ['windows', 'macos']) {
    for (let i = 0; i < 5; i++) {
      const fp = await generateFingerprint(os);
      assert.ok(isAcceptable(os, fp.config['webGl:renderer']), fp.config['webGl:renderer']);
      const w = fp.config['screen.width'];
      assert.ok(w >= 1280 && w <= 2560, `pantalla ${w}`);
    }
  }
});
