// electron-builder corre esto tras empaquetar. Con signAndEditExecutable desactivado no pone el
// ícono en el .exe, y Windows enseñaría el átomo de Electron en el acceso directo y el instalador.
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exe = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const icon = path.join(context.packager.projectDir, 'build', 'icon.ico');
  const rcedit = path.join(path.dirname(require.resolve('electron-builder/package.json')), '..', 'rcedit', 'bin', 'rcedit-x64.exe');
  if (!fs.existsSync(exe) || !fs.existsSync(icon)) throw new Error(`afterPack: falta ${exe} o ${icon}`);
  execFileSync(rcedit, [exe, '--set-icon', icon]);
};
