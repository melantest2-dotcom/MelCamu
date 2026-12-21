# MelCamu7

Navegador de perfiles aislados para equipos: cada perfil abre una ventana de Camoufox (Firefox) con su propia huella fija, su carpeta de datos (cookies, almacenamiento, historial) y su proxy.

El repositorio contiene las tres piezas del MVP: el agente local, la app de escritorio y el servidor de la nube. La nube permite compartir perfiles con el equipo, con cifrado de extremo a extremo y bloqueo de sesión.

## Estructura

| Carpeta | Qué hay |
| --- | --- |
| `packages/agent` | Agente local en Node.js: guarda perfiles y proxies, genera huellas, abre Camoufox y expone la API local en `127.0.0.1:50325`. |
| `apps/desktop` | App de escritorio (Electron + React). Arranca el agente y habla con él por la API local. |
| `packages/server` | MelCamu7 Cloud (Fastify + PostgreSQL): cuentas, espacios de trabajo, miembros, carpetas, bloqueo de sesión y bloques cifrados. |

## Requisitos

- Node.js 22 o superior.
- Windows o macOS.

## Primeros pasos

```powershell
npm install
npx camoufox-js fetch
npm run desktop
```

`npx camoufox-js fetch` descarga el navegador Camoufox (unos 200 MB) y la base GeoIP. Se hace una sola vez.

Para probar la nube en este equipo, arranca el servidor en otra terminal. En la app, ve a **Equipo y nube** y usa `http://127.0.0.1:8787`:

```powershell
npm run server
```

En desarrollo el servidor usa PGlite (Postgres embebido) y guarda todo en `packages/server/.data`. En producción usa `DATABASE_URL=postgres://…`, `SERVER_SECRET`, `STORAGE_DIR` y HTTPS delante; la app rechaza servidores remotos sin `https://`.

Si el servidor va detrás de un proxy inverso de confianza (Nginx, Caddy…), define `TRUST_PROXY=true` para que use la IP real del cliente en el límite de intentos. Sin esa variable ignora `X-Forwarded-For`, porque cualquiera podría falsificarlo y saltarse el límite.

### Seguridad de las credenciales locales

Las contraseñas de proxy y el token de sesión de la nube se guardan cifradas (AES-256-GCM) en `db.json`. Con la app de escritorio, la clave está en el almacén seguro del sistema (DPAPI en Windows, Llavero en macOS). Si el agente corre solo (`npm run agent`), usa `cloud-device.key`, un archivo que solo debe poder leer tu usuario. Al actualizar, los datos antiguos en texto plano se cifran solos la primera vez que arranca el agente.

Para usar solo el agente, sin la interfaz:

```powershell
npm run agent
```

El agente imprime su dirección y deja su puerto y su clave de API en `%APPDATA%\MelCamu7\agent.json` (macOS: `~/Library/Application Support/MelCamu7/agent.json`).

## Pruebas

```powershell
npm test
```

Ejecuta las pruebas unitarias del agente y del servidor. Las del servidor recorren el flujo completo de la nube:
- cuentas y acceso por carpeta;
- el bloqueo de sesión y su vencimiento;
- la subida parcial por bloques;
- el rechazo de versiones viejas;
- la rotación de clave al quitar a un miembro;
- la comprobación de que el servidor solo guarda datos ilegibles.

```powershell
node packages/agent/test/e2e.mjs
```

Prueba de punta a punta con un navegador real. Usa una carpeta de datos temporal y comprueba:
- que la API exige su clave;
- que la huella es idéntica entre aperturas;
- que las cookies se conservan;
- la importación y exportación de cookies;
- la clonación de perfiles;
- la creación masiva con proxies;
- la papelera y el historial.

```powershell
node packages/agent/test/cloud-e2e.mjs
```

Simula dos computadoras (dos agentes con datos separados) contra un servidor, con navegadores reales. Comprueba:
- que un perfil abierto en una computadora llega a la otra con la misma huella y las mismas cookies;
- que el perfil queda bloqueado mientras otro lo usa, mostrando quién lo tiene;
- que los cambios viajan en los dos sentidos;
- que el proxy viaja cifrado;
- la subida de un perfil local a la nube;
- que al quitar a un miembro pierde el acceso.

## Nube y cifrado

- **La contraseña nunca sale del equipo.** La app deriva con scrypt (N=2^17) una clave maestra. De ella salen un valor para iniciar sesión, que el servidor vuelve a hashear, y una clave que protege la clave privada X25519 del usuario.
- **Clave de datos por espacio de trabajo, con versiones.** Se guarda envuelta para cada miembro (X25519 + HKDF + AES-256-GCM). Al agregar a alguien, la app del dueño le envuelve la clave. Al quitarlo, se crea una versión nueva, se envuelve para quienes siguen y lo que se suba después ya no lo puede leer.
- **Datos del perfil:** la huella, el proxy (con su contraseña), las notas y los sitios de inicio van cifrados. El nombre, la carpeta, las etiquetas y el color quedan sin cifrar para poder listarlos; esto debe decirse en el aviso de privacidad.
- **Carpeta de datos:** se parte en bloques de 1 MB, comprimidos y cifrados con AES-256-GCM. El id de cada bloque es un HMAC con una clave del espacio, así el servidor no puede adivinar su contenido. Solo se suben los bloques que faltan y no se crea versión si nada cambió. No se sincronizan la caché ni los informes de errores. El servidor guarda las 3 últimas versiones.
- **Bloqueo de sesión:** se guarda en Postgres con vencimiento de 60 s; la app lo renueva cada 20 s. Subir una versión exige tener el bloqueo y partir de la versión actual, así que nunca se pisan los datos de otro equipo. El dueño puede liberar un bloqueo a mano y queda en el historial.
- **Permisos:** el dueño ve todo y gestiona miembros, carpetas y claves. El miembro solo ve los perfiles de las carpetas que tiene asignadas.
- **Verificación en dos pasos (TOTP):**
    - Funciona con cualquier app de autenticación y entrega 10 códigos de recuperación de un solo uso.
    - Es obligatoria para los dueños: sin ella el servidor rechaza gestionar miembros, carpetas, claves y bloqueos. Para pruebas se puede desactivar con `REQUIRE_OWNER_2FA=false`.
    - Un mismo código no sirve dos veces.
    - El secreto se guarda en el servidor cifrado con una clave derivada de `SERVER_SECRET`, y los códigos de recuperación solo como hash.
- **Clave privada en el equipo:**
    - La app de escritorio guarda la «clave del equipo» en el almacén seguro del sistema (DPAPI en Windows, Llavero en macOS) y se la entrega al agente por su entrada estándar, sin pasar por disco ni por variables de entorno.
    - Si el agente se usa solo, cae a un archivo local legible únicamente por el usuario.
    - Al abrir la app, las instalaciones antiguas se migran solas.

## API local

Todas las llamadas llevan el encabezado `X-API-Key: <clave>`. La API solo responde en `127.0.0.1` y rechaza otros encabezados `Host`.

| Método | Ruta | Qué hace |
| --- | --- | --- |
| GET | `/profiles?folderId=&tag=&q=&trash=1` | Lista perfiles |
| POST | `/profiles` | Crea un perfil (`name`, `os`, `folderId`, `proxyId`, `tags`, `notes`, `startUrls`) |
| POST | `/profiles/bulk` | Creación masiva (`count`, `namePrefix`, `os`, `folderId`, `proxiesText`) |
| PATCH | `/profiles/:id` | Edita un perfil |
| POST | `/profiles/:id/clone` | Clona con huella nueva y sin datos |
| POST | `/profiles/:id/fingerprint` | Genera una huella nueva (perfil cerrado) |
| DELETE | `/profiles/:id` | Envía a la papelera (`?permanent=1` borra para siempre desde la papelera) |
| POST | `/profiles/:id/restore` | Restaura desde la papelera |
| POST | `/profiles/:id/start` | Abre el perfil y devuelve `wsEndpoint` para Playwright |
| POST | `/profiles/:id/stop` | Cierra el perfil |
| GET / POST | `/profiles/:id/cookies` | Exporta (`?format=json\|netscape`) o importa (`{ data }`) cookies |
| GET | `/running` | Perfiles abiertos |
| GET / POST / PATCH / DELETE | `/folders` | Carpetas |
| GET / POST / PATCH / DELETE | `/proxies` | Proxies (`POST /proxies/import` con `{ text, type }` para importar en lote) |
| POST | `/proxies/:id/check` | Verifica el proxy: IP de salida, país y latencia |
| GET / POST / PATCH / DELETE | `/extensions` | Biblioteca de complementos de Firefox (`POST` con `{ fileName, dataBase64 }` de un .xpi; `PATCH` con `{ allProfiles }`) |
| GET | `/activity?profileId=` | Historial de actividad |
| POST | `/cloud/register`, `/cloud/login`, `/cloud/logout` · GET `/cloud/status` | Sesión en la nube |
| GET / POST | `/cloud/workspaces` | Espacios de trabajo |
| GET / POST / PATCH / DELETE | `/cloud/workspaces/:ws/members` | Miembros (quitar uno rota la clave) |
| GET / POST / PATCH / DELETE / PUT | `/cloud/workspaces/:ws/folders`, `…/folders/:id/access` | Carpetas y acceso por carpeta |
| POST | `/cloud/workspaces/:ws/pull` | Trae los perfiles del espacio |
| POST | `/profiles` con `workspaceId` | Crea el perfil directamente en la nube |
| POST | `/profiles/:id/upload-to-cloud` | Sube un perfil local a la nube |
| POST | `/profiles/:id/unlock` | Libera el bloqueo de otro (solo dueños) |

### Conectar Playwright a un perfil

```js
import { firefox } from 'playwright-core';

const { wsEndpoint } = await fetch('http://127.0.0.1:50325/profiles/PROFILE_ID/start', {
  method: 'POST',
  headers: { 'x-api-key': process.env.MELCAMU_API_KEY },
}).then((r) => r.json());

const browser = await firefox.connect(wsEndpoint);
const context = browser.contexts()[0]; // la misma ventana que ve el usuario
const page = context.pages()[0] ?? (await context.newPage());
await page.goto('https://example.com');
await browser.close(); // desconecta el script; el perfil sigue abierto
```

## Decisiones técnicas

- **Electron en lugar de Tauri:** en este equipo no está instalado Rust, que Tauri necesita. Además, Camoufox tiene una biblioteca oficial para Node, de modo que todo el producto usa un solo lenguaje.
- **El agente corre como proceso aparte:** `camoufox-js` usa módulos nativos compilados para Node, no para Electron. Separarlo además hace que la API local funcione igual con la interfaz abierta o sin ella.
- **Un servidor de Playwright compartido por perfil:** se usan las opciones privadas `_userDataDir` y `_sharedBrowser` de `playwright-core` para que la app y los scripts del usuario vean la misma ventana y la misma carpeta de datos. Por eso `playwright-core` está fijado en una versión exacta; al actualizarlo hay que volver a pasar `test/e2e.mjs`.
- **Huella fija:** al crear el perfil se guarda la configuración completa de Camoufox: pantalla, GPU, fuentes, núcleos, agente de usuario y semillas de lienzo, audio y fuentes. En cada apertura solo se recalculan la zona horaria, el idioma, la geolocalización y WebRTC, a partir de la IP de salida.
- **GPU:** Firefox no reporta el modelo exacto de la GPU; la agrupa en pocos nombres genéricos ("…, or similar"). La GPU se elige con el peso real de esos grupos por sistema operativo. Se descartan los renderizadores por software (máquinas virtuales y bots), las variantes raras y Direct3D en macOS. En Mac con Apple Silicon los núcleos se ajustan a 8, 10 o 12.
- **Identidad de la ventana:** un complemento interno pone «[Nombre del perfil]» delante del título de la ventana y pinta el marco con el color del perfil. Solo cambia la interfaz del navegador; las páginas web no lo ven.
- **Extensiones:** los .xpi se descomprimen en la biblioteca local (`extensions/`) y se cargan en los perfiles asignados o en todos. Reinstalar un .xpi con el mismo id de Gecko lo actualiza.
- **Fuentes (probado con Pixelscan):**
    - Ocultar fuentes que el sistema tiene se detecta como «Masking». La lista fija de Camoufox mostraba unas 100 de las ~350 de un Windows típico.
    - Los perfiles con el mismo sistema que el equipo muestran las fuentes reales menos 8–24 de programas (Office, AutoCAD), elegidas a partir del id del perfil.
    - Las fuentes del sistema (Segoe, Sitka…) nunca se ocultan.
- **Idioma:** Camoufox sorteaba el idioma en cada apertura según los hablantes del país (en Perú a veces quechua), y Pixelscan lo marcaba. Ahora se usa el idioma oficial más hablado del país de la IP, siempre el mismo.
- **Lienzo (canvas):** Firefox 152 añade ruido por sesión con `privacy.baselineFingerprintingProtection`. Se deja activo porque así se comporta un Firefox real.

## Pendientes conocidos

- Actualización automática: la app busca versiones nuevas en los releases públicos de GitHub y pregunta antes de reiniciar. Falta probarla de punta a punta con un release real (solo está probada con un servidor local).
- Instalador de Windows sin firmar (Windows muestra «editor desconocido»). Hace falta un certificado de firma de código; está pospuesto.
- Después de actualizarse, la app no se vuelve a abrir sola.
- La biblioteca de huellas usa la base que trae Camoufox, que tiene pocos grupos de GPU (18 en Windows). La versión completa necesita una biblioteca propia y actualizada desde el servidor.
- Extensiones: hay un catálogo de recomendadas e instalación por enlace de addons.mozilla.org, pero no una búsqueda libre en la tienda. Los «Pixel Helper» de Meta y TikTok no existen para Firefox.
- Sin probar con datos reales: instalar una extensión desde la tienda (solo con respuestas simuladas) y el botón «Cambiar IP» con un proveedor real.
- La primera vez que se abre un perfil sale con el tema oscuro de Camoufox; desde la segunda, con el color del perfil en el marco.
- Para el instalador hay que empaquetar un Node propio para el agente, firmar el código y descargar Camoufox durante la instalación. Hoy la app se abre con `MelCamu7.bat` y necesita Node instalado.
- No hay integración continua (GitHub Actions) que ejecute las pruebas en cada cambio.
- Nube (hoy el servidor solo escucha en `127.0.0.1:8787`, es decir, en este equipo):
    - Para compartir con un equipo hay que publicarlo en un servidor con dominio y HTTPS.
    - Falta el controlador de almacenamiento S3/R2 (hoy se guarda en disco).
    - El límite de intentos de inicio de sesión vive en memoria, para una sola instancia.
    - Falta limpiar los bloques que ya no usa ninguna versión.
- La autenticidad de las claves públicas depende del servidor. La app muestra la huella de la clave para compararla por otro canal; falta un aviso si la clave de alguien cambia.
