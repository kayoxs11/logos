// Auditoria 2.1: exclusão de conta, bloqueio, privacidade, ranking e proteção da pontuação.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, createUser, migrate, asUser, rpc, addDays, code, typedPassword } from '../support/db.mjs';

let db;
before(async () => { db = await createDatabase(); });
after(() => db.close());
const denied = /permission denied/;
const people = async (n, meta = {}, base = db) => { const out = []; for (let i = 0; i < n; i++) out.push(await createUser(base, meta)); return out; };
const community = async (owner, members = [], name = 'Grupo') => {
  const id = await owner.call('create_community', { p: { name } });
  const { invite_code } = await owner.call('get_community', { p_id: id });
  for (const m of members) await m.call('join_community_by_code', { p_code: invite_code });
  return id;
};
const remove = (u, { username = u.me.username, claims = typedPassword() } = {}) => rpc(db, u.id, 'delete_account', { p_username: username }, claims);
const exists = async (u) => (await db.query('select 1 from auth.users where id=$1', [u.id])).rows.length === 1;
const befriend = async (a, b) => {
  await a.call('send_friend_request', { p_username: b.me.username });
  await b.call('respond_friend_request', { p_id: (await b.call('get_friends')).received.find((f) => f.user_id === a.id).id, p_accept: true });
};
/** Procura textos em todas as linhas de todas as tabelas, em qualquer schema. */
async function traces(base, needles) {
  const { rows } = await base.query(`select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname in ('public','private','auth','storage')`);
  assert.ok(rows.length > 20);
  const found = [];
  for (const { t } of rows) for (const needle of needles) {
    const { rows: [{ n }] } = await base.query(`select count(*)::int as n from ${t} x where strpos(lower(to_jsonb(x)::text), lower($1)) > 0`, [needle]);
    if (n) found.push(`${t}: ${needle}`);
  }
  return found;
}

// ------------------------------------------------------------------ exclusão
test('excluir a conta exige sessão, nome de usuário e senha digitada há pouco', async () => {
  const [u, other] = await people(2);
  await assert.rejects(rpc(db, null, 'delete_account', { p_username: u.me.username }), denied);
  await assert.rejects(rpc(db, null, 'get_account_deletion'), denied);
  await assert.rejects(remove(u, { username: 'outro' }), code('username_mismatch'));
  await assert.rejects(remove(other, { username: u.me.username }), code('username_mismatch'));
  const now = Math.floor(Date.now() / 1000);
  for (const claims of [{}, typedPassword(121), { amr: [{ method: 'otp', timestamp: now }] }, { amr: ['password'] }, { amr: 'password' }, { amr: [] },
    { amr: [{ method: 'password' }] }]) await assert.rejects(remove(u, { claims }), code('reauth_required'), JSON.stringify(claims));
  await assert.rejects(asUser(db, other.id, (tx) => tx.query('delete from auth.users where id=$1', [u.id])), denied);
  assert.ok(await exists(u) && await exists(other));
  await remove(u, { username: ` @${u.me.username.toUpperCase()}`, claims: typedPassword(90) });
  assert.ok(!await exists(u) && await exists(other));
});

test('imagens precisam sair antes, pela API do Storage', async () => {
  const [u] = await people(1);
  await asUser(db, u.id, (tx) => tx.query(`insert into storage.objects (bucket_id, name) values ('images', $1)`, [`${u.id}/a.webp`]));
  await assert.rejects(remove(u), code('images_remaining'));
  assert.ok(await exists(u));
  await asUser(db, u.id, async (tx) => { await tx.query(`select set_config('storage.allow_delete_query','true',true)`); await tx.query('delete from storage.objects where name=$1', [`${u.id}/a.webp`]); });
  await remove(u);
  assert.ok(!await exists(u));
});

for (const [path, erase] of [['pelo aplicativo', (u) => remove(u)], ['pelo painel do Supabase', (u) => db.query('delete from auth.users where id=$1', [u.id])]]) {
  test(`não sobra vestígio da pessoa em tabela alguma (${path})`, async () => {
    const tag = path.includes('painel') ? 'painel' : 'app';
    const name = `Zulmira Vestígio ${tag}`; const username = `zulmira.${tag}`;
    const u = await createUser(db, { username, full_name: name });
    const [friend, stranger, owner, fan] = await people(4);
    await db.query('insert into auth.sessions (user_id) values ($1), ($1)', [u.id]);
    // leituras: criada, corrigida, excluída; anotação; meta; conquistas; auditoria
    const { session } = await u.read({ notes: `segredo-${tag}` });
    await u.call('update_reading', { p_id: session.id, p: u.reading({ minutes: 40, notes: `segredo-${tag}` }) });
    await u.call('delete_reading', { p_id: (await u.read({ page_start: 50, page_end: 60, minutes: 25 })).session.id });
    await u.call('save_goals', { p: { personal_target: `alvo-${tag}` } });
    // amizades, convites, bloqueios e denúncias, nos dois sentidos
    await befriend(u, friend);
    await u.call('send_friend_request', { p_username: stranger.me.username });
    await u.call('block_user', { p_user: fan.id });
    const blocker = await createUser(db); await blocker.call('block_user', { p_user: u.id });
    await stranger.call('submit_report', { p: { target_type: 'user', target_id: u.id, reason: 'spam', details: name } });
    await u.call('submit_report', { p: { target_type: 'user', target_id: fan.id, reason: 'assedio', details: `sou ${name}` } });
    // comunidades: responsável com membros, sozinha, e membro de outra; foto e desafio
    const shared = await community(u, [friend], `Herdada ${tag}`);
    await db.query('update communities set image_path=$2 where id=$1', [shared, `${u.id}/c.webp`]);
    await u.call('update_community', { p_id: shared, p: { description: `escrito por ${username}` } });
    await u.call('update_community', { p_id: shared, p: { description: 'Leitura em grupo' } });
    const alone = await community(u, [], `Solo ${tag}`);
    await stranger.call('submit_report', { p: { target_type: 'community', target_id: alone, reason: 'outro' } });
    const joined = await community(owner, [u, friend], `Outra ${tag}`);
    await owner.call('set_member_role', { p_id: joined, p_user: u.id, p_role: 'admin' });
    await u.call('invite_to_community', { p_id: joined, p_username: stranger.me.username });
    const ch = await owner.call('create_challenge', { p_community: joined, p: { title: 'Juntos', kind: 'collective_pages', target: 500, starts_on: owner.today, ends_on: addDays(owner.today, 3) } });
    await u.call('join_challenge', { p_id: ch });
    await friend.read();
    const intact = async () => JSON.stringify([(await friend.call('get_me')).progress, (await friend.call('list_readings')).total, (await friend.call('get_communities')).mine.map((c) => c.name).sort()]);
    const before = await intact();
    const needles = [u.id, username, name, `segredo-${tag}`, `alvo-${tag}`, (await db.query('select email from auth.users where id=$1', [u.id])).rows[0].email, session.id];
    assert.ok((await traces(db, needles)).length > 20);

    await erase(u);

    assert.deepEqual(await traces(db, needles), []);
    assert.equal(await intact(), before);
    const inherited = await friend.call('get_community', { p_id: shared });
    assert.deepEqual([inherited.role, inherited.image_path, inherited.member_count], ['owner', null, 1]);
    assert.ok((await friend.call('get_notifications')).some((n) => n.body.includes('responsável')));
    assert.deepEqual((await db.query('select 1 from communities where id=$1', [alone])).rows, []);
    // a denúncia que a pessoa fez continua valendo, sem autoria nem texto
    assert.deepEqual((await db.query('select reporter_id, reason, details, status from reports where target_id=$1', [fan.id])).rows,
      [{ reporter_id: null, reason: 'assedio', details: '', status: 'open' }]);
    assert.equal((await friend.call('get_friends')).friends.length, 0);
    // o nome de usuário e o e-mail ficam livres
    assert.equal(await rpc(db, null, 'username_available', { p_username: username }), true);
  });
}

test('nenhuma linha órfã nem comunidade sem responsável depois das exclusões', async () => {
  const { rows: fks } = await db.query(`select conrelid::regclass::text as t, confrelid::regclass::text as ref,
      (select string_agg(format('%I', a.attname), ',' order by k.i) from unnest(conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid=conrelid and a.attnum=k.n) as cols,
      (select string_agg(format('%I', a.attname), ',' order by k.i) from unnest(confkey) with ordinality k(n, i) join pg_attribute a on a.attrelid=confrelid and a.attnum=k.n) as refs
    from pg_constraint where contype='f' and connamespace in ('public'::regnamespace, 'auth'::regnamespace)`);
  assert.ok(fks.length > 25);
  for (const f of fks) {
    const { rows: [{ n }] } = await db.query(`select count(*)::int as n from ${f.t} x where num_nulls(${f.cols}) = 0 and not exists (select 1 from ${f.ref} y where (${f.refs.split(',').map((c) => `y.${c}`)}) = (${f.cols.split(',').map((c) => `x.${c}`)}))`);
    assert.equal(n, 0, `${f.t} → ${f.ref}`);
  }
  assert.deepEqual((await db.query(`select id from communities c where (select count(*) from community_members m where m.community_id=c.id and role='owner') <> 1`)).rows, []);
});

test('sucessão: administração mais antiga, depois membro mais antigo; a prévia diz o mesmo', async () => {
  const [owner, first, admin] = await people(3);
  const id = await community(owner, [first, admin], 'Sucessão');
  await db.query(`update community_members set joined_at = joined_at - interval '1 day' where user_id=$1`, [first.id]);
  await owner.call('set_member_role', { p_id: id, p_user: admin.id, p_role: 'admin' });
  const solo = await community(owner, [], 'Zelo');
  assert.deepEqual((await owner.call('get_account_deletion')).communities, [{ name: 'Sucessão', successor: admin.me.full_name }, { name: 'Zelo', successor: null }]);
  assert.deepEqual((await first.call('get_account_deletion')).communities, []);
  await remove(owner);
  assert.equal((await admin.call('get_community', { p_id: id })).role, 'owner');
  await assert.rejects(first.call('get_community', { p_id: solo }), code('community_not_found'));
  await remove(admin);
  assert.equal((await first.call('get_community', { p_id: id })).role, 'owner');
});

test('token emitido antes da exclusão não serve para mais nada', async () => {
  const [u, other] = await people(2);
  const id = await community(other); const { invite_code } = await other.call('get_community', { p_id: id });
  await remove(u);
  const { rows } = await db.query(`select proname as f, pronargs as n from pg_proc where pronamespace='public'::regnamespace and has_function_privilege('authenticated', oid, 'execute') and pronargs = 0 and proname <> 'get_reference'`);
  assert.ok(rows.length >= 8);
  for (const { f } of rows) await assert.rejects(u.call(f), code('not_authenticated'), f);
  await assert.rejects(u.call('join_community_by_code', { p_code: invite_code }), code('not_authenticated'));
  await assert.rejects(u.call('register_reading', { p: u.reading() }), code('not_authenticated'));
  await assert.rejects(remove(u), code('not_authenticated'));
  await assert.rejects(asUser(db, u.id, (tx) => tx.query(`insert into storage.objects (bucket_id, name) values ('images', $1)`, [`${u.id}/x.webp`])), /row-level security/);
});

// ------------------------------------------------------ bloqueio e comunidade
test('bloqueio vale nos dois sentidos em pessoas, atividade, conquistas e ranking', async () => {
  const [owner, a, b, c] = await people(4);
  const id = await community(owner, [a, b, c], 'Convívio');
  await b.read({ page_start: 1, page_end: 30, minutes: 75 }); await a.read({ page_start: 1, page_end: 20, minutes: 50 }); await c.read({ page_start: 1, page_end: 10, minutes: 25 });
  const before = await a.call('get_community_ranking', { p_id: id });
  assert.deepEqual(before.items.map((r) => r.user_id), [b.id, a.id, c.id, owner.id]);
  await a.call('block_user', { p_user: b.id });
  for (const [viewer, hidden] of [[a, b], [b, a]]) {
    const v = await viewer.call('get_community', { p_id: id });
    const ranking = await viewer.call('get_community_ranking', { p_id: id });
    assert.ok(!JSON.stringify([v.members, v.activity, v.achievements, ranking]).includes(hidden.id));
    assert.deepEqual([v.member_count, v.members.length, ranking.hidden, ranking.total], [4, 3, 1, 3]);
    // as posições das outras pessoas não mudam
    assert.deepEqual(ranking.items.map((r) => [r.user_id, r.position]), before.items.filter((r) => r.user_id !== hidden.id).map((r) => [r.user_id, r.position]));
    // nem pela tabela
    const rows = async (t) => (await asUser(db, viewer.id, (tx) => tx.query(`select user_id from public.${t}`))).rows.map((r) => r.user_id);
    assert.ok(!(await rows('community_members')).includes(hidden.id));
  }
  const third = await c.call('get_community', { p_id: id });
  assert.equal(third.members.length, 4);
  assert.ok(third.members.every((m) => !m.blocked));
});

test('quem administra vê e remove quem bloqueou, sem ver progresso nem foto', async () => {
  const [owner, m, admin] = await people(3);
  const id = await community(owner, [m, admin], 'Gestão');
  await owner.call('set_member_role', { p_id: id, p_user: admin.id, p_role: 'admin' });
  await m.read(); await db.query('update profiles set avatar_path=$2 where id=$1', [m.id, `${m.id}/f.webp`]);
  await owner.call('block_user', { p_user: m.id });
  await m.call('block_user', { p_user: admin.id });
  const find = async (viewer, who) => (await viewer.call('get_community', { p_id: id })).members.find((x) => x.user_id === who.id);
  const seen = await find(owner, m);
  assert.deepEqual([seen.blocked, seen.avatar_path, seen.username], [true, null, m.me.username]);
  // quem foi bloqueado não é avisado disso
  assert.equal((await find(admin, m)).blocked, false);
  assert.equal(await find(m, owner), undefined);
  const v = await owner.call('get_community', { p_id: id });
  assert.ok(!JSON.stringify([v.activity, v.achievements, await owner.call('get_community_ranking', { p_id: id })]).includes(m.id));
  await assert.rejects(owner.call('get_member_card', { p_user: m.id }), code('user_not_found'));
  await owner.call('remove_member', { p_id: id, p_user: m.id });
  assert.equal(await find(owner, m), undefined);
});

test('participantes de desafio e avisos também respeitam o bloqueio', async () => {
  const [owner, a, b] = await people(3);
  const id = await community(owner, [a, b], 'Desafio');
  const ch = await owner.call('create_challenge', { p_community: id, p: { title: 'Ler junto', kind: 'reading_days', target: 1, starts_on: owner.today, ends_on: owner.today } });
  for (const u of [a, b]) await u.call('join_challenge', { p_id: ch });
  await b.call('send_friend_request', { p_username: a.me.username });
  await a.call('block_user', { p_user: b.id });
  const rows = (await asUser(db, a.id, (tx) => tx.query('select user_id from public.challenge_participants'))).rows.map((r) => r.user_id);
  assert.ok(rows.includes(a.id) && !rows.includes(b.id));
  assert.equal((await a.call('get_notifications')).filter((n) => n.type === 'friend_request').length, 0);
  // o responsável é avisado de quem entra
  const [c] = await people(1);
  await c.call('join_community_by_code', { p_code: (await owner.call('get_community', { p_id: id })).invite_code });
  assert.ok((await owner.call('get_notifications')).some((n) => n.title.startsWith('Nova pessoa') && n.body.startsWith(`${c.me.full_name} `)));
});

test('quem está fora não alcança a comunidade nem o cartão de ninguém', async () => {
  const [owner, m, out] = await people(3);
  const id = await community(owner, [m], 'Fechada');
  for (const fn of ['get_community', 'get_community_ranking']) await assert.rejects(out.call(fn, { p_id: id }), code('community_not_found'));
  await assert.rejects(out.call('get_member_card', { p_user: m.id }), code('user_not_found'));
  await assert.rejects(out.call('join_public_community', { p_id: id }), code('community_not_found'));
});

// ------------------------------------------------------------------- ranking
test('ranking: mesmo resultado do cálculo completo, limitado a 100 linhas mais a própria', async () => {
  const [owner] = await people(1);
  const id = await community(owner, [], 'Multidão');
  await db.exec('set session_replication_role = replica');
  await db.exec(`insert into profiles (id, username, full_name, share_with_communities) select gen_random_uuid(), 'multi' || g, 'M ' || g, true from generate_series(1, 130) g;
    insert into community_members (community_id, user_id) select '${id}', id from profiles where username ~ '^multi[0-9]';
    insert into user_xp_transactions (user_id, kind, source_key, amount, reference_date, reason, idempotency_key)
      select p.id, 'session', d::text, 1 + (hashtext(p.username || d) & 7), current_date - d * 9, 'x', d::text from profiles p, generate_series(0, 9) d where p.username ~ '^multi[0-9]'`);
  await db.exec('set session_replication_role = origin');
  for (const [period, from] of [['all', '-infinity'], ['month', null], ['week', null]]) {
    const range = (await db.query(`select p_from::text f, p_to::text t from private.period_range($1, private.community_today($2))`, [period, id])).rows[0];
    const full = (await db.query(`select m.user_id, coalesce(sum(t.amount), 0)::int as xp, rank() over (order by coalesce(sum(t.amount), 0) desc)::int as position
      from community_members m left join user_xp_transactions t on t.user_id = m.user_id and t.reference_date between $2 and $3 where m.community_id=$1 group by 1`, [id, from ?? range.f, range.t])).rows;
    const truth = new Map(full.map((r) => [r.user_id, r]));
    const r = await owner.call('get_community_ranking', { p_id: id, p_period: period });
    assert.deepEqual([r.items.length, r.total, r.hidden], [101, 131, 0], period);
    for (const x of r.items) assert.deepEqual([x.xp, x.position], [truth.get(x.user_id).xp, truth.get(x.user_id).position]);
    assert.ok(r.items.at(-1).is_me);
    const last = r.items[99].position;
    assert.ok(full.filter((x) => x.position < last).every((x) => r.items.some((i) => i.user_id === x.user_id)));
  }
});

// ----------------------------------------------------------------- pontuação
test('campos de pontuação enviados pelo cliente são ignorados', async () => {
  const [u, other] = await people(2);
  const honest = await other.read();
  const { session } = await u.read({ xp_awarded: 9999, xp_eligible: 9999, status: 'validated', multiplier: 1, plausibility: 100, counted: true, user_id: other.id });
  assert.deepEqual([session.xp_awarded, session.xp_eligible], [honest.session.xp_awarded, honest.session.xp_eligible]);
  assert.equal((await other.call('list_readings')).total, 1);
  const cheat = await u.read({ page_start: 100, page_end: 400, minutes: 2, status: 'validated', counted: true });
  assert.deepEqual([cheat.session.status, cheat.session.xp_awarded], ['review', 0]);
});

test('nota e multiplicador não chegam ao cliente', async () => {
  const [u] = await people(1);
  const { session } = await u.read();
  const all = JSON.stringify([session, await u.call('get_reading', { p_id: session.id }), await u.call('list_readings'), await u.call('get_dashboard'), await u.call('get_me')]);
  assert.doesNotMatch(all, /plausibility|multiplier|full_score|sigma|tolerance|extreme_pace|scoring_config/);
  for (const col of ['plausibility', 'multiplier', 'xp_ceiling', '*']) await assert.rejects(asUser(db, u.id, (tx) => tx.query(`select ${col} from public.reading_sessions`)), denied, col);
  assert.equal((await asUser(db, u.id, (tx) => tx.query('select id, status, xp_awarded from public.reading_sessions'))).rows.length, 1);
});

test('o cliente não executa nenhuma função interna além das usadas pelas políticas', async () => {
  const { rows } = await db.query(`select proname from pg_proc where pronamespace='private'::regnamespace and has_function_privilege('authenticated', oid, 'execute') order by 1`);
  assert.deepEqual(rows.map((r) => r.proname), ['account_active', 'can_see_profile', 'is_admin', 'is_hidden', 'is_member']);
  const [u] = await people(1);
  for (const sql of [`select private.set_scoring('{"xp_per_page": 99}', 'x')`, 'update private.scoring_config set active = false', `insert into private.scoring_config values (9, '{}')`,
    'select private.cfg()']) await assert.rejects(asUser(db, u.id, (tx) => tx.query(sql)), denied, sql);
});

test('parâmetros: versões imutáveis, mudança validada, avaliações antigas preservadas', async () => {
  const base = await createDatabase(); const u = await createUser(base);
  const { session } = await u.read();
  const set = async (p) => (await base.query('select private.set_scoring($1, $2) as v', [JSON.stringify(p), 'teste'])).rows[0].v;
  for (const [bad, message] of [[{ nada: 1 }, /unknown_parameter/], [{ xp_per_page: '9' }, /invalid_value/], [{ xp_per_page: -1 }, /invalid_value/], [{}, /no_changes/],
    [{ level_step: 0 }, /must_be_positive/], [{ timely_days: 1.5 }, /must_be_integer/], [{ partial_score: 80 }, /invalid_score_bands/],
    [{ prior_minutes_per_page: 40 }, /ordinary_session/]]) await assert.rejects(set(bad), message, JSON.stringify(bad));
  await assert.rejects(base.query(`update private.scoring_config set params = '{}' where active`), /append_only/);
  await assert.rejects(base.query('delete from private.scoring_config where version = 1'), /append_only/);
  assert.equal(await set({ xp_per_page: 4 }), 3);
  assert.equal((await base.query('select count(*)::int as n from private.scoring_config where active')).rows[0].n, 1);
  assert.equal((await u.call('get_reading', { p_id: session.id })).xp_awarded, 52);
  assert.equal((await u.read({ page_start: 30, page_end: 39, minutes: 25 })).session.xp_awarded, 40);
  // cada avaliação se reproduz com a versão que registrou
  const { rows } = await base.query('select e.config_version, private.evaluate_session(e.inputs, c.params) = e.result as same from session_evaluations e join private.scoring_config c on c.version = e.config_version order by e.id');
  // o novo registro também reavalia a leitura vizinha; a avaliação original permanece
  assert.deepEqual(rows.map((r) => r.config_version), [2, 3, 3]);
  assert.ok(rows.every((r) => r.same));
  await base.close();
});

// ---------------------------------------------------------------- migrations
test('1.0 com dados → 2.1: totais, XP e avisos preservados; exclusão funciona em conta antiga', async () => {
  const old = await createDatabase(undefined, { until: '20261230' });
  const [a, b] = await people(2, {}, old);
  await a.read({ notes: 'nota-intima' }); await b.read({ page_start: 1, page_end: 90, minutes: 60 });
  await befriend(a, b);
  const id = await a.call('create_community', { p: { name: 'Antiga' } });
  await b.call('join_community_by_code', { p_code: (await a.call('get_community', { p_id: id })).invite_code });
  const count = async () => { const out = {}; for (const t of ['profiles', 'bible_editions', 'reading_sessions', 'session_evaluations', 'reading_goals', 'user_xp_transactions', 'user_achievements', 'communities', 'community_members', 'friendships', 'notifications']) out[t] = (await old.query(`select count(*)::int as n from public.${t}`)).rows[0].n; return out; };
  const [rows, me, sessions] = [await count(), (await a.call('get_me')).progress, (await old.query('select id, status, xp_awarded, plausibility, notes from reading_sessions order by id')).rows];
  await migrate(old, { until: '20261231' }); await migrate(old);
  assert.deepEqual(await count(), rows);
  assert.deepEqual((await a.call('get_me')).progress, me);
  assert.deepEqual((await old.query('select id, status, xp_awarded, plausibility, notes from reading_sessions order by id')).rows, sessions);
  assert.equal((await old.query('select count(*)::int as n from notifications where actor_id is not null')).rows[0].n, 3);
  await rpc(old, a.id, 'delete_account', { p_username: a.me.username }, typedPassword());
  assert.deepEqual(await traces(old, [a.id, a.me.full_name, 'nota-intima']), []);
  assert.equal((await b.call('get_community', { p_id: id })).role, 'owner');
  await old.close();
});
