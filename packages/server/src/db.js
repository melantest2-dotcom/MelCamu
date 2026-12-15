import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql'), 'utf8');

/**
 * Acceso a PostgreSQL con la misma interfaz para dos motores:
 *  - `postgres://…`  → servidor Postgres real (producción), con el paquete `pg`.
 *  - cualquier otra cosa → PGlite, Postgres embebido (desarrollo y pruebas). `memory://` no guarda en disco.
 * Ambos exponen `query(sql, params)` → `{ rows }` y `tx(fn)` para transacciones.
 */
export async function openDb(url = 'memory://') {
  let db;
  if (/^postgres(ql)?:\/\//.test(url)) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    db = {
      query: (sql, params) => pool.query(sql, params),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const r = await fn({ query: (s, p) => client.query(s, p) });
          await client.query('COMMIT');
          return r;
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      },
      exec: (sql) => pool.query(sql),
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = url.startsWith('memory://') ? undefined : url;
    if (dir) fs.mkdirSync(dir, { recursive: true });
    const lite = await PGlite.create(dir);
    db = {
      query: (sql, params) => lite.query(sql, params),
      tx: (fn) => lite.transaction((t) => fn({ query: (s, p) => t.query(s, p) })),
      exec: (sql) => lite.exec(sql),
      close: () => lite.close(),
    };
  }
  await db.exec(SCHEMA);
  return db;
}
