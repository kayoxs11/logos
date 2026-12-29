// Postgres real (PGlite/WASM) com as migrations do projeto aplicadas.
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { currentVersions } from '../../public/js/lib/legal.js';

const root = new URL('../../', import.meta.url);

/** `until`: aplica só as migrations com nome menor que este (para testar atualizações). */
export async function createDatabase(dataDir, { until = '~' } = {}) {
  const db = await PGlite.create(dataDir);
  const { rows } = await db.query(`select to_regclass('public.profiles') is not null as ready`);
  if (!rows[0].ready) {
    await db.exec(await readFile(new URL('tests/support/supabase-stub.sql', root), 'utf8'));
    // controle próprio, para que um banco local antigo receba as migrations novas
    await db.exec('create schema local_dev; create table local_dev.migrations (name text primary key)');
  }
  await migrate(db, { until });
  return db;
}

export async function migrate(db, { until = '~' } = {}) {
  const dir = new URL('supabase/migrations/', root);
  const { rows } = await db.query('select name from local_dev.migrations');
  const done = new Set(rows.map((r) => r.name));
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql') && f < until && !done.has(f)).sort()) {
    try {
      await db.transaction(async (tx) => {
        await tx.exec(await readFile(new URL(file, dir), 'utf8'));
        await tx.query('insert into local_dev.migrations values ($1)', [file]);
      });
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
}

const sessions = new Map(); // pessoa → sessão aberta por createUser

/** Executa como o PostgREST: papel do cliente + claims do JWT, dentro de uma transação. */
export function asUser(db, userId, work, claims = {}) {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
      userId ? JSON.stringify({ sub: userId, role: 'authenticated', session_id: sessions.get(userId), ...claims }) : '{}']);
    await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);
    return work(tx);
  });
}

export async function rpc(db, userId, fn, args = {}, claims) {
  if (!/^[a-z_]+$/.test(fn)) throw new Error('invalid function');
  const names = Object.keys(args);
  if (names.some((n) => !/^[a-z_]+$/.test(n))) throw new Error('invalid argument');
  const values = names.map((n) => (args[n] !== null && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n]));
  const list = names.map((n, i) => `${n} => $${i + 1}`).join(', ');
  return asUser(db, userId, async (tx) =>
    (await tx.query(`select public.${fn}(${list}) as r`, values)).rows[0].r, claims);
}

export const openSession = async (db, id) => (await db.query('insert into auth.sessions (user_id) values ($1) returning id', [id])).rows[0].id;

const everything = currentVersions(['termos', 'privacidade', 'leitura']);
/** Liga o compartilhamento, como a pessoa faria no perfil. */
export async function share(db, id) {
  await db.query('update public.profiles set share_with_friends = true, share_with_communities = true, share_achievements = true where id = $1', [id]);
  const { rows } = await db.query(`select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'searchable'`);
  if (rows.length) await db.query('update public.profiles set searchable = true where id = $1', [id]);
}
let counter = 0;
export async function createUser(db, meta = {}) {
  const id = randomUUID();
  counter += 1;
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [
    id, `leitor${counter}@example.test`,
    JSON.stringify({ username: `leitor${counter}`, full_name: `Leitor ${counter}`, translation: 'ARA', accepted: everything, ...meta })]);
  // a maior parte dos testes trata de quem escolheu mostrar o progresso; os padrões têm teste próprio
  if (!meta.defaults) await share(db, id);
  sessions.set(id, await openSession(db, id));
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

/** Claim do token de quem digitou a senha há `age` segundos. */
export const typedPassword = (age = 0) => ({ amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - age }] });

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
