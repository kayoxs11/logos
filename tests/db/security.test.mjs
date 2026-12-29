import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, createUser, asUser, rpc, code } from '../support/db.mjs';

let db; let a; let b; let community; let tables;
before(async () => {
  db = await createDatabase();
  [a, b] = [await createUser(db), await createUser(db)];
  await a.read({ notes: 'privado' });
  await b.read({ notes: 'privado' });
  community = await a.call('create_community', { p: { name: 'Só da Ana', visibility: 'public' } });
  await a.call('create_challenge', { p_community: community, p: { title: 'Desafio', kind: 'reading_days', target: 1, starts_on: a.today, ends_on: a.today } });
  await a.call('send_friend_request', { p_username: b.me.username });
  tables = (await db.query(`select tablename as t from pg_tables where schemaname='public'`)).rows.map((r) => r.t);
});
after(() => db.close());
const denied = /permission denied/;

test('toda tabela pública tem RLS ligada', async () => {
  const { rows } = await db.query(`select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity`);
  assert.deepEqual(rows, []);
  assert.equal(tables.length, 20);
});

test('anônimo não lê nem escreve tabela alguma', async () => {
  for (const t of tables) await assert.rejects(asUser(db, null, (tx) => tx.query(`select * from public.${t}`)), denied, t);
});

test('usuário autenticado não escreve direto em tabela alguma', async () => {
  for (const t of tables) {
    await assert.rejects(asUser(db, a.id, (tx) => tx.query(`insert into public.${t} default values`)), denied, `insert ${t}`);
    await assert.rejects(asUser(db, a.id, (tx) => tx.query(`delete from public.${t}`)), denied, `delete ${t}`);
  }
  for (const sql of ['update public.reading_sessions set xp_awarded = 9999', 'update public.user_xp_transactions set amount = 9999',
    `update public.community_members set role = 'admin'`, 'update public.profiles set full_name = full_name']) {
    await assert.rejects(asUser(db, a.id, (tx) => tx.query(sql)), denied, sql);
  }
});

test('cada pessoa lê só as próprias linhas', async () => {
  for (const [t, col] of [['profiles', 'id'], ['bible_editions', 'user_id'], ['reading_sessions', 'user_id'],
    ['reading_goals', 'user_id'], ['user_xp_transactions', 'user_id'],
    ['user_achievements', 'user_id'], ['notifications', 'user_id']]) {
    const { rows } = await asUser(db, b.id, (tx) => tx.query(`select ${col} as owner from public.${t}`));
    assert.ok(rows.length > 0, t);
    assert.ok(rows.every((r) => r.owner === b.id), t);
  }
});

test('comunidade alheia é invisível pela tabela, inclusive o código', async () => {
  for (const t of ['communities', 'community_members', 'community_challenges', 'challenge_participants', 'community_invitations']) {
    const { rows } = await asUser(db, b.id, (tx) => tx.query(`select ${t === 'communities' ? 'id' : '*'} from public.${t}`));
    assert.equal(rows.length, 0, t);
  }
  const own = await asUser(db, a.id, (tx) => tx.query('select id, slug from public.communities'));
  assert.equal(own.rows.length, 1);
  await assert.rejects(asUser(db, a.id, (tx) => tx.query('select invite_code from public.communities')), denied);
});

test('schema private e configuração da pontuação são inacessíveis', async () => {
  await assert.rejects(asUser(db, a.id, (tx) => tx.query('select * from private.scoring_config')), denied);
  await assert.rejects(asUser(db, a.id, (tx) => tx.query(`select private.reconcile_xp('${a.id}','session','x',999,current_date,current_date,'x')`)), denied);
  await assert.rejects(asUser(db, a.id, (tx) => tx.query(`select private.recalculate('${a.id}',current_date,'edited',null)`)), denied);
  await assert.rejects(asUser(db, null, (tx) => tx.query(`select private.is_member('${community}','${a.id}')`)), denied);
});

test('anônimo só chama as funções abertas; as demais exigem sessão', async () => {
  const { rows } = await db.query(`select proname from pg_proc where pronamespace='public'::regnamespace
    and has_function_privilege('anon', oid, 'execute') order by 1`);
  assert.deepEqual(rows.map((r) => r.proname), ['get_reference', 'unsubscribe', 'username_available']);
  await assert.rejects(rpc(db, null, 'get_me'), denied);
});

test('toda função security definer fixa o search_path', async () => {
  const { rows } = await db.query(`select proname from pg_proc where prosecdef
    and pronamespace in ('public'::regnamespace,'private'::regnamespace) and proconfig is null`);
  assert.deepEqual(rows, []);
});

test('ninguém altera nem exclui a leitura de outra pessoa', async () => {
  const id = (await a.call('list_readings')).items[0].id;
  await assert.rejects(b.call('get_reading', { p_id: id }), code('session_not_found'));
  await assert.rejects(b.call('delete_reading', { p_id: id }), code('session_not_found'));
  await assert.rejects(b.call('update_reading', { p_id: id, p: b.reading({ minutes: 50 }) }), code('session_not_found'));
});

test('Storage: só na própria pasta', async () => {
  const put = (u, name) => asUser(db, u.id, (tx) => tx.query(`insert into storage.objects (bucket_id, name) values ('images', $1)`, [name]));
  await put(a, `${a.id}/foto.webp`);
  await assert.rejects(put(b, `${a.id}/outra.webp`), /row-level security/);
  await assert.rejects(b.call('update_profile', { p: { avatar_path: `${a.id}/foto.webp` } }), code('invalid_file'));
  await assert.rejects(b.call('update_profile', { p: { avatar_path: `${b.id}/../x` } }), code('invalid_file'));
});

test('auditoria e entradas da avaliação não são legíveis pelo cliente', async () => {
  for (const t of ['audit_logs', 'session_evaluations']) {
    await assert.rejects(asUser(db, a.id, (tx) => tx.query(`select * from public.${t}`)), denied, t);
  }
  const id = (await a.call('list_readings')).items[0].id;
  const detail = JSON.stringify(await a.call('get_reading', { p_id: id }));
  assert.doesNotMatch(detail, /reason_codes|sigma|expected_minutes|history_/);
});

test('bloqueios e denúncias são visíveis só para quem fez', async () => {
  const c = await createUser(db);
  await c.call('block_user', { p_user: b.id });
  await c.call('submit_report', { p: { target_type: 'user', target_id: b.id, reason: 'spam' } });
  for (const t of ['user_blocks', 'reports']) {
    assert.equal((await asUser(db, b.id, (tx) => tx.query(`select * from public.${t}`))).rows.length, 0, t);
    assert.equal((await asUser(db, c.id, (tx) => tx.query(`select * from public.${t}`))).rows.length, 1, t);
  }
});
