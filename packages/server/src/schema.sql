-- Esquema de MelCamu7 Cloud. Idempotente: se aplica en cada arranque.
-- Todo lo que dice «cifrado» lo cifra la app del usuario; el servidor no tiene las claves.

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  auth_hash text NOT NULL,              -- scrypt del valor de inicio de sesión derivado en la app
  kdf_salt text NOT NULL,               -- sal para derivar la clave maestra en la app
  kdf_params jsonb NOT NULL,
  public_key text NOT NULL,             -- X25519, base64
  encrypted_private_key jsonb NOT NULL, -- cifrada con la clave derivada de la contraseña
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS workspaces (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  key_version int NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memberships (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

-- Clave de datos del espacio, una fila por versión y por miembro, envuelta con su clave pública.
CREATE TABLE IF NOT EXISTS workspace_keys (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version int NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wrapped jsonb NOT NULL,
  PRIMARY KEY (workspace_id, version, user_id)
);

CREATE TABLE IF NOT EXISTS folders (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Qué miembros ven cada carpeta. Los dueños ven todas.
CREATE TABLE IF NOT EXISTS folder_access (
  folder_id uuid NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (folder_id, user_id)
);

CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  folder_id uuid REFERENCES folders(id) ON DELETE SET NULL,
  name text NOT NULL,
  tags jsonb NOT NULL DEFAULT '[]',
  color text NOT NULL DEFAULT '',
  secret jsonb NOT NULL,                -- cifrado: huella, proxy, notas, sitios de inicio
  head_version int NOT NULL DEFAULT 0,  -- última versión subida de la carpeta de datos
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX IF NOT EXISTS profiles_ws ON profiles (workspace_id);

-- Versiones de la carpeta de datos: manifiesto cifrado con la lista de bloques de cada archivo.
CREATE TABLE IF NOT EXISTS profile_versions (
  profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  version int NOT NULL,
  manifest jsonb NOT NULL,
  key_version int NOT NULL,
  size bigint NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, version)
);

CREATE TABLE IF NOT EXISTS chunks (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  size int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

-- Bloqueo de sesión con vencimiento: la app lo renueva mientras el perfil está abierto.
CREATE TABLE IF NOT EXISTS profile_locks (
  profile_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  device_name text NOT NULL DEFAULT '',
  acquired_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS activity (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  profile_id uuid,
  ip text,
  details jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_ws_at ON activity (workspace_id, at DESC);

-- Verificación en dos pasos (TOTP). El secreto se guarda cifrado con una clave derivada del
-- secreto del servidor; los códigos de recuperación, solo como hash.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_pending jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_counter bigint NOT NULL DEFAULT -1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_codes jsonb NOT NULL DEFAULT '[]';
