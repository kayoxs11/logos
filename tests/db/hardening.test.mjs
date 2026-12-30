// Reforço 2.2: sessões roubadas, entrada em comunidades, totais e cópia dos dados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, createUser, migrate, openSession, asUser, rpc, addDays, code, typedPassword } from '../support/db.mjs';

let db;
before(async () => { db = await createDatabase(); });
after(() => db.close());
const denied = /permission denied/;
const people = async (n, base = db) => { const out = []; for (let i = 0; i < n; i++) out.push(await createUser(base)); return out; };
const setPassword = (u, value) => db.query('update auth.users set encrypted_password=$2 where id=$1', [u.id, value]);
const community = async (owner, p = {}) => {
  const id = await owner.call('create_community', { p: { name: 'Grupo', ...p } });
  return { id, code: (await owner.call('get_community', { p_id: id })).invite_code };
};

// ------------------------------------------------------------------- sessões
test('sessão encerrada, expirada, de outra pessoa ou ausente: o token não vale mais nada', async () => {
  const [u, other] = await people(2);
  await u.read();
  const revoked = await openSession(db, u.id); await db.query('delete from auth.sessions where id=$1', [revoked]);
  const expired = await openSession(db, u.id); await db.query(`update auth.sessions set not_after = now() - interval '1 second' where id=$1`, [expired]);
  const foreign = await openSession(db, other.id);
  const good = { session_id: await openSession(db, u.id) };
  assert.equal((await rpc(db, u.id, 'list_readings', {}, good)).total, 1);
  for (const session_id of [revoked, expired, foreign, undefined]) {
    const claims = { session_id };
    for (const fn of ['get_me', 'list_readings', 'get_communities']) await assert.rejects(rpc(db, u.id, fn, {}, claims), code('not_authenticated'));
    for (const [fn, args] of [['register_reading', { p: u.reading({ page_start: 90, page_end: 95 }) }], ['update_profile', { p: { full_name: 'Invasor' } }],
      ['delete_account', { p_username: u.me.username }], ['export_account', {}]]) {
      await assert.rejects(rpc(db, u.id, fn, args, { ...claims, ...typedPassword() }), code('not_authenticated'), fn);
    }
    // nem lendo as tabelas direto, nem no Storage
    for (const t of ['profiles', 'reading_sessions', 'notifications', 'user_xp_transactions']) {
      assert.equal((await asUser(db, u.id, (tx) => tx.query(`select id from public.${t}`), claims)).rows.length, 0, t);
    }
    await assert.rejects(asUser(db, u.id, (tx) => tx.query(`insert into storage.objects (bucket_id, name) values ('images', $1)`, [`${u.id}/x.webp`]), claims), /row-level security/);
  }
  assert.ok((await asUser(db, u.id, (tx) => tx.query('select id from public.reading_sessions'), good)).rows.length > 0);
});

test('toda tabela pública exige sessão ativa', async () => {
  const { rows } = await db.query(`select tablename from pg_tables t where schemaname='public' and not exists (
    select 1 from pg_policies p where p.schemaname='public' and p.tablename=t.tablename and p.permissive='RESTRICTIVE' and p.qual like '%account_active%')`);
  assert.deepEqual(rows, []);
});

test('excluir a conta derruba na hora todas as sessões dela', async () => {
  const [u] = await people(1);
  const other = { session_id: await openSession(db, u.id) };
  await rpc(db, u.id, 'get_me', {}, other);
  await rpc(db, u.id, 'delete_account', { p_username: u.me.username }, typedPassword());
  for (const claims of [other, {}]) await assert.rejects(rpc(db, u.id, 'get_me', {}, claims), code('not_authenticated'));
  assert.equal((await db.query('select 1 from auth.sessions where user_id=$1', [u.id])).rows.length, 0);
});

test('sessão roubada: sem a senha não exclui nem exporta', async () => {
  const [u] = await people(1);
  for (const claims of [{}, typedPassword(121), typedPassword(3600), { amr: [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }] }]) {
    await assert.rejects(u.call('delete_account', { p_username: u.me.username }, claims), code('reauth_required'));
    await assert.rejects(rpc(db, u.id, 'delete_account', { p_username: u.me.username }, claims), code('reauth_required'));
    await assert.rejects(rpc(db, u.id, 'export_account', {}, claims), code('reauth_required'));
  }
});

test('sessão roubada: trocar a senha não abre caminho para excluir nem exportar', async () => {
  const [u] = await people(1);
  const change = async () => (await db.query('select changed_at from private.password_changes where user_id=$1', [u.id])).rows.length;
  await setPassword(u, 'primeira'); assert.equal(await change(), 0); // definir a primeira senha não é troca
  await setPassword(u, 'primeira'); assert.equal(await change(), 0);
  await setPassword(u, 'do-invasor'); assert.equal(await change(), 1);
  for (const [fn, args] of [['delete_account', { p_username: u.me.username }], ['export_account', {}]]) {
    await assert.rejects(rpc(db, u.id, fn, args, typedPassword()), code('password_just_changed'));
  }
  assert.ok((await u.call('get_notifications')).some((n) => n.title === 'Sua senha foi alterada'));
  await db.query(`update private.password_changes set changed_at = now() - interval '25 hours' where user_id=$1`, [u.id]);
  assert.ok(await rpc(db, u.id, 'export_account', {}, typedPassword()));
  await rpc(db, u.id, 'delete_account', { p_username: u.me.username }, typedPassword());
  await assert.rejects(asUser(db, u.id, (tx) => tx.query('select * from private.password_changes')), denied);
});

// ------------------------------------------------------------------- entrada
for (const [label, block] of [['quem administra bloqueou a pessoa', (admin, u) => admin.call('block_user', { p_user: u.id })],
  ['a pessoa bloqueou quem administra', (admin, u) => u.call('block_user', { p_user: admin.id })]]) {
  for (const role of ['owner', 'admin']) {
    test(`entrada recusada por qualquer caminho: ${label} (${role})`, async () => {
      const [owner, admin, u] = await people(3);
      const c = await community(owner, { name: `Aberta ${role}`, visibility: 'public' });
      await admin.call('join_community_by_code', { p_code: c.code });
      await owner.call('set_member_role', { p_id: c.id, p_user: admin.id, p_role: 'admin' });
      const [blocker, inviter] = role === 'owner' ? [owner, admin] : [admin, owner];
      // o convite foi enviado antes do bloqueio, por outra pessoa da administração
      await inviter.call('invite_to_community', { p_id: c.id, p_username: u.me.username });
      const invitation = (await u.call('get_communities')).invitations[0].id;
      await block(blocker, u);

      await assert.rejects(u.call('join_community_by_code', { p_code: c.code }), code('invalid_invite_code'));
      await assert.rejects(u.call('join_public_community', { p_id: c.id }), code('community_not_found'));
      await assert.rejects(u.call('respond_community_invitation', { p_id: invitation, p_accept: true }), code('invitation_not_found'));
      assert.deepEqual((await u.call('get_communities')).invitations, []);
      assert.ok(!(await u.call('discover_communities')).some((x) => x.id === c.id));
      await assert.rejects(asUser(db, u.id, (tx) => tx.query('insert into public.community_members (community_id, user_id) values ($1,$2)', [c.id, u.id])), denied);
      // a regra está na tabela: nem o servidor insere por engano
      await assert.rejects(db.query('insert into community_members (community_id, user_id) values ($1,$2)', [c.id, u.id]), code('community_not_found'));
      const [late] = await people(1); await block(blocker, late);
      await assert.rejects(inviter.call('invite_to_community', { p_id: c.id, p_username: late.me.username }), code('user_not_found'));

      // desbloquear devolve o acesso; recusar o convite sempre foi possível
      await (label.startsWith('a pessoa') ? u.call('unblock_user', { p_user: blocker.id }) : blocker.call('unblock_user', { p_user: u.id }));
      await u.call('join_community_by_code', { p_code: c.code });
      assert.equal((await u.call('get_community', { p_id: c.id })).role, 'member');
    });
  }
}

test('bloqueio não atrapalha quem já participa, membros comuns nem a administração', async () => {
  const [owner, a, b] = await people(3);
  const c = await community(owner);
  await a.call('join_community_by_code', { p_code: c.code });
  await a.call('block_user', { p_user: b.id });
  await b.call('join_community_by_code', { p_code: c.code }); // bloqueio entre membros não impede a entrada
  await owner.call('block_user', { p_user: a.id });
  await a.call('join_community_by_code', { p_code: c.code }); // já participa: nada muda
  assert.equal((await a.call('get_community', { p_id: c.id })).role, 'member');
  await owner.call('set_member_role', { p_id: c.id, p_user: a.id, p_role: 'admin' });
  await owner.call('set_member_role', { p_id: c.id, p_user: a.id, p_role: 'member' });
  await owner.call('remove_member', { p_id: c.id, p_user: a.id });
  // removida e bloqueada: a resposta fala só da remoção; liberada, o bloqueio ainda vale
  await assert.rejects(a.call('join_community_by_code', { p_code: c.code }), code('entry_restricted'));
  await owner.call('lift_restriction', { p_id: c.id, p_user: a.id });
  await assert.rejects(a.call('join_community_by_code', { p_code: c.code }), code('invalid_invite_code'));
  await owner.call('block_user', { p_user: b.id });
  await owner.call('transfer_ownership', { p_id: c.id, p_user: b.id });
  assert.equal((await b.call('get_community', { p_id: c.id })).role, 'owner');
});

// -------------------------------------------------------------------- totais
const drift = async (base) => (await base.query(`select p.id from profiles p left join private.reading_totals t on t.user_id = p.id
  left join (select user_id, sum(minutes) m, sum(pages) g from reading_sessions where counted and deleted_at is null group by 1) s on s.user_id = p.id
  where (coalesce(t.minutes, 0), coalesce(t.pages, 0)) is distinct from (coalesce(s.m, 0), coalesce(s.g, 0))`)).rows;

test('totais incrementais iguais à soma completa, em registros, correções e exclusões', async () => {
  const [a, b] = await people(2);
  const c = await community(a); await b.call('join_community_by_code', { p_code: c.code });
  const ids = [];
  for (let i = 0; i < 14; i++) {
    const u = i % 2 ? a : b;
    ids.push([u, (await u.read({ page_start: 1 + i * 20, page_end: 6 + i * 20 + (i % 5), minutes: i % 6 === 5 ? 1 : 14 + i, reading_date: addDays(u.today, -(i * 3) % 40) })).session]);
    assert.deepEqual(await drift(db), []);
  }
  for (const [i, [u, s]] of ids.entries()) {
    if (i % 3 === 0) await u.call('delete_reading', { p_id: s.id });
    else await u.call('update_reading', { p_id: s.id, p: u.reading({ page_start: s.page_start, page_end: s.page_end + 1, minutes: i % 4 ? 20 : 1, reading_date: addDays(u.today, -i % 9) }) });
    assert.deepEqual(await drift(db), []);
  }
  const v = await a.call('get_community', { p_id: c.id });
  const truth = (await db.query(`select coalesce(sum(minutes),0)::int m, coalesce(sum(pages),0)::int p,
      coalesce(sum(minutes) filter (where reading_date >= $2::date - extract(dow from $2::date)::int),0)::int wm,
      count(distinct user_id) filter (where reading_date >= $2::date - extract(dow from $2::date)::int)::int wr,
      coalesce(sum(pages) filter (where reading_date >= date_trunc('month', $2::date)),0)::int mp
    from reading_sessions where counted and deleted_at is null and user_id = any($1)`, [[a.id, b.id], v.today])).rows[0];
  assert.deepEqual([v.stats.total_minutes, v.stats.total_pages, v.stats.week_minutes, v.stats.week_readers, v.month.pages], [truth.m, truth.p, truth.wm, truth.wr, truth.mp]);
  // quem não compartilha sai de todos os totais
  await b.call('update_profile', { p: { share_with_communities: false } });
  const own = (await db.query('select coalesce(sum(minutes),0)::int m from reading_sessions where counted and deleted_at is null and user_id=$1', [a.id])).rows[0].m;
  assert.equal((await a.call('get_community', { p_id: c.id })).stats.total_minutes, own);
});

test('atualização da 1.0 e da 2.1 com dados calcula os totais e mantém a página igual', async () => {
  for (const until of ['20261230', '20261231000400']) {
    const old = await createDatabase(undefined, { until });
    const [a, b] = await people(2, old);
    const id = await a.call('create_community', { p: { name: 'Antiga' } });
    await b.call('join_community_by_code', { p_code: (await a.call('get_community', { p_id: id })).invite_code });
    await a.read(); await b.read({ minutes: 30 }); await b.read({ page_start: 40, page_end: 44, minutes: 12 });
    await b.call('delete_reading', { p_id: (await b.read({ page_start: 60, page_end: 64, minutes: 12 })).session.id });
    const before = await a.call('get_community', { p_id: id });
    await migrate(old);
    const now = await a.call('get_community', { p_id: id });
    assert.deepEqual([now.stats, now.activity], [before.stats, before.activity]);
    assert.deepEqual(await drift(old), []);
    await old.close();
  }
});

// --------------------------------------------------------------------- cópia
test('cópia dos dados: completa para a própria pessoa e sem nada de terceiros', async () => {
  const [u, friend, blocked, shy, stranger] = await people(5);
  await u.call('update_profile', { p: { full_name: 'Titular da Conta' } });
  for (const p of [friend, blocked, shy, stranger]) await p.read({ notes: `intimo-${p.id}` });
  await u.read({ notes: 'minha anotação' });
  await u.call('delete_reading', { p_id: (await u.read({ page_start: 70, page_end: 75, minutes: 15 })).session.id });
  await u.call('send_friend_request', { p_username: friend.me.username });
  await friend.call('respond_friend_request', { p_id: (await friend.call('get_friends')).received[0].id, p_accept: true });
  await u.call('send_friend_request', { p_username: shy.me.username });
  await shy.call('respond_friend_request', { p_id: (await shy.call('get_friends')).received[0].id, p_accept: false });
  await u.call('block_user', { p_user: blocked.id }); await stranger.call('block_user', { p_user: u.id });
  await stranger.call('submit_report', { p: { target_type: 'user', target_id: u.id, reason: 'spam', details: 'denuncia-de-terceiro' } });
  await u.call('submit_report', { p: { target_type: 'user', target_id: blocked.id, reason: 'assedio', details: 'meu relato' } });
  const c = await community(u); await friend.call('join_community_by_code', { p_code: c.code });

  const out = await rpc(db, u.id, 'export_account', {}, typedPassword()); const text = JSON.stringify(out);
  assert.equal(out.conta.email, (await db.query('select email from auth.users where id=$1', [u.id])).rows[0].email);
  assert.equal(out.perfil.nome, 'Titular da Conta');
  assert.deepEqual([out.leituras.length, out.leituras.filter((l) => l.excluida_em).length, out.metas.length, out.edicoes.length, out.conquistas.length], [2, 1, 3, 1, 1]);
  assert.ok(text.includes('minha anotação') && text.includes('meu relato'));
  assert.equal(out.xp.reduce((n, x) => n + x.valor, 0), (await u.call('get_me')).progress.xp);
  assert.deepEqual(out.comunidades.map((x) => [x.nome, x.papel]), [['Grupo', 'owner']]);
  // a recusa e o bloqueio feitos por outros continuam sem ser revelados
  assert.deepEqual(out.amizades.map((f) => [f.nome_de_usuario, f.situacao]), [[friend.me.username, 'amigos'], [shy.me.username, 'convite enviado']]);
  assert.deepEqual(out.pessoas_bloqueadas.map((x) => x.nome_de_usuario), [blocked.me.username]);
  assert.equal(out.privacidade.aparecer_na_busca, true);
  assert.equal(out.sessoes_ativas.length, 1);

  for (const p of [friend, blocked, shy, stranger]) for (const secret of [p.id, p.me.full_name, `intimo-${p.id}`, (await db.query('select email from auth.users where id=$1', [p.id])).rows[0].email]) {
    assert.ok(!text.includes(secret), secret);
  }
  assert.ok(!text.includes(stranger.me.username) && !text.includes('denuncia-de-terceiro'));
  assert.doesNotMatch(text, /plausibility|multiplier|reason_codes|sigma|config_version|password|invite_code|encrypted|token/i);
  assert.ok(!text.includes(c.code));
});

test('cópia dos dados: anônimo não chama; não há como pedir a de outra pessoa; o pedido fica registrado', async () => {
  const [u] = await people(1);
  await assert.rejects(rpc(db, null, 'export_account'), denied);
  assert.equal((await db.query(`select pronargs from pg_proc where proname in ('export_account')`)).rows[0].pronargs, 0);
  const first = await rpc(db, u.id, 'export_account', {}, typedPassword());
  assert.deepEqual([first.leituras, first.amizades], [null, null]);
  assert.deepEqual((await rpc(db, u.id, 'export_account', {}, typedPassword())).acoes_registradas.map((x) => x.acao), ['account.exported']);
});
