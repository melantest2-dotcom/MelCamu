// Prueba de humo de la 2FA en la interfaz. Requiere: servidor limpio en 127.0.0.1:8797 y la app abierta
// con --remote-debugging-port=9336. Uso: node test/ui-2fa-smoke.mjs <carpeta-capturas> <carpeta-datos-de-la-app>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { totpCode } from '../../server/src/totp.js';
const [S, D] = process.argv.slice(2);
let browser;
for (let i = 0; i < 40; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:9336'); break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
const ctx = browser.contexts()[0];
const page = ctx.pages()[0] ?? await ctx.waitForEvent('page');
await page.waitForSelector('.app', { timeout: 30000 });
await page.click('.nav-item >> text=Equipo y nube');
await page.click('text=¿No tienes cuenta? Crea una');
await page.fill('input >> nth=0', 'http://127.0.0.1:8797');
await page.fill('input[type=email]', 'ana@agencia.com');
await page.fill('input[type=password]', 'ana-contraseña-larga');
await page.click('button:has-text("Crear cuenta")');
await page.waitForSelector('text=Protegida por el sistema operativo', { timeout: 30000 });
console.log('device-key.bin existe:', fs.existsSync(`${D}/device-key.bin`), '· cloud-device.key existe:', fs.existsSync(`${D}/cloud-device.key`));
await page.click('.card button:has-text("Activar")');
await page.waitForSelector('.tfa-setup img');
await page.screenshot({ path: `${S}/ui-2fa-setup.png` });
const secret = (await page.locator('.secret').innerText()).replace(/\s/g, '');
await page.fill('.tfa-setup input', totpCode(secret));
await page.click('button:has-text("Confirmar")');
await page.waitForSelector('.recovery-grid');
await page.screenshot({ path: `${S}/ui-2fa-recovery.png` });
await page.click('button:has-text("Ya los guardé")');
await page.waitForSelector('text=Activada.');
// cerrar sesión y volver a entrar con código
await page.click('button:has-text("Cerrar sesión")');
await page.fill('input[type=email]', 'ana@agencia.com');
await page.fill('input[type=password]', 'ana-contraseña-larga');
await page.click('button:has-text("Iniciar sesión")');
await page.waitForSelector('text=Código de verificación');
await page.screenshot({ path: `${S}/ui-2fa-login.png` });
await page.fill('input[autocomplete=one-time-code]', totpCode(secret, Date.now() + 30000));
await page.click('button:has-text("Iniciar sesión")');
await page.waitForSelector('text=Conectado como', { timeout: 30000 });
console.log('UI 2FA OK');
await browser.close();
