let info = null;

export async function connect() {
  info = await window.melcamu.agentInfo();
  if (!info) throw new Error('Agente no disponible');
  return info;
}

export const agent = () => info;

async function call(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${info.port}${path}`, {
    method,
    headers: { 'x-api-key': info.apiKey, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Error ${res.status}`), { code: data.code, status: res.status });
  return data;
}

const qs = (o) => {
  const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== null));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const api = {
  profiles: (query = {}) => call('GET', `/profiles${qs(query)}`),
  createProfile: (body) => call('POST', '/profiles', body),
  presets: () => call('GET', '/presets'),
  browser: () => call('GET', '/browser'),
  diagnostics: () => call('POST', '/diagnostics'),
  bulkCreate: (body) => call('POST', '/profiles/bulk', body),
  updateProfile: (id, body) => call('PATCH', `/profiles/${id}`, body),
  trashProfile: (id) => call('DELETE', `/profiles/${id}`),
  purgeProfile: (id) => call('DELETE', `/profiles/${id}?permanent=1`),
  restoreProfile: (id) => call('POST', `/profiles/${id}/restore`),
  cloneProfile: (id) => call('POST', `/profiles/${id}/clone`),
  regenerate: (id) => call('POST', `/profiles/${id}/fingerprint`, {}),
  start: (id) => call('POST', `/profiles/${id}/start`, {}),
  stop: (id) => call('POST', `/profiles/${id}/stop`, {}),
  exportCookies: (id, format) => call('GET', `/profiles/${id}/cookies${qs({ format })}`),
  importCookies: (id, data) => call('POST', `/profiles/${id}/cookies`, { data }),
  running: () => call('GET', '/running'),
  fingerprintDetails: (id) => call('GET', `/profiles/${id}/fingerprint`),
  fingerprintOptions: (os) => call('GET', `/fingerprint/options${qs({ os })}`),
  testProxy: (text, type) => call('POST', '/proxies/test', { text, type }),
  folders: () => call('GET', '/folders'),
  createFolder: (name) => call('POST', '/folders', { name }),
  renameFolder: (id, name) => call('PATCH', `/folders/${id}`, { name }),
  deleteFolder: (id) => call('DELETE', `/folders/${id}`),
  proxies: () => call('GET', '/proxies'),
  importProxies: (text, type) => call('POST', '/proxies/import', { text, type }),
  createProxy: (body) => call('POST', '/proxies', body),
  rotateProxy: (id) => call('POST', `/proxies/${id}/rotate`),
  updateProxy: (id, body) => call('PATCH', `/proxies/${id}`, body),
  deleteProxy: (id) => call('DELETE', `/proxies/${id}`),
  checkProxy: (id) => call('POST', `/proxies/${id}/check`),
  extensions: () => call('GET', '/extensions'),
  installExtension: (fileName, dataBase64) => call('POST', '/extensions', { fileName, dataBase64 }),
  updateExtension: (id, body) => call('PATCH', `/extensions/${id}`, body),
  extensionCatalog: () => call('GET', '/extensions/catalog'),
  backupInfo: () => call('GET', '/backup/info'),
  exportBackup: (file, password, profileIds) => call('POST', '/backup/export', { file, password, profileIds }),
  backupHeader: (file) => call('POST', '/backup/header', { file }),
  importBackup: (file, password) => call('POST', '/backup/import', { file, password }),
  assignExtension: (id, profileIds) => call('PUT', `/extensions/${id}/profiles`, { profileIds }),
  installExtensionFromUrl: (url) => call('POST', '/extensions/from-url', { url }),
  deleteExtension: (id) => call('DELETE', `/extensions/${id}`),
  activity: (query = {}) => call('GET', `/activity${qs(query)}`),

  // Nube
  cloudStatus: () => call('GET', '/cloud/status'),
  cloudRegister: (body) => call('POST', '/cloud/register', body),
  cloudLogin: (body) => call('POST', '/cloud/login', body),
  cloudLogout: () => call('POST', '/cloud/logout', {}),
  twoFactorSetup: () => call('POST', '/cloud/2fa/setup', {}),
  twoFactorEnable: (code) => call('POST', '/cloud/2fa/enable', { code }),
  twoFactorDisable: (code) => call('POST', '/cloud/2fa/disable', { code }),
  workspaces: () => call('GET', '/cloud/workspaces'),
  createWorkspace: (name) => call('POST', '/cloud/workspaces', { name }),
  members: (ws) => call('GET', `/cloud/workspaces/${ws}/members`),
  addMember: (ws, email, role) => call('POST', `/cloud/workspaces/${ws}/members`, { email, role }),
  setRole: (ws, userId, role) => call('PATCH', `/cloud/workspaces/${ws}/members/${userId}`, { role }),
  removeMember: (ws, userId) => call('DELETE', `/cloud/workspaces/${ws}/members/${userId}`),
  cloudFolders: (ws) => call('GET', `/cloud/workspaces/${ws}/folders`),
  createCloudFolder: (ws, name) => call('POST', `/cloud/workspaces/${ws}/folders`, { name }),
  renameCloudFolder: (ws, id, name) => call('PATCH', `/cloud/workspaces/${ws}/folders/${id}`, { name }),
  deleteCloudFolder: (ws, id) => call('DELETE', `/cloud/workspaces/${ws}/folders/${id}`),
  setFolderAccess: (ws, id, userIds) => call('PUT', `/cloud/workspaces/${ws}/folders/${id}/access`, { userIds }),
  pull: (ws) => call('POST', `/cloud/workspaces/${ws}/pull`, {}),
  cloudTrash: (ws) => call('GET', `/cloud/workspaces/${ws}/trash`),
  cloudRestore: (ws, id) => call('POST', `/cloud/workspaces/${ws}/profiles/${id}/restore`, {}),
  cloudPurge: (ws, id) => call('DELETE', `/cloud/workspaces/${ws}/profiles/${id}`),
  cloudActivity: (ws) => call('GET', `/cloud/workspaces/${ws}/activity?limit=500`),
  uploadToCloud: (id, workspaceId, folderId) => call('POST', `/profiles/${id}/upload-to-cloud`, { workspaceId, folderId }),
  unlock: (id) => call('POST', `/profiles/${id}/unlock`, {}),
};

/** Operaciones de carpetas según el espacio: este equipo o un espacio de la nube. */
export function folderApi(space) {
  if (space === 'local') {
    return {
      list: () => api.folders(),
      create: (name) => api.createFolder(name),
      rename: (id, name) => api.renameFolder(id, name),
      remove: (id) => api.deleteFolder(id),
    };
  }
  return {
    list: () => api.cloudFolders(space),
    create: (name) => api.createCloudFolder(space, name),
    rename: (id, name) => api.renameCloudFolder(space, id, name),
    remove: (id) => api.deleteCloudFolder(space, id),
  };
}
