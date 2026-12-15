// Modo desarrollo: levanta Vite y abre Electron apuntando a él.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configFile: path.join(root, 'vite.config.mjs') });
await server.listen();
const url = server.resolvedUrls.local[0];
console.log(`Vite en ${url}`);

const electron = createRequire(import.meta.url)('electron');
const child = spawn(electron, ['.'], { cwd: root, stdio: 'inherit', env: { ...process.env, VITE_DEV_URL: url } });
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
