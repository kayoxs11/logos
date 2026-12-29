// Postgres real (PGlite/WASM) com as migrations do projeto aplicadas.
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const root = new URL('../../', import.meta.url);

export async function createDatabase(dataDir) {
  const db = await PGlite.create(dataDir);
  const { rows } = await db.query(`select to_regclass('public.profiles') is not null as ready`);
  if (!rows[0].ready) {
    await db.exec(await readFile(new URL('tests/support/supabase-stub.sql', root), 'utf8'));
    const dir = new URL('supabase/migrations/', root);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      try {
        await db.exec(await readFile(new URL(file, dir), 'utf8'));
      } catch (error) {
        throw new Error(`${file}: ${error.message}`);
      }
    }
  }
  return db;
}

/** Executa como o PostgREST: papel do cliente + claims do JWT, dentro de uma transação. */
export function asUser(db, userId, work) {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
      userId ? JSON.stringify({ sub: userId, role: 'authenticated' }) : '{}']);
    await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);
    return work(tx);
  });
}

export async function rpc(db, userId, fn, args = {}) {
  if (!/^[a-z_]+$/.test(fn)) throw new Error('invalid function');
  const names = Object.keys(args);
  if (names.some((n) => !/^[a-z_]+$/.test(n))) throw new Error('invalid argument');
  const values = names.map((n) => (args[n] !== null && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n]));
  const list = names.map((n, i) => `${n} => $${i + 1}`).join(', ');
  return asUser(db, userId, async (tx) =>
    (await tx.query(`select public.${fn}(${list}) as r`, values)).rows[0].r);
}

let counter = 0;
export async function createUser(db, meta = {}) {
  const id = randomUUID();
  counter += 1;
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [
    id, `leitor${counter}@example.test`,
    JSON.stringify({ username: `leitor${counter}`, full_name: `Leitor ${counter}`, translation: 'ARA', ...meta })]);
  const me = await rpc(db, id, 'get_me');
  return {
    id, me, today: me.today, edition: me.editions[0].id,
    call: (fn, args) => rpc(db, id, fn, args),
    read(over = {}) {
      return rpc(db, id, 'register_reading', { p: this.reading(over) });
    },
    reading(over = {}) {
      return {
        client_request_id: randomUUID(), edition_id: me.editions[0].id, book_id: 1,
        page_start: 12, page_end: 25, minutes: 35, reading_date: me.today, ...over,
      };
    },
  };
}

export function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Verifica o código de erro de negócio devolvido pelo servidor. */
export const code = (expected) => (error) => {
  if (error.message !== expected) throw new Error(`esperado ${expected}, veio ${error.message}`);
  return true;
};
