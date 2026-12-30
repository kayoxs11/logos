// 2.3.2: saída, remoção, banimento, convites cancelados e visibilidade das comunidades.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, createUser, migrate, asUser, rpc, addDays, code, typedPassword } from '../support/db.mjs';

let db;
before(async () => { db = await createDatabase(); });
after(() => db.close());
const denied = /permission denied/;
const people = async (n, base = db) => { const out = []; for (let i = 0; i < n; i++) out.push(await createUser(base)); return out; };
/** Responsável, administrador(a) e `n` membros, todos por código. */
async function group(n, p = {}, base = db) {
  const [owner, admin, ...members] = await people(n + 2, base);
  const id = await owner.call('create_community', { p: { name: 'Grupo', ...p } });
  const invite = (await owner.call('get_community', { p_id: id })).invite_code;
  for (const u of [admin, ...members]) await u.call('join_community_by_code', { p_code: invite });
  await owner.call('set_member_role', { p_id: id, p_user: admin.id, p_role: 'admin' });
  return { id, invite, owner, admin, members };
}
const byCode = (u, g) => u.call('join_community_by_code', { p_code: g.invite });
const byDiscovery = (u, g) => u.call('join_public_community', { p_id: g.id });
const invite = (by, g, u) => by.call('invite_to_community', { p_id: g.id, p_username: u.me.username });
const pending = async (u) => (await u.call('get_communities')).invitations;
const answer = (u, i, accept = true) => u.call('respond_community_invitation', { p_id: i.id, p_accept: accept });
const isMember = async (u, g, base = db) => (await base.query('select 1 from community_members where community_id=$1 and user_id=$2', [g.id, u.id])).rows.length === 1;
const restriction = async (u, g, base = db) => (await base.query('select kind from private.community_restrictions where community_id=$1 and user_id=$2', [g.id, u.id])).rows[0]?.kind;
const visibility = async (g) => (await db.query('select visibility from communities where id=$1', [g.id])).rows[0].visibility;
const actions = async (g) => (await db.query(`select action, actor_id, details from audit_logs where entity_type='community' and entity_id=$1 order by id`, [g.id])).rows;
async function shutOut(u, g) {
  await assert.rejects(byCode(u, g), code('entry_restricted'), 'código');
  await assert.rejects(byDiscovery(u, g), code('entry_restricted'), 'descoberta');
  assert.ok(!(await u.call('discover_communities')).some((c) => c.id === g.id), 'busca');
  assert.equal(await isMember(u, g), false);
}

// -------------------------------------------------------------------- entrada
test('saída voluntária: volta por código, descoberta ou convite, sem restrição', async () => {
  const g = await group(1, { visibility: 'public' }); const [m] = g.members;
  for (const back of [() => byCode(m, g), () => byDiscovery(m, g), async () => { await invite(g.admin, g, m); await answer(m, (await pending(m))[0]); }]) {
    await m.call('leave_community', { p_id: g.id });
    assert.equal(await restriction(m, g), undefined);
    await back();
    assert.ok(await isMember(m, g));
  }
  // em comunidade privada, sair não dá passe livre: vale a configuração
  const closed = await group(1); const [n] = closed.members;
  await n.call('leave_community', { p_id: closed.id });
  await assert.rejects(byDiscovery(n, closed), code('community_not_found'));
  await byCode(n, closed);
});

test('remoção: não volta por código, link, descoberta nem código novo', async () => {
  const g = await group(1, { visibility: 'public' }); const [m] = g.members;
  await g.admin.call('remove_member', { p_id: g.id, p_user: m.id });
  assert.equal(await restriction(m, g), 'removed');
  await shutOut(m, g);
  g.invite = await g.owner.call('regenerate_invite_code', { p_id: g.id });
  await shutOut(m, g);
  assert.ok((await m.call('get_notifications')).some((n) => /novo convite ou a liberação/.test(n.body)));
  // outra pessoa entra normalmente
  const [other] = await people(1); await byCode(other, g);
});

test('remoção: um convite novo autoriza; recusado ou cancelado, a restrição continua', async () => {
  const g = await group(1, { visibility: 'public' }); const [m] = g.members;
  await g.owner.call('remove_member', { p_id: g.id, p_user: m.id });
  await invite(g.admin, g, m);
  const [first] = await pending(m);
  await g.admin.call('revoke_community_invitation', { p_id: first.id });
  await assert.rejects(answer(m, first), code('invitation_not_found'));
  await shutOut(m, g);
  await invite(g.admin, g, m);
  await answer(m, (await pending(m))[0], false);
  await shutOut(m, g);
  await g.admin.call('lift_restriction', { p_id: g.id, p_user: m.id });
  await byCode(m, g);
  // removida de novo e convidada: aceitar encerra a restrição e a saída volta a ser livre
  await g.owner.call('remove_member', { p_id: g.id, p_user: m.id });
  await invite(g.owner, g, m); await answer(m, (await pending(m))[0]);
  assert.equal(await restriction(m, g), undefined);
  assert.equal((await m.call('get_community', { p_id: g.id })).role, 'member');
  await m.call('leave_community', { p_id: g.id }); await byCode(m, g);
});

test('convite antigo não contorna remoção nem banimento', async () => {
  const g = await group(2, { visibility: 'public' }); const [a, b] = g.members;
  for (const [u, fn] of [[a, 'remove_member'], [b, 'ban_member']]) {
    const before = (await db.query(`insert into community_invitations (community_id, inviter_id, invitee_id) values ($1,$2,$3) returning id`, [g.id, g.admin.id, u.id])).rows[0];
    await g.owner.call(fn, { p_id: g.id, p_user: u.id });
    await assert.rejects(answer(u, before), code('invitation_not_found'));
    // mesmo que uma linha antiga reaparecesse (restauração parcial, por exemplo), a data a invalida
    await db.query(`set session_replication_role = replica`);
    const old = (await db.query(`insert into community_invitations (community_id, inviter_id, invitee_id, created_at) values ($1,$2,$3, now() - interval '1 day') returning id`, [g.id, g.admin.id, u.id])).rows[0];
    await db.query(`set session_replication_role = origin`);
    assert.deepEqual(await pending(u), []);
    await assert.rejects(answer(u, old), code('invitation_not_found'));
    await shutOut(u, g);
  }
});

test('banimento: nenhum caminho, nem convite, até o responsável revogar', async () => {
  const g = await group(2, { visibility: 'public' }); const [m, plain] = g.members;
  await g.admin.call('ban_member', { p_id: g.id, p_user: m.id });
  await g.admin.call('ban_member', { p_id: g.id, p_user: m.id }); // repetir não muda nem avisa de novo
  assert.equal((await m.call('get_notifications')).filter((n) => /não pode voltar/.test(n.body)).length, 1);
  await shutOut(m, g);
  for (const by of [g.admin, g.owner]) await assert.rejects(invite(by, g, m), code('user_banned'));
  await assert.rejects(g.admin.call('remove_member', { p_id: g.id, p_user: m.id }), code('member_not_found')); // não rebaixa o banimento
  assert.equal(await restriction(m, g), 'banned');

  await assert.rejects(g.admin.call('lift_restriction', { p_id: g.id, p_user: m.id }), code('not_owner'));
  await assert.rejects(plain.call('lift_restriction', { p_id: g.id, p_user: m.id }), code('not_admin'));
  await assert.rejects(m.call('lift_restriction', { p_id: g.id, p_user: m.id }), code('community_not_found'));
  await shutOut(m, g);

  await g.owner.call('lift_restriction', { p_id: g.id, p_user: m.id });
  assert.equal(await isMember(m, g), false); // revogar não coloca ninguém de volta sozinho
  await assert.rejects(g.owner.call('lift_restriction', { p_id: g.id, p_user: m.id }), code('restriction_not_found'));
  await byDiscovery(m, g);
  assert.deepEqual((await actions(g)).map((x) => x.action).filter((x) => /ban/.test(x)), ['community.member_banned', 'community.ban_revoked']);
});

test('quem pode remover e banir', async () => {
  const g = await group(3); const [a, b, c] = g.members;
  await g.owner.call('set_member_role', { p_id: g.id, p_user: b.id, p_role: 'admin' });
  const [stranger] = await people(1);
  for (const fn of ['remove_member', 'ban_member']) {
    const go = (u, target) => u.call(fn, { p_id: g.id, p_user: target.id });
    await assert.rejects(go(a, c), code('not_admin'), fn);
    await assert.rejects(go(stranger, c), code('community_not_found'), fn);
    await assert.rejects(go(g.admin, g.admin), code('use_leave'), fn);
    await assert.rejects(go(g.admin, g.owner), code('member_is_admin'), fn);
    await assert.rejects(go(g.admin, b), code('not_owner'), fn);
    await assert.rejects(go(g.admin, stranger), code('member_not_found'), fn);
  }
  await g.owner.call('ban_member', { p_id: g.id, p_user: b.id });
  await assert.rejects(b.call('get_community_access', { p_id: g.id }), code('community_not_found'));
  // quem foi removido ainda pode ser banido; quem saiu por conta própria, não
  await g.admin.call('remove_member', { p_id: g.id, p_user: a.id }); await g.admin.call('ban_member', { p_id: g.id, p_user: a.id });
  assert.equal(await restriction(a, g), 'banned');
  await c.call('leave_community', { p_id: g.id });
  await assert.rejects(g.owner.call('ban_member', { p_id: g.id, p_user: c.id }), code('member_not_found'));
});

test('cancelar convite: só a administração daquela comunidade, só enquanto não houver resposta', async () => {
  const g = await group(1); const other = await group(0); const [u] = await people(1);
  await invite(g.admin, g, u);
  const [i] = await pending(u);
  for (const by of [g.members[0], other.owner, u]) await assert.rejects(by.call('revoke_community_invitation', { p_id: i.id }), code('invitation_not_found'));
  await g.owner.call('revoke_community_invitation', { p_id: i.id });
  assert.deepEqual(await pending(u), []);
  await assert.rejects(answer(u, i), code('invitation_not_found'));
  // cancelar não é punição: o código continua valendo e um novo convite é possível
  assert.equal(await restriction(u, g), undefined);
  await invite(g.owner, g, u); const [again] = await pending(u);
  await answer(u, again, false);
  await assert.rejects(g.owner.call('revoke_community_invitation', { p_id: again.id }), code('invitation_not_found'));
  await assert.rejects(invite(g.owner, g, u), code('already_invited')); // recusou: não insiste
  await db.query(`insert into audit_logs (actor_id, action, entity_type, entity_id) select $1, 'community.invitation_revoked', 'community', $2 from generate_series(1, 50)`, [g.admin.id, g.id]);
  const [v] = await people(1);
  await assert.rejects(invite(g.admin, g, v), code('too_many_invites'));
});

test('chamadas diretas: tabelas e funções internas fechadas; a regra vale até para o servidor', async () => {
  const g = await group(1, { visibility: 'public' }); const [m] = g.members;
  await g.owner.call('ban_member', { p_id: g.id, p_user: m.id });
  const all = [m, g.admin, g.owner];
  for (const u of all) for (const sql of [
    `insert into public.community_members (community_id, user_id) values ('${g.id}', '${m.id}')`,
    `insert into public.community_invitations (community_id, inviter_id, invitee_id) values ('${g.id}', '${g.owner.id}', '${m.id}')`,
    `update public.community_invitations set status = 'pending'`, `update public.communities set visibility = 'private'`,
    'select * from private.community_restrictions', 'delete from private.community_restrictions',
    `select private.add_member('${g.id}', '${m.id}')`, `select private.expel('${g.id}', '${m.id}', 'removed')`,
    `select private.entry_restriction('${g.id}', '${m.id}')`, `select private.apply_community('${g.id}', '{}', '${m.id}')`,
  ]) await assert.rejects(asUser(db, u.id, (tx) => tx.query(sql)), denied, sql);
  await assert.rejects(db.query('insert into community_members (community_id, user_id) values ($1,$2)', [g.id, m.id]), code('entry_restricted'));
  await assert.rejects(db.query('insert into community_invitations (community_id, inviter_id, invitee_id) values ($1,$2,$3)', [g.id, g.owner.id, m.id]), code('user_banned'));
  // sem sessão ou com sessão encerrada, nada responde
  const id = g.id; const p_user = m.id;
  for (const [fn, args] of [['ban_member', { p_id: id, p_user }], ['lift_restriction', { p_id: id, p_user }], ['get_community_access', { p_id: id }],
    ['revoke_community_invitation', { p_id: id }], ['set_community_visibility', { p_id: id, p_visibility: 'private', p_confirm: true }]]) {
    await assert.rejects(rpc(db, null, fn, args), denied, fn);
    await assert.rejects(rpc(db, g.owner.id, fn, args, { session_id: crypto.randomUUID() }), code('not_authenticated'), fn);
  }
  assert.equal((await db.query(`select relrowsecurity as on from pg_class where oid = 'private.community_restrictions'::regclass`)).rows[0].on, true);
  assert.equal(await isMember(m, g), false);
});

test('a lista de entrada só aparece para a administração e traz o mínimo', async () => {
  const g = await group(2); const [m, plain] = g.members; const [u] = await people(1);
  await g.owner.call('ban_member', { p_id: g.id, p_user: m.id }); await invite(g.admin, g, u);
  for (const [by, error] of [[plain, 'not_admin'], [m, 'community_not_found'], [u, 'community_not_found']]) await assert.rejects(by.call('get_community_access', { p_id: g.id }), code(error));
  const seen = await g.admin.call('get_community_access', { p_id: g.id });
  assert.deepEqual(Object.keys(seen.restrictions[0]).sort(), ['can_lift', 'created_at', 'full_name', 'kind', 'user_id', 'username']);
  assert.deepEqual([seen.restrictions[0].kind, seen.restrictions[0].can_lift], ['banned', false]);
  assert.deepEqual(Object.keys(seen.invitations[0]).sort(), ['created_at', 'full_name', 'id', 'username']);
  assert.equal((await g.owner.call('get_community_access', { p_id: g.id })).restrictions[0].can_lift, true);
  assert.doesNotMatch(JSON.stringify(await plain.call('get_community', { p_id: g.id })), new RegExp(`${m.me.username}"|banned|restriction`));
  // a própria pessoa encontra a restrição na cópia dos dados, sem saber quem a criou
  const copy = await rpc(db, m.id, 'export_account', {}, typedPassword());
  assert.deepEqual(copy.restricoes_em_comunidades.map((r) => [r.comunidade, r.situacao]), [['Grupo', 'banimento']]);
  assert.ok(!JSON.stringify(copy).includes(g.owner.me.username));
});

test('excluir a conta leva a restrição; excluir quem baniu mantém o banimento sem autoria', async () => {
  const g = await group(2); const [m, n] = g.members;
  for (const u of [m, n]) await g.admin.call('ban_member', { p_id: g.id, p_user: u.id });
  await db.query('delete from auth.users where id=$1', [g.admin.id]);
  assert.deepEqual((await db.query('select created_by, kind from private.community_restrictions where community_id=$1', [g.id])).rows, [{ created_by: null, kind: 'banned' }, { created_by: null, kind: 'banned' }]);
  await db.query('delete from auth.users where id=$1', [m.id]);
  assert.equal((await db.query('select 1 from private.community_restrictions where user_id=$1', [m.id])).rows.length, 0);
  assert.equal((await db.query(`select 1 from audit_logs where details ->> 'user' = $1`, [m.id])).rows.length, 0);
  await assert.rejects(byCode(n, g), code('entry_restricted'));
});

// --------------------------------------------------------------- visibilidade
test('visibilidade: administração e membros não mudam, por nenhum caminho', async () => {
  const g = await group(1); const [m] = g.members; const [stranger] = await people(1);
  const set = (u, value, confirm = true) => u.call('set_community_visibility', { p_id: g.id, p_visibility: value, p_confirm: confirm });
  await assert.rejects(set(g.admin, 'public'), code('not_owner'));
  await assert.rejects(set(m, 'public'), code('not_owner'));
  await assert.rejects(set(stranger, 'public'), code('community_not_found'));
  await assert.rejects(g.admin.call('update_community', { p_id: g.id, p: { visibility: 'public', name: 'Tomada' } }), code('not_owner'));
  await assert.rejects(m.call('update_community', { p_id: g.id, p: { visibility: 'public' } }), code('not_admin'));
  await assert.rejects(g.admin.call('update_community', { p_id: g.id, p: { visibility: null } }), code('invalid_visibility'));
  // a regra está na tabela: uma função futura que esqueça de conferir também é barrada
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: g.admin.id })]);
    await tx.query(`update communities set visibility = 'public' where id = $1`, [g.id]);
  }), code('not_owner'));
  assert.equal(await visibility(g), 'private');
  assert.equal((await g.owner.call('get_community', { p_id: g.id })).name, 'Grupo');
  assert.deepEqual((await actions(g)).filter((x) => x.action === 'community.visibility_changed'), []);
  // o restante da edição continua com a administração, inclusive com o campo repetido pela interface anterior
  await g.admin.call('update_community', { p_id: g.id, p: { description: 'Nova', visibility: 'private' } });
  assert.equal((await g.owner.call('get_community', { p_id: g.id })).description, 'Nova');
});

test('visibilidade: o responsável confirma, e ficam registrados autoria, data e valor anterior', async () => {
  const g = await group(1); const [m] = g.members;
  const set = (value, extra = {}) => g.owner.call('set_community_visibility', { p_id: g.id, p_visibility: value, ...extra });
  await assert.rejects(set('public'), code('visibility_not_confirmed'));
  await assert.rejects(set('public', { p_confirm: null }), code('visibility_not_confirmed'));
  await assert.rejects(set('aberta', { p_confirm: true }), code('invalid_visibility'));
  await assert.rejects(g.owner.call('update_community', { p_id: g.id, p: { visibility: 'public' } }), code('visibility_not_confirmed'));
  assert.equal(await visibility(g), 'private');

  await set('public', { p_confirm: true }); await set('public', { p_confirm: true }); // repetir não registra de novo
  await set('private', { p_confirm: true });
  const { rows } = await db.query(`select actor_id, details, created_at > now() - interval '1 minute' as recent from audit_logs where action='community.visibility_changed' and entity_id=$1 order by id`, [g.id]);
  assert.deepEqual(rows, [{ actor_id: g.owner.id, details: { from: 'private', to: 'public' }, recent: true }, { actor_id: g.owner.id, details: { from: 'public', to: 'private' }, recent: true }]);
  for (const u of [m, g.admin]) assert.equal((await u.call('get_notifications')).filter((n) => /agora é (aberta|fechada)/.test(n.body)).length, 2);

  // a permissão acompanha a responsabilidade
  await g.owner.call('transfer_ownership', { p_id: g.id, p_user: g.admin.id });
  await assert.rejects(set('public', { p_confirm: true }), code('not_owner'));
  await g.admin.call('set_community_visibility', { p_id: g.id, p_visibility: 'public', p_confirm: true });
});

test('visibilidade: preserva pessoas, papéis, convites, código, restrições, desafios, leituras e XP; não expõe ninguém', async () => {
  const g = await group(3); const [a, removed, banned] = g.members; const [guest, outsider] = await people(2);
  for (const u of [g.owner, a, removed]) await u.read();
  const ch = await g.owner.call('create_challenge', { p_community: g.id, p: { title: 'Juntos', kind: 'collective_pages', target: 500, starts_on: a.today, ends_on: addDays(a.today, 3) } });
  await a.call('join_challenge', { p_id: ch });
  await g.owner.call('remove_member', { p_id: g.id, p_user: removed.id }); await g.owner.call('ban_member', { p_id: g.id, p_user: banned.id });
  await invite(g.admin, g, guest);
  const snapshot = async () => {
    const out = {};
    for (const t of ['public.community_members', 'public.community_invitations', 'private.community_restrictions', 'public.community_challenges', 'public.challenge_participants',
      'public.reading_sessions', 'public.session_evaluations', 'public.user_xp_transactions', 'public.user_achievements', 'private.reading_totals', 'public.profiles', 'auth.users']) {
      out[t] = (await db.query(`select md5(coalesce(string_agg(to_jsonb(x)::text, ',' order by to_jsonb(x)::text), '')) as h, count(*)::int as n from ${t} x`)).rows[0];
    }
    out.community = (await db.query(`select to_jsonb(c) - 'visibility' as c from communities c where id=$1`, [g.id])).rows[0].c;
    return out;
  };
  const before = await snapshot();
  const result = await g.owner.call('set_community_visibility', { p_id: g.id, p_visibility: 'public', p_confirm: true });
  assert.ok(!result); // a resposta não traz dado algum
  assert.deepEqual(await snapshot(), before);

  const found = (await outsider.call('discover_communities')).find((c) => c.id === g.id);
  assert.deepEqual(Object.keys(found).sort(), ['description', 'id', 'image_path', 'members', 'name', 'slug']);
  await assert.rejects(outsider.call('get_community', { p_id: g.id }), code('community_not_found'));
  for (const t of ['community_members', 'community_invitations']) assert.deepEqual((await asUser(db, outsider.id, (tx) => tx.query(`select * from public.${t}`))).rows, []);
  await shutOut(removed, g); await shutOut(banned, g); // abrir não anistia
  await answer(guest, (await pending(guest))[0]);
  await byCode(outsider, g);
  await g.owner.call('set_community_visibility', { p_id: g.id, p_visibility: 'private', p_confirm: true });
  assert.ok(await isMember(outsider, g) && await isMember(guest, g));
});

test('criar já aberta continua possível e não conta como mudança', async () => {
  const [u] = await people(1);
  const id = await u.call('create_community', { p: { name: 'Aberta', visibility: 'public' } });
  assert.equal(await visibility({ id }), 'public');
  assert.deepEqual((await actions({ id })).map((x) => x.action), ['community.created']);
  await assert.rejects(u.call('create_community', { p: { name: 'Outra', visibility: 'x' } }), code('invalid_visibility'));
});

// ---------------------------------------------------------------- atualização
test('atualizar da 2.3.1 com dados: nada se perde, e quem já tinha sido removido passa a depender de liberação', async () => {
  const old = await createDatabase(undefined, { until: '20270101' });
  const g = await group(5, { visibility: 'public' }, old); const [gone, back, left, reinvited, stays] = g.members;
  await stays.read(); await gone.read();
  for (const u of [gone, back, left, reinvited]) await g.owner.call('remove_member', { p_id: g.id, p_user: u.id });
  await byCode(back, g);                                                    // voltou e continua
  await byCode(left, g); await left.call('leave_community', { p_id: g.id }); // voltou e saiu por conta própria
  await invite(g.owner, g, reinvited);                                      // convite posterior à remoção
  const tables = ['public.communities', 'public.community_members', 'public.community_invitations', 'public.reading_sessions', 'public.user_xp_transactions', 'public.notifications', 'public.audit_logs', 'public.profiles', 'auth.users'];
  const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await old.query(`select md5(coalesce(string_agg(to_jsonb(x)::text, ',' order by to_jsonb(x)::text), '')) as h from ${t} x`)).rows[0].h])));
  const before = await snapshot();
  await migrate(old);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual([await restriction(gone, g, old), await restriction(back, g, old), await restriction(left, g, old), await restriction(stays, g, old)], ['removed', undefined, undefined, undefined]);
  await assert.rejects(byCode(gone, g), code('entry_restricted'));
  await byCode(left, g);
  await answer(reinvited, (await pending(reinvited))[0]);
  assert.ok(await isMember(reinvited, g, old));
  await old.close();
});
