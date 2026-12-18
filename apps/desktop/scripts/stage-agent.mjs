// Prepara lo que el instalador lleva junto a la app (apps/desktop/build-res):
//   agent/        código del agente (src + package.json)
//   node_modules/ sus dependencias de producción, con las versiones exactas del package-lock.json
//   node/node(.exe) el Node que ejecuta el agente (los módulos nativos, como better-sqlite3, lo necesitan)
// Las dependencias se instalan en una carpeta temporal con `npm ci`, para no tocar las del repositorio.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(desktop, '../..');
const out = path.join(desktop, 'build-res');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'melcamu-stage-'));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'agent'), { recursive: true });
fs.mkdirSync(path.join(out, 'node'), { recursive: true });

// 1) Dependencias de producción del agente, según el lockfile.
fs.copyFileSync(path.join(repo, 'package.json'), path.join(tmp, 'package.json'));
fs.copyFileSync(path.join(repo, 'package-lock.json'), path.join(tmp, 'package-lock.json'));
fs.mkdirSync(path.join(tmp, 'packages/agent'), { recursive: true });
fs.copyFileSync(path.join(repo, 'packages/agent/package.json'), path.join(tmp, 'packages/agent/package.json'));
execFileSync('npm', ['ci', '--omit=dev', '--workspace=@melcamu/agent', '--include-workspace-root=false', '--no-audit', '--no-fund'], {
  cwd: tmp,
  stdio: 'inherit',
  shell: true,
});
fs.cpSync(path.join(tmp, 'node_modules'), path.join(out, 'node_modules'), { recursive: true });

// 2) Código del agente (sin pruebas).
fs.cpSync(path.join(repo, 'packages/agent/src'), path.join(out, 'agent/src'), { recursive: true });
fs.copyFileSync(path.join(repo, 'packages/agent/package.json'), path.join(out, 'agent/package.json'));

// 3) Node que ejecuta el agente: el mismo con el que se lanza este script.
fs.copyFileSync(process.execPath, path.join(out, 'node', process.platform === 'win32' ? 'node.exe' : 'node'));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`Agente preparado en ${out}`);
