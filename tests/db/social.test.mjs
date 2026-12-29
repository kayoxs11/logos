import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, createUser, addDays, code } from '../support/db.mjs';

let db;
before(async () => { db = await createDatabase(); });
after(() => db.close());
const setup = async (n, p = {}) => {
  const people = [];
  for (let i = 0; i < n; i++) people.push(await createUser(db));
  const id = await people[0].call('create_community', { p: { name: 'Célula Betânia', ...p } });
  const c = await people[0].call('get_community', { p_id: id });
  for (const u of people.slice(1)) await u.call('join_community_by_code', { p_code: c.invite_code });
  return { id, people, code: c.invite_code };
};

test('criar, entrar por código, sair', async () => {
  const { id, people: [admin, member], code: invite } = await setup(2, { weekly_goal_minutes: 300 });
  assert.match(invite, /^[A-Z2-9]{8}$/);
  const outsider = await createUser(db);
  await assert.rejects(outsider.call('get_community', { p_id: id }), code('community_not_found'));
  await assert.rejects(outsider.call('get_community_ranking', { p_id: id }), code('community_not_found'));
  await assert.rejects(outsider.call('join_public_community', { p_id: id }), code('community_not_found'));
  await assert.rejects(outsider.call('join_community_by_code', { p_code: 'AAAAAAAA' }), code('invalid_invite_code'));
  await outsider.call('join_community_by_code', { p_code: ` ${invite.slice(0, 4).toLowerCase()}-${invite.slice(4)} ` });
  const view = await member.call('get_community', { p_id: id });
  assert.equal(view.members.length, 3);
  assert.equal(view.is_admin, false);
  await outsider.call('leave_community', { p_id: id });
  await assert.rejects(admin.call('leave_community', { p_id: id }), code('owner_must_transfer'));
  const fresh = await admin.call('regenerate_invite_code', { p_id: id });
  await assert.rejects(outsider.call('join_community_by_code', { p_code: invite }), code('invalid_invite_code'));
  assert.notEqual(fresh, invite);
});

test('só administradores administram', async () => {
  const { id, people: [admin, a, b] } = await setup(3);
  await assert.rejects(a.call('remove_member', { p_id: id, p_user: b.id }), code('not_admin'));
  await assert.rejects(a.call('update_community', { p_id: id, p: { name: 'Tomada' } }), code('not_admin'));
  await assert.rejects(a.call('set_member_role', { p_id: id, p_user: a.id, p_role: 'admin' }), code('not_owner'));
  await assert.rejects(a.call('delete_community', { p_id: id }), code('not_owner'));
  await assert.rejects(a.call('regenerate_invite_code', { p_id: id }), code('not_admin'));
  await admin.call('remove_member', { p_id: id, p_user: b.id });
  await assert.rejects(b.call('get_community', { p_id: id }), code('community_not_found'));
  await admin.call('set_member_role', { p_id: id, p_user: a.id, p_role: 'admin' });
  await assert.rejects(a.call('remove_member', { p_id: id, p_user: admin.id }), code('member_is_admin'));
  await assert.rejects(a.call('transfer_ownership', { p_id: id, p_user: a.id }), code('not_owner'));
  await admin.call('transfer_ownership', { p_id: id, p_user: a.id });
  await admin.call('leave_community', { p_id: id });
  await assert.rejects(a.call('set_member_role', { p_id: id, p_user: a.id, p_role: 'member' }), code('owner_must_transfer'));
  await a.call('leave_community', { p_id: id }); // última pessoa encerra
  assert.equal((await db.query('select 1 from communities where id=$1', [id])).rows.length, 0);
});

test('comunidades públicas podem ser descobertas; privadas não', async () => {
  const { id } = await setup(1, { name: 'Leitura Aberta', visibility: 'public' });
  await setup(1, { name: 'Leitura Fechada' });
  const u = await createUser(db);
  const found = await u.call('discover_communities', { p_query: 'leitura' });
  assert.deepEqual(found.map((c) => c.name), ['Leitura Aberta']);
  assert.equal('invite_code' in found[0], false);
  await u.call('join_public_community', { p_id: id });
  assert.equal((await u.call('get_communities')).mine.length, 1);
});

test('convites diretos', async () => {
  const { id, people: [admin] } = await setup(1);
  const [u, v] = [await createUser(db), await createUser(db)];
  await admin.call('invite_to_community', { p_id: id, p_username: `@${u.me.username}` });
  await assert.rejects(admin.call('invite_to_community', { p_id: id, p_username: u.me.username }), code('already_invited'));
  const [inv] = (await u.call('get_communities')).invitations;
  await assert.rejects(v.call('respond_community_invitation', { p_id: inv.id, p_accept: true }), code('invitation_not_found'));
  await u.call('respond_community_invitation', { p_id: inv.id, p_accept: true });
  assert.equal((await u.call('get_communities')).mine.length, 1);
});

test('ranking: ordem, empates, períodos e privacidade', async () => {
  const { id, people: [a, b, c, d] } = await setup(4);
  await a.read({ page_start: 1, page_end: 10, minutes: 25 });
  await b.read({ page_start: 1, page_end: 30, minutes: 75 });
  await c.read({ page_start: 1, page_end: 10, minutes: 25 });
  await d.read({ page_start: 1, page_end: 50, minutes: 125 });
  await d.call('update_profile', { p: { share_with_communities: false } });
  const r = await a.call('get_community_ranking', { p_id: id, p_period: 'all' });
  assert.deepEqual(r.items.map((i) => [i.user_id === b.id, i.position]), [[true, 1], [false, 2], [false, 2]]);
  assert.equal(r.hidden, 1);
  assert.ok(!JSON.stringify(r).includes(d.id));
  assert.equal(r.items.find((i) => i.is_me).user_id, a.id);
  // o XP mostrado é a soma auditável do livro-razão
  const { rows } = await db.query('select sum(amount)::int as s from user_xp_transactions where user_id=$1', [b.id]);
  assert.equal(r.items[0].xp, rows[0].s);
  // XP fora do período não conta
  await db.query(`update user_xp_transactions set reference_date = reference_date - 40 where user_id=$1`, [b.id]);
  for (const p of ['week', 'month']) {
    const q = await a.call('get_community_ranking', { p_id: id, p_period: p });
    assert.equal(q.items.find((i) => i.user_id === b.id).xp, 0);
  }
  await assert.rejects(a.call('get_community_ranking', { p_id: id, p_period: 'x' }), code('invalid_period'));
});

test('painel da comunidade não expõe anotações nem quem não compartilha', async () => {
  const { id, people: [a, b, c] } = await setup(3);
  await b.read({ notes: 'segredo-do-coracao' });
  await c.read({ page_end: 30, minutes: 50 });
  await c.call('update_profile', { p: { share_with_communities: false } });
  const v = await a.call('get_community', { p_id: id });
  assert.ok(!JSON.stringify(v).includes('segredo'));
  assert.equal(v.stats.total_pages, 14);
  assert.deepEqual(v.activity.map((x) => x.user_id), [b.id]);
  const card = await a.call('get_member_card', { p_user: c.id });
  assert.deepEqual([card.shared, 'progress' in card], [false, false]);
  assert.equal((await a.call('get_member_card', { p_user: b.id })).shared, true);
  await b.call('update_profile', { p: { share_achievements: false } });
  assert.equal('achievements' in (await a.call('get_member_card', { p_user: b.id })), false);
});

test('desafio individual conclui, premia uma vez e sobrevive à exclusão', async () => {
  const { id, people: [admin, m] } = await setup(2);
  await assert.rejects(m.call('create_challenge', { p_community: id, p: {} }), code('not_admin'));
  const base = { title: 'Sete dias', kind: 'reading_days', target: 5, starts_on: admin.today, ends_on: addDays(admin.today, 6) };
  await assert.rejects(admin.call('create_challenge', { p_community: id, p: { ...base, starts_on: addDays(admin.today, -1) } }), code('invalid_period'));
  await assert.rejects(admin.call('create_challenge', { p_community: id, p: { ...base, target: 8 } }), code('invalid_challenge_target'));
  const ch = await admin.call('create_challenge', { p_community: id, p: base });
  await m.call('join_challenge', { p_id: ch });
  // recua o desafio para simular a passagem dos dias
  await db.query('update community_challenges set starts_on = starts_on - 6, ends_on = ends_on - 6 where id=$1', [ch]);
  await db.query('update challenge_participants set joined_on = joined_on - 6 where challenge_id=$1', [ch]);
  for (let i = 4; i >= 0; i--) await m.read({ reading_date: addDays(m.today, -i), page_start: 100 - i * 10, page_end: 105 - i * 10, minutes: 15 });
  const { rows } = await db.query(`select sum(amount)::int as s from user_xp_transactions where user_id=$1 and kind='challenge'`, [m.id]);
  assert.equal(rows[0].s, 40);
  const view = (await m.call('get_community', { p_id: id })).challenges[0];
  assert.deepEqual([view.value, view.completed, view.joined], [5, 1, true]);
  await admin.call('delete_challenge', { p_id: ch });
  await m.read({ page_start: 200, page_end: 205, minutes: 15 });
  assert.ok((await m.call('get_achievements')).items.find((a) => a.code === 'desafio-1').earned_on);
});

test('desafio coletivo soma apenas participantes, desde a entrada', async () => {
  const { id, people: [admin, m, out] } = await setup(3);
  const ch = await admin.call('create_challenge', { p_community: id, p: { title: 'Mil páginas', kind: 'collective_pages', target: 1000, starts_on: admin.today, ends_on: admin.today } });
  await m.call('join_challenge', { p_id: ch });
  for (const u of [admin, m, out]) await u.read();
  assert.equal((await admin.call('get_community', { p_id: id })).challenges[0].value, 28);
});

test('amizade: convite, aceite, recusa, visibilidade', async () => {
  const [a, b, c] = [await createUser(db), await createUser(db), await createUser(db)];
  await assert.rejects(a.call('send_friend_request', { p_username: a.me.username }), code('self_friend'));
  await assert.rejects(a.call('send_friend_request', { p_username: 'ninguem' }), code('user_not_found'));
  await a.call('send_friend_request', { p_username: b.me.username });
  await assert.rejects(a.call('send_friend_request', { p_username: b.me.username }), code('already_requested'));
  await assert.rejects(b.call('send_friend_request', { p_username: a.me.username }), code('request_waiting'));
  const [req] = (await b.call('get_friends')).received;
  await assert.rejects(a.call('respond_friend_request', { p_id: req.id, p_accept: true }), code('invitation_not_found'));
  await assert.rejects(c.call('respond_friend_request', { p_id: req.id, p_accept: true }), code('invitation_not_found'));
  await b.call('respond_friend_request', { p_id: req.id, p_accept: true });
  assert.equal((await a.call('get_friend_ranking', { p_period: 'week' })).items.length, 2);
  await b.call('update_profile', { p: { share_with_friends: false } });
  const r = await a.call('get_friend_ranking');
  assert.deepEqual([r.items.length, r.hidden], [1, 1]);
  await a.call('send_friend_request', { p_username: c.me.username });
  const [req2] = (await c.call('get_friends')).received;
  await c.call('respond_friend_request', { p_id: req2.id, p_accept: false });
  await assert.rejects(a.call('send_friend_request', { p_username: c.me.username }), code('already_requested'));
  assert.equal((await a.call('get_friends')).sent.length, 1);
  await assert.rejects(c.call('get_member_card', { p_user: b.id }), code('user_not_found'));
  await a.call('remove_friend', { p_id: req.id });
  assert.equal((await b.call('get_friends')).friends.length, 0);
});
