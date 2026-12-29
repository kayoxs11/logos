// 2.3: aceites, consentimentos, padrões de privacidade, solicitações, cópia e retenção.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, code, createDatabase, createUser, migrate, rpc, typedPassword } from '../support/db.mjs';
import { currentVersions, documents } from '../../public/js/lib/legal.js';

let db;
before(async () => { db = await createDatabase(); });
after(() => db.close());
const denied = /permission denied/;
const all = currentVersions(['termos', 'privacidade', 'leitura']);
const records = async (id, base = db) => (await base.query(`select kind, granted, source from private.consent_records where user_id = $1 order by id`, [id])).rows.map((r) => `${r.kind}:${r.granted ? 'sim' : 'não'}:${r.source}`);
const recipients = async () => (await db.query('select * from private.marketing_recipients()')).rows;
const emailOf = async (id) => (await db.query('select email from auth.users where id = $1', [id])).rows[0].email;

test('cadastro registra cada aceite em separado; novidades só com a própria caixa', async () => {
  const u = await createUser(db);
  assert.deepEqual(await records(u.id), ['termos:sim:cadastro', 'privacidade:sim:cadastro', 'leitura:sim:cadastro']);
  assert.deepEqual((await u.call('get_me')).pending, []);
  assert.equal((await u.call('get_privacy')).marketing, false);
  const m = await createUser(db, { accepted: { ...all, ...currentVersions(['marketing']) } });
  assert.equal((await m.call('get_privacy')).marketing, true);
  assert.equal((await m.call('get_privacy')).history.find((h) => h.kind === 'termos').sha256, documents.termos.sha256);
});

test('sem aceite, com versão errada ou metadados hostis: a conta não grava dado novo', async () => {
  const ok = await createUser(db); const group = await ok.call('create_community', { p: { name: 'Aberta', visibility: 'public' } });
  for (const accepted of [undefined, null, 'tudo', [], { termos: true, privacidade: '9.9' }, { ...all, leitura: undefined }]) {
    const u = await createUser(db, { accepted });
    assert.ok((await u.call('get_me')).pending.length > 0);
    await assert.rejects(u.read(), code('acceptance_required'));
    await assert.rejects(u.call('create_community', { p: { name: 'Grupo' } }), code('acceptance_required'));
    await assert.rejects(u.call('join_public_community', { p_id: group }), code('acceptance_required'));
    await assert.rejects(u.call('send_friend_request', { p_username: ok.me.username }), code('acceptance_required'));
    await assert.rejects(u.call('accept_documents', { p: { termos: '9.9' } }), code('documents_changed'));
    await assert.rejects(u.call('accept_documents', { p: { marketing: '0.1' } }), code('documents_changed'));
    assert.deepEqual((await u.call('accept_documents', { p: all })).pending, []);
    await u.read();
  }
});

test('conta sem aceite ainda baixa os dados e exclui a conta', async () => {
  const u = await createUser(db, { accepted: null });
  assert.equal((await rpc(db, u.id, 'export_account', {}, typedPassword())).conta.email, await emailOf(u.id));
  await rpc(db, u.id, 'delete_account', { p_username: u.me.username }, typedPassword());
});

test('contas novas não mostram nada a ninguém; as antigas ficam como estavam', async () => {
  const shown = async (base, id) => Object.values((await base.query('select share_with_friends, share_with_communities, share_achievements, searchable from profiles where id = $1', [id])).rows[0]);
  const u = await createUser(db, { defaults: true });
  assert.deepEqual(await shown(db, u.id), [false, false, false, false]);
  const other = await createUser(db);
  assert.deepEqual(await other.call('search_users', { p_query: u.me.username }), []);
  const old = await createDatabase(undefined, { until: '20261231000700' });
  const before = await createUser(old, { defaults: true }); await migrate(old);
  assert.deepEqual(await shown(old, before.id), [true, true, true, true]);
  assert.deepEqual((await before.call('get_me')).pending, ['termos', 'privacidade', 'leitura']);
  await old.close();
});

test('ninguém lê, forja, altera ou apaga registros de aceite', async () => {
  const [u, v] = [await createUser(db), await createUser(db)];
  for (const sql of ['select * from private.consent_records', `insert into private.consent_records (user_id, kind, document_id, granted, source) values ('${v.id}', 'marketing', 4, true, 'cadastro')`,
    'update private.consent_records set granted = false', 'delete from private.consent_records', 'select * from private.legal_documents', 'select * from private.unsubscribe_tokens',
    'select * from private.privacy_requests', 'select * from private.marketing_recipients()', 'select private.run_retention()', `select private.answer_request('x','respondida','x')`,
    `select private.publish_document('termos','7.0','${'a'.repeat(64)}',false)`]) await assert.rejects(asUser(db, u.id, (tx) => tx.query(sql)), denied, sql);
  // nem quem opera o banco reescreve o passado sem querer
  await assert.rejects(db.query('update private.consent_records set granted = false where user_id = $1', [v.id]), /immutable_record/);
  await assert.rejects(db.query('delete from private.consent_records where user_id = $1', [v.id]), /immutable_record/);
  await assert.rejects(db.query(`update private.legal_documents set sha256 = $1 where kind = 'termos'`, ['b'.repeat(64)]), /immutable_record/);
  for (const [fn, args] of [['get_privacy', {}], ['accept_documents', { p: all }], ['set_consent', { p_kind: 'marketing', p_granted: true, p_version: '0.1' }], ['submit_privacy_request', { p_kind: 'outro', p_message: 'mensagem longa' }]]) {
    await assert.rejects(rpc(db, null, fn, args), denied, fn);
  }
  // nenhuma função aceita o identificador de outra pessoa
  const { rows } = await db.query(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('get_privacy','accept_documents','set_consent','submit_privacy_request','export_account') and 'uuid'::regtype = any (proargtypes)`);
  assert.deepEqual(rows, []);
});

test('novidades: autorizar, retirar e descadastrar pelo link, sem entrar', async () => {
  const [u, v] = [await createUser(db), await createUser(db)]; const version = currentVersions(['marketing']).marketing;
  const has = async (x) => (await recipients()).find((r) => r.email === xs.get(x)); const xs = new Map([[u, await emailOf(u.id)], [v, await emailOf(v.id)]]);
  assert.equal(await has(u), undefined);
  await assert.rejects(u.call('set_consent', { p_kind: 'marketing', p_granted: true, p_version: '9.9' }), code('documents_changed'));
  await assert.rejects(u.call('set_consent', { p_kind: 'termos', p_granted: false, p_version: '0.1' }), code('invalid_consent'));
  for (const x of [u, v]) await x.call('set_consent', { p_kind: 'marketing', p_granted: true, p_version: version });
  const { token } = await has(u); assert.ok(token);
  for (const bad of ['', 'x', null, '00000000-0000-0000-0000-000000000000']) await rpc(db, null, 'unsubscribe', { p_token: bad });
  assert.ok(await has(u) && await has(v));
  await rpc(db, null, 'unsubscribe', { p_token: token }); await rpc(db, null, 'unsubscribe', { p_token: token });
  assert.equal(await has(u), undefined); assert.ok(await has(v));
  assert.deepEqual((await records(u.id)).slice(3), ['marketing:sim:aplicativo', 'marketing:não:descadastro']);
  assert.deepEqual((await u.call('get_me')).pending, [], 'retirar novidades não afeta a conta');
  await v.call('set_consent', { p_kind: 'marketing', p_granted: false, p_version: null }); assert.equal(await has(v), undefined);
  await v.call('set_consent', { p_kind: 'marketing', p_granted: true, p_version: version });
  await db.query('update auth.users set email_confirmed_at = null where id = $1', [v.id]); assert.equal(await has(v), undefined);
});

test('retirar a autorização de leitura esconde o progresso, para novos registros e pode ser desfeito', async () => {
  const [u, v] = [await createUser(db), await createUser(db)];
  const id = await u.call('create_community', { p: { name: 'Retirada' } }); const { invite_code } = await u.call('get_community', { p_id: id });
  await v.call('join_community_by_code', { p_code: invite_code }); const { session } = await v.read();
  await u.call('create_challenge', { p_community: id, p: { title: 'Juntos', kind: 'collective_pages', target: 100, starts_on: u.today, ends_on: u.today } });
  const [challenge] = (await v.call('get_community', { p_id: id })).challenges; await v.call('join_challenge', { p_id: challenge.id });
  assert.ok((await u.call('get_community', { p_id: id })).activity.length);
  await v.call('set_consent', { p_kind: 'leitura', p_granted: false, p_version: null });
  const seen = await u.call('get_community', { p_id: id });
  assert.deepEqual([seen.activity, seen.stats.total_minutes, seen.challenges[0].participants], [[], 0, 1]);
  assert.ok(!(await u.call('get_community_ranking', { p_id: id, p_period: 'all' })).items.some((x) => x.user_id === v.id));
  assert.deepEqual((await v.call('get_me')).pending, ['leitura']);
  await assert.rejects(v.read({ page_start: 90, page_end: 95 }), code('acceptance_required'));
  await v.call('delete_reading', { p_id: session.id }); // apagar continua possível
  await v.call('accept_documents', { p: { leitura: all.leitura } }); await v.read({ page_start: 90, page_end: 95, minutes: 15 });
  assert.equal((await v.call('get_me')).share_with_communities, false, 'autorizar de novo não religa o compartilhamento');
});

test('versão nova: aceites antigos ficam, só mudança relevante pede novo aceite, todos são avisados', async () => {
  const base = await createDatabase(); const u = await createUser(base);
  const publish = (kind, version, required) => base.query('select private.publish_document($1, $2, $3, $4)', [kind, version, version[0].repeat(64), required]);
  await publish('privacidade', '1.0', false); assert.deepEqual((await u.call('get_me')).pending, []);
  await publish('termos', '1.0', true); assert.deepEqual((await u.call('get_me')).pending, ['termos']);
  await assert.rejects(u.read(), code('acceptance_required'));
  await assert.rejects(u.call('accept_documents', { p: { termos: '0.1' } }), code('documents_changed'));
  await u.call('accept_documents', { p: { termos: '1.0' } }); await u.read();
  const h = (await u.call('get_privacy')).history.filter((x) => x.kind === 'termos');
  assert.deepEqual(h.map((x) => x.version), ['1.0', '0.1']);
  assert.equal((await u.call('get_notifications')).filter((n) => /mud(aram|ou)$/.test(n.title)).length, 2);
  await assert.rejects(publish('termos', '1.0', true)); await base.close();
});

test('solicitações: protocolo, histórico, limite e isolamento', async () => {
  const [u, v] = [await createUser(db), await createUser(db)];
  for (const [k, m] of [['x', 'mensagem longa'], ['acesso', 'curta'], ['acesso', 'a'.repeat(2001)], [null, null]]) await assert.rejects(u.call('submit_privacy_request', { p_kind: k, p_message: m }), code('invalid_request'));
  const protocol = await u.call('submit_privacy_request', { p_kind: 'revisao', p_message: 'Quero revisão da leitura de ontem.' });
  assert.match(protocol, /^LG-[0-9A-F]{10}$/);
  assert.deepEqual((await v.call('get_privacy')).requests, []);
  await db.query(`select private.answer_request($1, 'em_analise', '')`, [protocol]); await db.query(`select private.answer_request($1, 'respondida', 'Revisado: sem mudança.')`, [protocol]);
  await assert.rejects(db.query(`select private.answer_request('LG-0', 'respondida', '')`), /não encontrada/);
  const [r] = (await u.call('get_privacy')).requests;
  assert.deepEqual([r.status, r.events.map((e) => e.status), r.events.at(-1).body], ['respondida', ['recebida', 'em_analise', 'respondida'], 'Revisado: sem mudança.']);
  assert.ok((await u.call('get_notifications')).some((n) => n.body.includes(protocol)));
  for (let i = 0; i < 4; i++) await u.call('submit_privacy_request', { p_kind: 'outro', p_message: `Pedido número ${i}` });
  await assert.rejects(u.call('submit_privacy_request', { p_kind: 'outro', p_message: 'Mais um pedido' }), code('too_many_requests'));
});

test('cópia inclui estatísticas, aceites, preferências e solicitações, só da própria pessoa', async () => {
  const [u, v] = [await createUser(db), await createUser(db)]; await u.read();
  await u.call('submit_privacy_request', { p_kind: 'acesso', p_message: 'Pedido do titular' }); await v.call('submit_privacy_request', { p_kind: 'acesso', p_message: 'Pedido alheio' });
  const out = await rpc(db, u.id, 'export_account', {}, typedPassword());
  assert.deepEqual([out.formato, out.consentimentos.length, out.solicitacoes.length, out.estatisticas.totais.sessions], [2, 3, 1, 1]);
  assert.equal(out.formulario_de_cadastro.username, u.me.username);
  assert.ok(!JSON.stringify(out).includes('Pedido alheio'));
  await assert.rejects(rpc(db, u.id, 'export_account', {}, typedPassword(300)), code('reauth_required'));
});

test('excluir a conta leva aceites, solicitações e o link de descadastro', async () => {
  const u = await createUser(db, { accepted: { ...all, ...currentVersions(['marketing']) } });
  await u.call('submit_privacy_request', { p_kind: 'exclusao', p_message: 'Quero sair daqui' }); await recipients();
  await rpc(db, u.id, 'delete_account', { p_username: u.me.username }, typedPassword());
  for (const t of ['consent_records', 'privacy_requests', 'unsubscribe_tokens']) assert.equal((await db.query(`select count(*)::int n from private.${t} where user_id = $1`, [u.id])).rows[0].n, 0, t);
  assert.equal((await db.query('select count(*)::int n from private.privacy_request_events e where not exists (select 1 from private.privacy_requests r where r.id = e.request_id)')).rows[0].n, 0);
});

test('retenção: apaga só o vencido e nunca o que espera revisão jurídica', async () => {
  const base = await createDatabase(); const [u, v, w] = [await createUser(base), await createUser(base), await createUser(base)];
  await u.read({ notes: 'fica' });
  const gone = (await u.read({ page_start: 40, page_end: 45, minutes: 15 })).session.id; const recent = (await u.read({ page_start: 60, page_end: 65, minutes: 15 })).session.id;
  for (const id of [gone, recent]) await u.call('delete_reading', { p_id: id });
  await base.query(`update reading_sessions set deleted_at = now() - interval '31 days' where id = $1`, [gone]);
  await v.call('submit_report', { p: { target_type: 'user', target_id: u.id, reason: 'spam', details: 'x' } });
  await u.call('submit_privacy_request', { p_kind: 'outro', p_message: 'pedido antigo aqui' });
  await u.call('send_friend_request', { p_username: v.me.username }); await u.call('send_friend_request', { p_username: w.me.username });
  await v.call('respond_friend_request', { p_id: (await v.call('get_friends')).received[0].id, p_accept: true });
  await base.exec(`update friendships set created_at = now() - interval '1 year'; update notifications set created_at = now() - interval '1 year';
    update reports set created_at = now() - interval '9 years'; update private.privacy_requests set created_at = now() - interval '9 years'; update audit_logs set created_at = now() - interval '9 years' where entity_type <> 'reading_session'`);
  const before = [(await u.call('get_me')).progress, (await u.call('get_dashboard')).totals]; const consents = await records(u.id, base);
  const { rows: [{ r }] } = await base.query('select private.run_retention() as r');
  assert.equal(r.leituras_excluidas, 1); assert.equal(r.amizades_pendentes, 1); assert.ok(r.notificacoes > 0);
  const n = async (sql) => (await base.query(`select count(*)::int n from ${sql}`)).rows[0].n;
  assert.deepEqual([await n('reading_sessions'), await n('friendships'), await n('notifications'), await n('reports'), await n('private.privacy_requests')], [2, 1, 0, 1, 1]);
  assert.deepEqual([(await u.call('get_me')).progress, (await u.call('get_dashboard')).totals], before, 'XP e totais não mudam');
  assert.deepEqual(await records(u.id, base), consents);
  assert.deepEqual(Object.values((await base.query('select private.run_retention() as r')).rows[0].r).filter(Boolean), [], 'repetir não apaga mais nada');
  await base.query(`update private.retention_policy set days = 10 where category = 'consentimentos'`);
  await assert.rejects(base.query('select private.run_retention()'), /sem limpeza automática/); await base.close();
});
