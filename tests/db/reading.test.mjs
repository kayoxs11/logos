import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase, createUser, addDays, rpc, code } from '../support/db.mjs';

let db;
before(async () => { db = await createDatabase(); });
after(() => db.close());
const xp = async (u) => (await u.call('get_me')).progress.xp;
const ledger = async (u, kind) => (await db.query(
  `select coalesce(sum(amount),0)::int as s from user_xp_transactions where user_id=$1 and ($2::text is null or kind=$2)`, [u.id, kind ?? null])).rows[0].s;

test('cadastro cria perfil, edição e metas; normaliza dados', async () => {
  const u = await createUser(db, { username: 'Maria.Clara', translation: 'NVI', goal_metric: 'pages', goal_target: '4', timezone: 'Marte/Base' });
  assert.equal(u.me.username, 'maria.clara');
  assert.equal(u.me.timezone, 'America/Sao_Paulo');
  assert.equal(u.me.editions[0].translation_code, 'NVI');
  assert.deepEqual(u.me.goals.daily, { metric: 'pages', target: 4, target_pages: null });
  assert.equal(await rpc(db, null, 'username_available', { p_username: 'MARIA.clara' }), false);
  assert.equal(await rpc(db, null, 'username_available', { p_username: 'livre_1' }), true);
  await assert.rejects(createUser(db, { username: 'maria.clara' }));
  const other = await createUser(db);
  await assert.rejects(other.call('update_profile', { p: { username: 'maria.clara' } }), code('username_taken'));
});

test('metadados hostis no cadastro não quebram nem elevam nada', async () => {
  const u = await createUser(db, { goal_target: '999999999999', goal_metric: 'x', translation: "'; drop table", xp: 9999, role: 'admin' });
  assert.equal(u.me.goals.daily.target, 15);
  assert.equal(u.me.progress.xp, 0);
});

test('entradas inválidas são recusadas', async () => {
  const u = await createUser(db);
  await u.call('save_edition', { p: { id: u.edition, name: 'Minha ARA', translation_code: 'ARA', first_page: 1, last_page: 1200 } });
  const cases = [
    [{ page_start: 25, page_end: 12 }, 'page_order'], [{ page_start: 0 }, 'invalid_pages'],
    [{ minutes: 0 }, 'invalid_minutes'], [{ minutes: -5 }, 'invalid_minutes'], [{ minutes: 721 }, 'too_many_minutes'],
    [{ reading_date: addDays(u.today, 1) }, 'future_date'], [{ reading_date: addDays(u.today, -366) }, 'date_too_old'],
    [{ reading_date: null }, 'invalid_date'], [{ page_start: 1195, page_end: 1201 }, 'pages_outside_edition'],
    [{ page_start: 1, page_end: 501 }, 'too_many_pages'], [{ book_id: 999 }, 'invalid_book'],
    [{ book_id: 67 }, 'invalid_book'], [{ chapter_start: 3 }, 'invalid_chapters'],
    [{ chapter_start: 49, chapter_end: 51 }, 'invalid_chapters'], [{ edition_id: randomUUID() }, 'edition_not_found'],
    [{ client_request_id: null }, 'missing_request_id'], [{ notes: 'a'.repeat(2001) }, 'notes_too_long'],
  ];
  for (const [over, expected] of cases) await assert.rejects(u.read(over), code(expected));
  assert.equal(await xp(u), 0);
});

test('edição de outra pessoa não pode ser usada', async () => {
  const [a, b] = [await createUser(db), await createUser(db)];
  await assert.rejects(a.read({ edition_id: b.edition }), code('edition_not_found'));
  await assert.rejects(a.call('save_edition', { p: { id: b.edition, name: 'x', translation_code: 'ARA' } }), code('edition_not_found'));
});

test('campos de pontuação enviados pelo cliente são ignorados', async () => {
  const u = await createUser(db);
  const r = await u.read({ xp_awarded: 9999, status: 'validated', multiplier: 1, pages: 400, page_start: 1, page_end: 100, minutes: 3 });
  assert.equal(r.session.status, 'review');
  assert.equal(r.session.xp_awarded, 0);
  assert.equal(await xp(u), 0);
});

test('reenvio da mesma requisição não duplica; duplicata exata é recusada', async () => {
  const u = await createUser(db);
  const p = u.reading();
  const first = await u.call('register_reading', { p });
  const again = await u.call('register_reading', { p });
  assert.equal(again.session.id, first.session.id);
  assert.equal(again.xp_change, 0);
  await assert.rejects(u.read(), code('duplicate_session'));
  await assert.rejects(u.read({ confirm_overlap: true }), code('duplicate_session'));
  assert.equal((await u.call('list_readings')).total, 1);
});

test('sobreposição pede confirmação e só páginas novas rendem XP', async () => {
  const u = await createUser(db);
  await u.read({ page_start: 10, page_end: 20, minutes: 28 });
  await assert.rejects(u.read({ page_start: 15, page_end: 24, minutes: 25 }), code('overlap_needs_confirmation'));
  const r = await u.read({ page_start: 15, page_end: 24, minutes: 25, confirm_overlap: true });
  assert.equal(r.session.xp_awarded, 4 * 3);
  await u.read({ page_start: 24, page_end: 30, minutes: 18 }); // recomeçar na mesma página é normal
});

test('limites do dia', async () => {
  const u = await createUser(db);
  await u.read({ page_start: 1, page_end: 200, minutes: 500 });
  const second = await u.read({ page_start: 201, page_end: 400, minutes: 500 });
  assert.equal(second.session.xp_awarded, 0);
  assert.equal(await ledger(u, 'session'), 300);
  await assert.rejects(u.read({ page_start: 401, page_end: 500, minutes: 441 }), code('day_overflow'));
});

test('corrigir recalcula e o livro-razão fecha com a sessão', async () => {
  const u = await createUser(db);
  const typo = await u.read({ minutes: 3 });
  assert.equal(typo.session.status, 'review');
  const fixed = await u.call('update_reading', { p_id: typo.session.id, p: u.reading({ minutes: 35 }) });
  assert.equal(fixed.session.xp_awarded, 52);
  assert.equal(await ledger(u, 'session'), 52);
  const lower = await u.call('update_reading', { p_id: typo.session.id, p: u.reading({ page_end: 13, minutes: 6 }) });
  assert.equal(lower.session.xp_awarded, 16);
  // terceira correção: XP não sobe mais
  const third = await u.call('update_reading', { p_id: typo.session.id, p: u.reading({ page_end: 40, minutes: 80 }) });
  assert.equal(third.session.xp_awarded, 16);
  assert.equal(await ledger(u, 'session'), 16);
  const detail = await u.call('get_reading', { p_id: typo.session.id });
  assert.deepEqual(detail.audit.map((a) => a.reason), ['created', 'edited', 'edited', 'edited']);
});

test('depois do prazo, corrigir não aumenta XP; anotações continuam livres', async () => {
  const u = await createUser(db);
  const { session } = await u.read({ page_end: 14, minutes: 8 });
  await db.query(`update reading_sessions set created_at = created_at - interval '8 days', reading_date = reading_date - 8 where id=$1`, [session.id]);
  const date = addDays(u.today, -8);
  const note = await u.call('update_reading', { p_id: session.id, p: u.reading({ page_end: 14, minutes: 8, reading_date: date, notes: 'oi' }) });
  assert.equal(note.session.edit_count, 0);
  const r = await u.call('update_reading', { p_id: session.id, p: u.reading({ page_end: 60, minutes: 120, reading_date: date }) });
  assert.equal(r.session.xp_awarded, session.xp_awarded);
});

test('mudar a data move o XP para o período certo', async () => {
  const u = await createUser(db);
  const { session } = await u.read();
  await u.call('update_reading', { p_id: session.id, p: u.reading({ reading_date: addDays(u.today, -2) }) });
  const { rows } = await db.query(`select reference_date::text as d, sum(amount)::int as s from user_xp_transactions
    where user_id=$1 and kind in ('session','daily_goal') group by 1 order by 1`, [u.id]);
  assert.deepEqual(rows.map((r) => [r.d, r.s]), [[addDays(u.today, -2), 52], [u.today, 0]].map(([d, s], i) => i ? [d, s] : [d, rows[0].s]));
  assert.ok(rows[0].s >= 52);
});

test('excluir devolve o XP, bônus e conquistas, sem apagar a auditoria', async () => {
  const u = await createUser(db);
  const { session } = await u.read();
  assert.ok(await xp(u) > 0);
  await u.call('delete_reading', { p_id: session.id });
  assert.equal(await xp(u), 0);
  assert.equal((await u.call('get_achievements')).items.filter((a) => a.earned_on).length, 0);
  const { rows } = await db.query('select count(*)::int as n from session_evaluations where session_id=$1', [session.id]);
  assert.equal(rows[0].n, 2);
  await u.read(); // pode registrar de novo
  await assert.rejects(u.call('delete_reading', { p_id: session.id }), code('session_not_found'));
});

test('excluir a primeira sessão do dia devolve a base à seguinte', async () => {
  const u = await createUser(db);
  const a = await u.read({ page_start: 1, page_end: 5, minutes: 12 });
  const b = await u.read({ page_start: 6, page_end: 10, minutes: 12 });
  assert.equal(b.session.xp_awarded, 15);
  await u.call('delete_reading', { p_id: a.session.id });
  assert.equal(await ledger(u, 'session'), 25);
});

test('sequências, recordes, calendário e estatísticas saem dos registros', async () => {
  const u = await createUser(db);
  await db.query(`update reading_goals set effective_from = effective_from - 10 where user_id=$1`, [u.id]);
  for (const i of [7, 6, 5, 4, 3, 2, 1]) {
    await u.read({ reading_date: addDays(u.today, -i), page_start: i * 20, page_end: i * 20 + 9, minutes: 20 + i });
  }
  let d = await u.call('get_dashboard');
  assert.deepEqual(d.streak, { current_streak: 7, longest_streak: 7 }); // hoje ainda pode continuar
  assert.equal(await ledger(u, 'achievement') >= 70, true);
  assert.equal(d.totals.sessions, 7);
  assert.equal(d.totals.pages, 70);
  assert.equal(d.totals.minutes, 7 * 20 + 28);
  assert.equal(d.totals.average_minutes, 24);
  assert.equal(d.coverage.ranges.length, 7);
  const s = await u.call('get_statistics', { p_days: 30 });
  assert.equal(s.daily.length, 30);
  assert.equal(s.daily.reduce((n, x) => n + x.pages, 0), 70);
  assert.equal(s.weekly.reduce((n, x) => n + x.pages, 0), 70);
  assert.equal(s.monthly.reduce((n, x) => n + x.minutes, 0), 168);
  const months = [...new Set([7, 1].map((i) => addDays(u.today, -i).slice(0, 7)))];
  let days = 0;
  for (const m of months) days += (await u.call('get_calendar', { p_month: `${m}-01` })).days.filter((x) => x.goal).length;
  assert.equal(days, 7);
  // quebra no meio
  const mid = (await u.call('list_readings', { p_day: addDays(u.today, -4) })).items[0];
  await u.call('delete_reading', { p_id: mid.id });
  d = await u.call('get_dashboard');
  assert.deepEqual(d.streak, { current_streak: 3, longest_streak: 3 });
  assert.equal((await u.call('get_achievements')).items.find((a) => a.code === 'sequencia-7').earned_on, null);
});

test('histórico antigo entra nos totais, sem XP nem sequência', async () => {
  const u = await createUser(db);
  const r = await u.read({ reading_date: addDays(u.today, -8) });
  assert.equal(r.session.status, 'history');
  assert.equal(await xp(u), 0);
  const d = await u.call('get_dashboard');
  assert.equal(d.totals.pages, 14);
  assert.equal(d.streak.longest_streak, 0);
});

test('livro concluído quando todos os capítulos foram cobertos', async () => {
  const u = await createUser(db);
  await u.read({ book_id: 8, page_start: 300, page_end: 302, minutes: 8, chapter_start: 1, chapter_end: 2 });
  assert.deepEqual((await u.call('get_achievements')).books, []);
  const r = await u.read({ book_id: 8, page_start: 303, page_end: 305, minutes: 8, chapter_start: 3, chapter_end: 4 });
  assert.deepEqual((await u.call('get_achievements')).books, [8]);
  assert.ok(r.achievements.some((a) => a.title.includes('Primeiro livro')));
  assert.equal(await ledger(u, 'book'), 50);
  // capítulos demais para o tempo informado não concluem um livro
  const v = await createUser(db);
  await v.read({ book_id: 19, chapter_start: 1, chapter_end: 150, page_start: 600, page_end: 605, minutes: 15 });
  assert.deepEqual((await v.call('get_achievements')).books, []);
});

test('metas: vigência não reescreve dias passados', async () => {
  const u = await createUser(db, { goal_target: '30' });
  await db.query(`update reading_goals set effective_from = effective_from - 5 where user_id=$1`, [u.id]);
  await u.read({ reading_date: addDays(u.today, -1), minutes: 20, page_end: 20 });
  assert.equal(await ledger(u, 'daily_goal'), 0);
  const me = await u.call('save_goals', { p: { daily: { metric: 'minutes', target: 10 }, reading_days: [1, 3, 5], personal_target: 'Ler os evangelhos' } });
  assert.deepEqual(me.reading_days, [1, 3, 5]);
  assert.equal(await ledger(u, 'daily_goal'), 0);
  await u.read({ page_start: 50, page_end: 55, minutes: 15 });
  assert.equal(await ledger(u, 'daily_goal'), 15);
  await assert.rejects(u.call('save_goals', { p: { daily: { metric: 'minutes', target: 0 } } }), code('invalid_goal'));
});

test('edições: padrão única, conflito de páginas, arquivamento', async () => {
  const u = await createUser(db);
  await u.read();
  await assert.rejects(u.call('save_edition', { p: { id: u.edition, name: 'A', translation_code: 'ARA', first_page: 1, last_page: 20 } }), code('edition_pages_conflict'));
  const me = await u.call('save_edition', { p: { name: 'Letra grande', translation_code: 'BJ', first_page: 1, last_page: 2000, is_default: true } });
  assert.deepEqual(me.editions.map((e) => e.is_default), [true, false]);
  await u.read({ edition_id: me.editions[0].id, book_id: 67, page_start: 700, page_end: 703, minutes: 10 });
  await assert.rejects(u.call('archive_edition', { p_id: me.editions[0].id }), code('default_edition'));
  assert.equal((await u.call('archive_edition', { p_id: u.edition })).editions.length, 1);
});

test('a soma das transações sempre iguala o XP das sessões', async () => {
  const { rows } = await db.query(`
    select s.id from reading_sessions s
      left join (select source_key, sum(amount)::int as total from user_xp_transactions where kind='session' group by 1) x
        on x.source_key = s.id::text
     where coalesce(x.total, 0) <> case when s.deleted_at is null then s.xp_awarded else 0 end
       and s.created_at > now() - interval '7 days'`);
  assert.deepEqual(rows, []);
});
