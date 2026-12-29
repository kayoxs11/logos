// Mede a página da comunidade e o ranking com dados simulados, em memória.
//   npm run bench                          tamanhos padrão
//   npm run bench -- 20261231000500        só com as migrations anteriores a esta (comparação)
import { createDatabase, createUser } from '../support/db.mjs';

const until = process.argv[2] ?? '~';
for (const [people, days] of [[100, 100], [100, 400], [500, 100], [500, 400], [1500, 100]]) {
  const db = await createDatabase(undefined, { until });
  const me = await createUser(db);
  const id = await me.call('create_community', { p: { name: 'Simulada' } });
  await db.exec(`set session_replication_role = replica;
    insert into profiles (id, username, full_name) select gen_random_uuid(), 'simulado' || g, 'Pessoa ' || g from generate_series(1, ${people}) g;
    insert into community_members (community_id, user_id) select '${id}', id from profiles where username ~ '^simulado';
    insert into bible_editions (user_id, translation_code, name) select id, 'ARA', 'B' from profiles where username ~ '^simulado';
    insert into reading_sessions (user_id, edition_id, book_id, page_start, page_end, minutes, reading_date, client_request_id, status, counted, xp_awarded)
      select e.user_id, e.id, 1, d + 1, d + 6, 15, current_date - d, gen_random_uuid(), 'validated', true, 28
        from generate_series(0, ${days - 1}) d, bible_editions e where e.name = 'B';
    insert into user_xp_transactions (user_id, kind, source_key, amount, reference_date, reason, idempotency_key)
      select user_id, 'session', id::text, 28, reading_date, 'x', id::text from reading_sessions;
    set session_replication_role = origin`);
  const { rows: [{ has }] } = await db.query(`select to_regproc('private.rebuild_reading_totals') is not null as has`);
  if (has) await db.exec('select private.rebuild_reading_totals()');
  await db.exec('vacuum analyze');
  const time = async (fn, args) => {
    await me.call(fn, args); const all = [];
    for (let i = 0; i < 3; i++) { const t = performance.now(); await me.call(fn, args); all.push(performance.now() - t); }
    return Math.round(all.sort((a, b) => a - b)[1]);
  };
  const page = await time('get_community', { p_id: id });
  const kb = Math.round(JSON.stringify(await me.call('get_community', { p_id: id })).length / 1024);
  console.log(`${people} pessoas, ${days} dias (${people * days} leituras): página ${page} ms, ${kb} KB; ranking ${await time('get_community_ranking', { p_id: id, p_period: 'week' })} ms`);
  await db.close();
}
