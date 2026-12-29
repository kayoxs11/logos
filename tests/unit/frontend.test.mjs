import { test } from 'node:test';
import assert from 'node:assert/strict';
import { html } from '../../public/js/lib/html.js';
import * as f from '../../public/js/lib/format.js';
import { AppError, toAppError } from '../../public/js/lib/errors.js';
import { assertPublicKey } from '../../scripts/server.mjs';

test('html escapa valores e preserva fragmentos', () => {
  const evil = '<img src=x onerror="a">\'&';
  assert.equal(String(html`<p title="${evil}">${[html`<b>${1}</b>`, null, false, 0]}</p>`),
    '<p title="&lt;img src=x onerror=&quot;a&quot;&gt;&#39;&amp;"><b>1</b>0</p>');
});
test('datas em formato brasileiro, sem mudar de dia pelo fuso', () => {
  assert.equal(f.date('2026-01-01'), '01/01/2026');
  assert.equal(f.addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(f.addMonths('2026-01-31', 1), '2026-02-01');
  assert.equal(f.weekday('2026-12-27'), 0);
  assert.equal(f.relativeDay('2026-12-31', '2027-01-01'), 'Ontem');
});
test('números, durações e plurais', () => {
  assert.equal(f.duration(59), '59 min'); assert.equal(f.duration(60), '1 h'); assert.equal(f.duration(95), '1 h 35 min');
  assert.equal(f.plural(1, 'dia', 'dias'), '1 dia'); assert.equal(f.plural(1200, 'página', 'páginas'), '1.200 páginas');
  assert.equal(f.percent(5, 0), 0); assert.equal(f.percent(99.9, 100), 99); assert.equal(f.percent(30, 10), 100);
});
test('erros do servidor viram texto e campo', () => {
  const e = toAppError({ code: 'P0001', message: 'pages_outside_edition', details: '1–1200' });
  assert.ok(e instanceof AppError); assert.equal(e.field, 'page_end'); assert.match(e.message, /1–1200/);
  assert.match(toAppError(new TypeError('Failed to fetch')).message, /Sem conexão/);
});
test('falhas técnicas: mensagem específica, sem mostrar nem registrar a estrutura do banco', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const cases = [
    [{ code: 'PGRST202', message: 'Could not find the function public.get_blocked_users' }, 404, 'outdated'],
    [{ code: '42501', message: 'permission denied for table segredo' }, 403, 'forbidden'],
    [{ code: '57014', message: 'canceling statement' }, 500, 'timeout'],
    [{ code: 'XX000', message: 'tabela segredo', details: 'linha 1' }, 500, 'unavailable'],
    [new TypeError("Cannot read properties of undefined (reading 'days')"), undefined, 'render'],
  ];
  for (const [raw, status, kind] of cases) {
    const e = toAppError(raw, { operation: 'op_x', status });
    assert.equal(e.code, kind); assert.equal(e.operation, 'op_x'); assert.ok(e.known);
    assert.doesNotMatch(e.message, /segredo|public\.|undefined/);
  }
  assert.equal(log.mock.callCount(), cases.length, 'nenhuma falha é engolida');
  for (const { arguments: args } of log.mock.calls) { assert.equal(args.length, 1); assert.match(args[0], /op_x/); assert.doesNotMatch(args[0], /segredo|linha 1/); }
});
test('todo código de erro do banco tem mensagem em português', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const sql = (await Promise.all((await readdir(dir)).map((n) => readFile(new URL(n, dir), 'utf8')))).join('\n');
  const codes = new Set([...sql.matchAll(/private\.fail\('([a-z_]+)'/g)].map((m) => m[1]));
  const internal = ['missing_request_id', 'invalid_visibility', 'invalid_role', 'use_leave', 'invalid_challenge'];
  assert.deepEqual([...codes].filter((c) => !new AppError(c).known && !internal.includes(c)), []);
});
test('chaves secretas são recusadas na configuração pública', () => {
  const jwt = (role) => `x.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.y`;
  assert.throws(() => assertPublicKey('sb_secret_abc')); assert.throws(() => assertPublicKey(jwt('service_role')));
  assert.doesNotThrow(() => assertPublicKey('sb_publishable_abc')); assert.doesNotThrow(() => assertPublicKey(jwt('anon')));
});
