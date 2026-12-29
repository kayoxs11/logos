import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, createUser, migrate, addDays, code } from '../support/db.mjs';
import { currentVersions } from '../../public/js/lib/legal.js';

let db;
before(async () => { db = await createDatabase(); });
after(() => db.close());
const back = (id, days) => db.query(`update reading_goals set effective_from = effective_from - $2::int where user_id=$1`, [id, days]);

test('atualiza um banco 1.0 com dados, sem perder nada', async () => {
  const old = await createDatabase(undefined, { until: '20261230' });
  const [a, b] = [await createUser(old), await createUser(old)];
  await a.read();
  const { session } = await a.read({ page_start: 30, page_end: 40, minutes: 25 });
  await a.call('delete_reading', { p_id: session.id });
  const id = await a.call('create_community', { p: { name: 'Célula São João' } });
  await b.call('join_community_by_code', { p_code: (await a.call('get_community', { p_id: id })).invite_code });
  await b.call('create_community', { p: { name: '!!!' } });
  const before = await a.call('get_dashboard');
  const xp = (await old.query('select id, amount, reference_date from user_xp_transactions order by id')).rows;
  await migrate(old);
  const now = await a.call('get_dashboard');
  assert.deepEqual([now.progress, now.totals, now.streak], [before.progress, before.totals, before.streak]);
  assert.deepEqual((await old.query('select id, amount, reference_date from user_xp_transactions order by id')).rows, xp);
  const c = await a.call('get_community', { p_id: id });
  assert.deepEqual([c.slug, c.role], ['celula-sao-joao', 'owner']);
  assert.match((await b.call('get_communities')).mine.find((x) => x.name === '!!!').id, /-/);
  // conta antiga nunca aceitou os documentos: o servidor pede antes de receber dado novo
  await assert.rejects(a.read({ page_start: 50, page_end: 60, minutes: 25 }), code('acceptance_required'));
  await a.call('accept_documents', { p: currentVersions(['termos', 'privacidade', 'leitura']) });
  // e continua operando: correção e novo registro sobre dados antigos
  await a.read({ page_start: 50, page_end: 60, minutes: 25 });
  const first = (await a.call('list_readings')).items.find((s) => s.page_start === 12);
  await a.call('update_reading', { p_id: first.id, p: a.reading({ minutes: 40 }) });
  await old.close();
});

test('livro-razão: referência de idempotência única', async () => {
  const u = await createUser(db);
  const { session } = await u.read();
  for (const minutes of [3, 35]) await u.call('update_reading', { p_id: session.id, p: u.reading({ minutes }) });
  const { rows } = await db.query(`select * from user_xp_transactions where user_id=$1 and kind='session' order by id`, [u.id]);
  assert.deepEqual(rows.map((r) => r.amount), [52, -52, 52]);
  assert.equal(new Set(rows.map((r) => r.idempotency_key)).size, 3);
  await assert.rejects(db.query(`insert into user_xp_transactions (user_id,kind,source_key,amount,reference_date,reason,idempotency_key)
    values ($1,'session','x',5,current_date,'x',$2)`, [u.id, rows[0].idempotency_key]), /duplicate key/);
});

test('auditoria guarda antes e depois, nunca a anotação', async () => {
  const u = await createUser(db);
  const { session } = await u.read({ notes: 'intimo' });
  await u.call('update_reading', { p_id: session.id, p: u.reading({ notes: 'intimo 2' }) });
  await u.call('update_reading', { p_id: session.id, p: u.reading({ minutes: 45, notes: 'intimo 2' }) });
  await u.call('delete_reading', { p_id: session.id });
  const { rows } = await db.query('select * from audit_logs where entity_id=$1 order by id', [session.id]);
  assert.deepEqual(rows.map((r) => r.action), ['reading.edited', 'reading.deleted']);
  assert.deepEqual([rows[0].details.before.minutes, rows[0].details.after.minutes, rows[0].actor_id], [35, 45, u.id]);
  assert.ok(!JSON.stringify(rows).includes('intimo'));
});

test('histórico filtra por período, livro e resultado', async () => {
  const u = await createUser(db);
  await u.read();
  await u.read({ book_id: 40, page_start: 900, page_end: 905, minutes: 15, reading_date: addDays(u.today, -3) });
  await u.read({ book_id: 40, page_start: 906, page_end: 950, minutes: 2 });
  assert.equal((await u.call('list_readings', { p_book: 40 })).total, 2);
  const range = await u.call('list_readings', { p_from: addDays(u.today, -5), p_to: addDays(u.today, -1) });
  assert.deepEqual([range.total, range.pages, range.minutes], [1, 6, 15]);
  assert.equal((await u.call('list_readings', { p_status: 'review' })).items[0].page_end, 950);
  assert.equal((await u.call('list_readings', { p_limit: 1, p_offset: 2 })).items.length, 1);
});

test('edição personalizada com editora', async () => {
  const u = await createUser(db);
  const me = await u.call('save_edition', { p: { name: 'Estudo', translation_code: 'NVI', publisher: ' Editora X ', first_page: 1 } });
  const e = me.editions.find((x) => x.name === 'Estudo');
  assert.equal(e.publisher, 'Editora X');
  assert.equal(me.editions.find((x) => x.name !== 'Estudo').publisher, null);
  assert.equal((await u.call('save_edition', { p: { ...e, publisher: '' } })).editions.find((x) => x.id === e.id).publisher, null);
  await assert.rejects(u.call('save_edition', { p: { ...e, publisher: 'x'.repeat(81) } }), code('invalid_publisher'));
});

test('meta combinada exige tempo e páginas', async () => {
  const u = await createUser(db);
  await u.call('save_goals', { p: { daily: { metric: 'both', target: 30, target_pages: 10 }, consistency_days: 4 } });
  await u.read({ page_start: 1, page_end: 8, minutes: 35 });
  let d = await u.call('get_dashboard');
  assert.deepEqual(d.daily, { metric: 'both', target: 30, value: 35, target_pages: 10, value_pages: 8 });
  assert.equal(d.week_days.some((x) => x.goal), false);
  assert.ok((await u.read({ page_start: 9, page_end: 12, minutes: 10 })).goal_completed);
  d = await u.call('get_dashboard');
  assert.deepEqual(d.consistency, { target: 4, days: 1 });
  assert.equal(d.periods.week_minutes, 45);
  assert.equal(d.achievements.length, 1);
  await assert.rejects(u.call('save_goals', { p: { daily: { metric: 'both', target: 30 } } }), code('invalid_goal'));
  await assert.rejects(u.call('save_goals', { p: { consistency_days: 8 } }), code('invalid_goal'));
});

test('papéis: dono, administração e membro', async () => {
  const [owner, admin, admin2, m] = [await createUser(db), await createUser(db), await createUser(db), await createUser(db)];
  const id = await owner.call('create_community', { p: { name: 'Papéis', slug: 'os-papeis' } });
  const { invite_code } = await owner.call('get_community', { p_id: id });
  for (const u of [admin, admin2, m]) await u.call('join_community_by_code', { p_code: invite_code });
  for (const u of [admin, admin2]) await owner.call('set_member_role', { p_id: id, p_user: u.id, p_role: 'admin' });
  assert.equal('invite_code' in await m.call('get_community', { p_id: id }), false);
  assert.equal((await admin.call('get_community', { p_id: id })).invite_code, invite_code);
  await assert.rejects(m.call('invite_to_community', { p_id: id, p_username: 'x' }), code('not_admin'));
  await assert.rejects(admin.call('remove_member', { p_id: id, p_user: owner.id }), code('member_is_admin'));
  await assert.rejects(admin.call('remove_member', { p_id: id, p_user: admin2.id }), code('not_owner'));
  await assert.rejects(admin.call('set_member_role', { p_id: id, p_user: m.id, p_role: 'admin' }), code('not_owner'));
  await assert.rejects(owner.call('set_member_role', { p_id: id, p_user: m.id, p_role: 'owner' }), code('invalid_role'));
  await admin.call('remove_member', { p_id: id, p_user: m.id });
  assert.ok((await m.call('get_notifications')).some((n) => n.type === 'community'));
  await owner.call('remove_member', { p_id: id, p_user: admin2.id });
  const other = await createUser(db);
  await assert.rejects(other.call('create_community', { p: { name: 'Outra', slug: 'os-papeis' } }), code('slug_taken'));
  await assert.rejects(other.call('create_community', { p: { name: 'Outra', slug: 'Com espaço' } }), code('invalid_slug'));
  assert.equal((await other.call('get_communities')).mine.length, 0);
});

test('painel: mês e conquistas de quem compartilha', async () => {
  const [a, b, c] = [await createUser(db), await createUser(db), await createUser(db)];
  const id = await a.call('create_community', { p: { name: 'Partilha' } });
  const { invite_code } = await a.call('get_community', { p_id: id });
  for (const u of [b, c]) { await u.call('join_community_by_code', { p_code: invite_code }); await u.read(); }
  await c.call('update_profile', { p: { share_achievements: false } });
  const v = await a.call('get_community', { p_id: id });
  assert.deepEqual([v.month.pages, v.month.readers], [28, 2]);
  assert.deepEqual([...new Set(v.achievements.map((x) => x.user_id))], [b.id]);
});

test('sequência em grupo: metade dos participantes por dia; conclusão notifica todos uma vez', async () => {
  const people = []; for (let i = 0; i < 4; i++) people.push(await createUser(db));
  const [a, b, c, d] = people;
  const id = await a.call('create_community', { p: { name: 'Sequência' } });
  const { invite_code } = await a.call('get_community', { p_id: id });
  for (const u of [b, c, d]) await u.call('join_community_by_code', { p_code: invite_code });
  const ch = await a.call('create_challenge', { p_community: id, p: { title: 'Três dias', kind: 'group_streak', target: 3, starts_on: a.today, ends_on: addDays(a.today, 5) } });
  for (const u of [b, c, d]) await u.call('join_challenge', { p_id: ch });
  await db.query('update community_challenges set starts_on = starts_on - 4, ends_on = ends_on - 4 where id=$1', [ch]);
  await db.query('update challenge_participants set joined_on = joined_on - 4 where challenge_id=$1', [ch]);
  const state = async () => (await a.call('get_community', { p_id: id })).challenges[0];
  for (const n of [2, 1, 0]) await a.read({ reading_date: addDays(a.today, -n), page_start: 10 + n * 20, page_end: 15 + n * 20, minutes: 15 });
  assert.equal((await state()).value, 0); // uma pessoa de quatro não basta
  const ids = [];
  for (const n of [2, 1, 0]) ids.push((await b.read({ reading_date: addDays(b.today, -n), page_start: 10 + n * 20, page_end: 15 + n * 20, minutes: 15 })).session.id);
  assert.deepEqual([(await state()).value, (await state()).completed_on], [3, a.today]);
  await b.read({ page_start: 200, page_end: 205, minutes: 15 });
  const done = async (u) => (await u.call('get_notifications')).filter((n) => n.type === 'challenge_completed').length;
  assert.deepEqual([await done(a), await done(d)], [1, 1]);
  await b.call('delete_reading', { p_id: ids[1] });
  assert.deepEqual([(await state()).value, (await state()).completed_on], [1, null]);
});

test('busca de pessoas respeita privacidade e trata curingas como texto', async () => {
  const [a, b, hidden] = [await createUser(db, { username: 'busca_um' }), await createUser(db, { username: 'busca_dois' }), await createUser(db, { username: 'busca_oculto' })];
  await hidden.call('update_profile', { p: { searchable: false } });
  assert.deepEqual((await a.call('search_users', { p_query: '@Busca' })).map((x) => x.username), ['busca_dois']);
  assert.deepEqual(await a.call('search_users', { p_query: '%%%' }), []);
  await assert.rejects(a.call('search_users', { p_query: 'bu' }), code('query_too_short'));
  await a.call('send_friend_request', { p_username: 'busca_dois' });
  assert.equal((await a.call('search_users', { p_query: 'busca_dois' }))[0].relation, 'sent');
  assert.equal((await b.call('search_users', { p_query: 'busca_um' }))[0].relation, 'received');
});

test('bloquear desfaz a amizade e fecha todos os caminhos', async () => {
  const [a, b] = [await createUser(db), await createUser(db)];
  const id = await b.call('create_community', { p: { name: 'Insistente' } });
  await a.call('send_friend_request', { p_username: b.me.username });
  await b.call('respond_friend_request', { p_id: (await b.call('get_friends')).received[0].id, p_accept: true });
  await b.call('invite_to_community', { p_id: id, p_username: a.me.username });
  await a.call('block_user', { p_user: b.id });
  assert.equal((await b.call('get_friends')).friends.length, 0);
  assert.equal((await a.call('get_communities')).invitations.length, 0);
  for (const [x, y] of [[a, b], [b, a]]) {
    await assert.rejects(x.call('send_friend_request', { p_username: y.me.username }), code('user_not_found'));
    assert.deepEqual(await x.call('search_users', { p_query: y.me.username }).then((r) => r.filter((p) => p.user_id === y.id)), []);
    await assert.rejects(x.call('get_member_card', { p_user: y.id }), code('user_not_found'));
  }
  await assert.rejects(b.call('invite_to_community', { p_id: id, p_username: a.me.username }), code('user_not_found'));
  assert.equal((await b.call('get_blocked_users')).length, 0);
  assert.equal((await a.call('get_blocked_users'))[0].user_id, b.id);
  await a.call('unblock_user', { p_user: b.id });
  await b.call('send_friend_request', { p_username: a.me.username });
  await assert.rejects(a.call('block_user', { p_user: a.id }), code('self_block'));
});

test('denúncias: validação e uma aberta por alvo', async () => {
  const [a, b] = [await createUser(db), await createUser(db)];
  const send = (p) => a.call('submit_report', { p: { target_type: 'user', target_id: b.id, reason: 'spam', ...p } });
  await send({}); await send({ reason: 'assedio', details: 'mensagem' });
  const { rows } = await db.query('select reason, details from reports where reporter_id=$1', [a.id]);
  assert.deepEqual(rows, [{ reason: 'assedio', details: 'mensagem' }]);
  for (const bad of [{ reason: 'x' }, { target_id: a.id }, { target_type: 'community' }]) await assert.rejects(send(bad), code('invalid_report'));
});

test('avisos por horário: uma vez só, no dia certo, e com opção de desligar', async () => {
  const u = await createUser(db);
  const { rows: [{ hour }] } = await db.query(`select extract(hour from now() at time zone 'UTC')::int as hour`);
  // escolhe um fuso em que agora sejam 19 h (Etc/GMT+N = UTC−N)
  const shift = ((hour - 19) % 24 + 24) % 24; const zone = shift === 0 ? 'Etc/GMT' : shift <= 12 ? `Etc/GMT+${shift}` : `Etc/GMT-${24 - shift}`;
  await u.call('update_profile', { p: { timezone: zone } }); await back(u.id, 3);
  const reminders = async () => (await u.call('get_notifications')).filter((n) => n.type === 'goal_reminder');
  await u.call('update_profile', { p: { goal_reminders: false } }); await u.call('sync_notifications');
  assert.equal((await reminders()).length, 0);
  await u.call('update_profile', { p: { goal_reminders: true } });
  await u.call('sync_notifications'); await u.call('sync_notifications');
  const [r, ...more] = await reminders();
  assert.equal(more.length, 0);
  await u.call('mark_notifications_read', { p_id: r.id });
  assert.ok((await reminders())[0].read_at);
  // desafio que começou depois da entrada
  const id = await u.call('create_community', { p: { name: 'Começo' } });
  const today = (await u.call('get_me')).today;
  await u.call('create_challenge', { p_community: id, p: { title: 'Já vai', kind: 'reading_days', target: 2, starts_on: addDays(today, 1), ends_on: addDays(today, 4) } });
  await u.call('sync_notifications');
  await db.query('update community_challenges set starts_on = starts_on - 1 where community_id=$1', [id]);
  await db.query('update challenge_participants set joined_on = joined_on - 1 where user_id=$1', [u.id]);
  await u.call('sync_notifications'); await u.call('sync_notifications');
  assert.equal((await u.call('get_notifications')).filter((n) => n.type === 'challenge_started').length, 1);
});
