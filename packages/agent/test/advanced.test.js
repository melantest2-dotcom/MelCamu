import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAdvanced, normalizeAdvanced } from '../src/advanced.js';

const base = () => ({
  'navigator.userAgent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:152.0) Gecko/20100101 Firefox/152.0',
  'navigator.platform': 'Win32',
  'navigator.hardwareConcurrency': 8,
  'screen.width': 1920,
  'screen.height': 1080,
  'canvas:seed': 5,
  'webrtc:ipv4': '1.2.3.4',
  timezone: 'America/Lima',
});

test('versión concreta de Firefox en el agente de usuario', () => {
  const { config } = applyAdvanced(base(), {}, { userAgent: { mode: 'version', version: 140 } });
  assert.equal(config['navigator.userAgent'], 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0');
  assert.equal(config['headers.User-Agent'], config['navigator.userAgent']);
});

test('plataforma manual cambia platform y oscpu', () => {
  const { config } = applyAdvanced(base(), {}, { platform: { mode: 'manual', value: 'MacIntel' } });
  assert.equal(config['navigator.platform'], 'MacIntel');
  assert.equal(config['navigator.oscpu'], 'Intel Mac OS X 10.15');
});

test('modos real y apagado quitan el valor falso', () => {
  const prefs = {};
  const { config } = applyAdvanced(base(), prefs, {
    canvas: { mode: 'real' },
    webrtc: { mode: 'off' },
    timezone: { mode: 'real' },
    hardwareConcurrency: { mode: 'real' },
    screen: { mode: 'manual', width: 1600, height: 1200 },
  });
  assert.equal(config['canvas:seed'], undefined);
  assert.equal(config['webrtc:ipv4'], undefined);
  assert.equal(prefs['media.peerconnection.enabled'], false);
  assert.equal(config.timezone, undefined);
  assert.equal(config['navigator.hardwareConcurrency'], undefined);
  assert.deepEqual([config['screen.width'], config['screen.height'], config['screen.availHeight']], [1600, 1200, 1160]);
});

test('validaciones', () => {
  assert.throws(() => normalizeAdvanced({ userAgent: { mode: 'manual', value: 'Chrome/120' } }), /Firefox/);
  assert.throws(() => normalizeAdvanced({ platform: { mode: 'manual', value: 'iPhone' } }), /Plataforma/);
  assert.throws(() => normalizeAdvanced({ timezone: { mode: 'manual', value: 'Marte/Base' } }), /Zona horaria/);
  assert.throws(() => normalizeAdvanced({ canvas: { mode: 'manual' } }), /Modo/);
  assert.equal(normalizeAdvanced({ userAgent: { mode: 'version', version: 999 } }).userAgent.version, 200);
});
