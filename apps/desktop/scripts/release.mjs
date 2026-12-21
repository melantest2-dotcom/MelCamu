// Publica una versión de Windows: compila el instalador, comprueba los archivos y crea el release
// marcado como «Latest» (la app busca ahí las actualizaciones).
//
//   node scripts/release.mjs 0.1.4            publica
//   node scripts/release.mjs 0.1.4 --dry-run  solo compila y comprueba; no sube nada
//
// Requisitos: árbol de git limpio, gh autenticado, etiqueta vX.Y.Z que no exista.
// macOS y Linux los compila el workflow de GitHub Actions al crear la etiqueta.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(desktop, '../..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const version = args.find((a) => !a.startsWith('--'));

const die = (msg) => {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
};
// Solo npm (npm.cmd en Windows) necesita shell; con shell los argumentos con espacios se parten.
const needsShell = (cmd) => process.platform === 'win32' && cmd === 'npm';
const run = (cmd, argv, cwd = repo, opts = {}) => {
  const r = spawnSync(cmd, argv, { cwd, stdio: opts.quiet ? 'pipe' : 'inherit', shell: needsShell(cmd), encoding: 'utf8' });
  if (r.status !== 0 && !opts.allowFail) die(`falló: ${cmd} ${argv.join(' ')}`);
  return r;
};
const out = (cmd, argv, cwd = repo) => spawnSync(cmd, argv, { cwd, encoding: 'utf8', shell: needsShell(cmd) }).stdout.trim();

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) die('indica la versión, por ejemplo: node scripts/release.mjs 0.1.4');
const tag = `v${version}`;

// 1) Comprobaciones previas: nada se modifica si algo falla aquí.
if (run('gh', ['auth', 'status'], repo, { quiet: true, allowFail: true }).status !== 0) die('gh no está autenticado (ejecuta: gh auth login)');
// El árbol limpio solo se exige para publicar; el modo de prueba compila lo que hay.
if (!dryRun && out('git', ['status', '--porcelain'])) die('hay cambios sin confirmar; confírmalos o guárdalos antes de publicar');
if (out('git', ['tag', '--list', tag])) die(`la etiqueta ${tag} ya existe`);
const pkgPath = path.join(desktop, 'package.json');
const originalPkg = fs.readFileSync(pkgPath, 'utf8');
const pkg = JSON.parse(originalPkg);
if (pkg.version === version) die(`la versión ya es ${version}`);

// 2) Versión y compilación.
pkg.version = version;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
console.log(`\n→ Compilando MelCamu7 ${version} (Windows)…`);
run('npm', ['run', 'dist:win'], desktop);

// 3) Comprobar que los archivos son los de esta versión.
const rel = path.join(desktop, 'release');
const setup = `MelCamu7-Setup-${version}.exe`;
const files = [setup, `${setup}.blockmap`, 'latest.yml'];
for (const f of files) if (!fs.existsSync(path.join(rel, f))) die(`no se generó ${f}`);
const latest = fs.readFileSync(path.join(rel, 'latest.yml'), 'utf8');
if (!new RegExp(`^version: ${version.replace(/\./g, '\\.')}$`, 'm').test(latest)) die('latest.yml no es de esta versión');
const sizeMB = (fs.statSync(path.join(rel, setup)).size / 1e6).toFixed(0);
console.log(`\n✓ Archivos listos: ${files.join(', ')} (${sizeMB} MB)`);

if (dryRun) {
  fs.writeFileSync(pkgPath, originalPkg); // la prueba no deja la versión cambiada
  console.log('\n(modo de prueba: no se subió nada. Quita --dry-run para publicar.)');
  process.exit(0);
}

// 4) Confirmar la versión, etiquetar, subir la rama y crear el release.
run('git', ['add', 'apps/desktop/package.json'], repo);
run('git', ['commit', '-m', `Versión ${version}`], repo);
run('git', ['tag', tag], repo);
run('git', ['push', 'origin', 'HEAD'], repo);
run('git', ['push', 'origin', tag], repo);
const notes = `MelCamu7 ${version}. Instala encima de la versión anterior; tus perfiles y configuración se conservan.`;
run('gh', ['release', 'create', tag, '--latest', '--verify-tag', '--title', `MelCamu7 ${version}`, '--notes', notes, ...files.map((f) => path.join(rel, f))], repo);
console.log(`\n✓ Publicado: https://github.com/${out('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'])}/releases/tag/${tag}`);
