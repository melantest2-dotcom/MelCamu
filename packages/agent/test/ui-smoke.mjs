// Prueba de humo de la interfaz: abre la app con --remote-debugging-port=9333 y ejecuta
// node test/ui-smoke.mjs <carpeta-para-capturas>
import { chromium } from 'playwright-core';
const S = process.argv[2];
let browser;
for (let i = 0; i < 30; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:9333'); break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
const page = browser.contexts()[0].pages().find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('.app', { timeout: 30000 });
await page.screenshot({ path: `${S}/ui-empty.png` });
// crear carpeta no (usa prompt); crear perfil
await page.click('text=+ Nuevo perfil');
await page.fill('.modal input', 'Cliente A - cuenta 1');
await page.fill('.modal input >> nth=1', 'ads, cliente-a');
await page.click('.modal-foot .btn-primary');
await page.waitForSelector('text=Cliente A - cuenta 1');
await page.click('text=Creación masiva');
await page.fill('.modal input[type=number]', '4');
await page.fill('.modal textarea', '10.0.0.1:8080\n10.0.0.2:8080:user:pass');
await page.click('.modal-foot .btn-primary');
await page.waitForSelector('text=Perfil 5', { timeout: 20000 });
await page.waitForTimeout(500);
await page.screenshot({ path: `${S}/ui-list.png` });
// abrir el primer perfil (sin proxy)
const row = page.locator('tr', { hasText: 'Cliente A - cuenta 1' });
await row.locator('text=Iniciar').click();
await row.locator('.badge-running').waitFor({ timeout: 60000 });
await page.screenshot({ path: `${S}/ui-running.png` });
await row.locator('.name-cell').click();
await page.waitForSelector('.fp-box');
await page.screenshot({ path: `${S}/ui-edit.png` });
await page.keyboard.press('Escape');
await page.click('.nav-item >> text=Proxies');
await page.waitForTimeout(400);
await page.screenshot({ path: `${S}/ui-proxies.png` });
await page.click('.nav-item >> text=Historial');
await page.waitForTimeout(400);
await page.screenshot({ path: `${S}/ui-activity.png` });
await page.click('.nav-item >> text=Perfiles');
await row.locator('text=Cerrar').click();
await row.locator('text=Cerrado').waitFor({ timeout: 30000 });
console.log('UI OK');
await browser.close();
