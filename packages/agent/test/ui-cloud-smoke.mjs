// Prueba de humo de la nube en la interfaz. Requiere: servidor en 127.0.0.1:8799 y la app abierta con
// --remote-debugging-port=9335 y datos limpios. Uso: node test/ui-cloud-smoke.mjs <carpeta-para-capturas>
import { chromium } from 'playwright-core';
import { CloudClient } from '../src/cloud/client.js';
import * as C from '../src/cloud/crypto.js';
const S = process.argv[2];
const SERVER = 'http://127.0.0.1:8799';
// Segunda cuenta creada directamente contra el servidor.
{
  const c = new CloudClient(SERVER); const salt = C.newSalt();
  const { authHash, encKey } = await C.deriveAccountKeys('beto-contraseña-larga', salt);
  await c.post('/v1/auth/register', { email: 'beto@agencia.com', authHash, kdfSalt: salt, kdfParams: C.DEFAULT_KDF, ...C.generateUserKeys(encKey) }).catch(() => {});
}
let browser;
for (let i = 0; i < 40; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:9335'); break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
const ctx = browser.contexts()[0];
const page = ctx.pages()[0] ?? await ctx.waitForEvent('page');
await page.waitForSelector('.app', { timeout: 30000 });
await page.reload(); await page.waitForSelector('.app');
const answer = async (text) => { await page.fill('.modal input', text); await page.click('.modal-foot .btn-primary'); };
await page.click('.nav-item >> text=Equipo y nube');
if (!(await page.locator('text=Conectado como').count())) {
  await page.click('text=¿No tienes cuenta? Crea una');
  await page.fill('input >> nth=0', SERVER);
  await page.fill('input[type=email]', 'ana@agencia.com');
  await page.fill('input[type=password]', 'ana-contraseña-larga');
  await page.click('button:has-text("Crear cuenta")');
  await page.waitForSelector('text=Conectado como', { timeout: 30000 });
}
await page.click('text=+ Nuevo espacio');
await answer('Agencia Lima');
await page.waitForSelector('text=Miembros · Agencia Lima');
await page.fill('input[type=email]', 'beto@agencia.com');
await page.click('button:has-text("Agregar miembro")');
await page.waitForSelector('td:has-text("beto@agencia.com")');
// carpeta de la nube y acceso
await page.click('.nav-item >> text=Perfiles');
await page.click('.folders-head .icon-btn');
await answer('Cliente A');
await page.waitForSelector('.folder:has-text("Cliente A")');
await page.click('.nav-item >> text=Equipo y nube');
await page.waitForSelector('text=Acceso por carpeta');
await page.click('input[aria-label="Cliente A · beto@agencia.com"]');
await page.waitForSelector('input[aria-label="Cliente A · beto@agencia.com"]:checked');
await page.screenshot({ path: `${S}/ui-team.png` });
// perfil en la nube
await page.click('.nav-item >> text=Perfiles');
await page.click('.folder:has-text("Cliente A")');
await page.click('text=+ Nuevo perfil');
await page.fill('.modal input', 'Cuenta ads 1');
await page.click('.modal-foot .btn-primary');
const row = page.locator('tr', { hasText: 'Cuenta ads 1' });
await row.waitFor();
await row.locator('text=Iniciar').click();
await row.locator('.badge-running').waitFor({ timeout: 90000 });
await page.screenshot({ path: `${S}/ui-cloud-running.png` });
await row.locator('text=Cerrar').click();
await row.locator('text=Cerrado').waitFor({ timeout: 90000 });
await page.waitForTimeout(500);
await page.screenshot({ path: `${S}/ui-cloud-list.png` });
await page.click('.nav-item >> text=Historial');
await page.waitForSelector('text=Subió los datos del perfil', { timeout: 10000 });
await page.screenshot({ path: `${S}/ui-cloud-activity.png` });
console.log('UI NUBE OK');
await browser.close();
