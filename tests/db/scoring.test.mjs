import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../support/db.mjs';

let db; let cfg;
before(async () => {
  db = await createDatabase();
  cfg = (await db.query('select private.cfg() as c')).rows[0].c;
});
after(() => db.close());
const evaluate = async (over = {}, config = cfg, factor = 1) => {
  const input = { pages: 20, minutes: 40, timely: true, first_of_day: true, day_xp_before: 0,
    history_count: 0, history_mean: null, history_ss: 0, recent_reviews: 0, xp_ceiling: null, ...over };
  input.effective_pages ??= input.pages;
  return (await db.query('select private.evaluate_session($1, $2, $3) as r',
    [JSON.stringify(input), JSON.stringify(config), factor])).rows[0].r;
};
const history = (pace, n) => ({ history_count: n, history_mean: Math.log(pace), history_ss: 0.01 * n });

test('20 páginas em 40 minutos: XP integral', async () => {
  const r = await evaluate();
  assert.equal(r.status, 'validated');
  assert.equal(r.multiplier, 1);
  assert.equal(r.xp_awarded, cfg.xp_base + 20 * cfg.xp_per_page);
});

test('quanto mais implausível o ritmo, menor a recompensa', async () => {
  const results = [];
  for (const minutes of [40, 10, 8, 5, 2]) results.push(await evaluate({ minutes }));
  for (let i = 1; i < results.length; i++) assert.ok(results[i].plausibility < results[i - 1].plausibility || results[i].plausibility === 0);
  assert.equal(results[1].status, 'partial');
  assert.ok(results[1].multiplier > 0.4 && results[1].multiplier < 1);
  assert.equal(results.at(-1).status, 'review');
  assert.equal(results.at(-1).xp_awarded, 0);
  assert.equal(results.at(-1).counted, false);
});

test('leitura lenta não é tratada como leitura rápida demais', async () => {
  const slow = await evaluate({ pages: 2, minutes: 24 });
  const fast = await evaluate({ pages: 24, minutes: 5 });
  assert.equal(slow.status, 'validated');
  assert.notEqual(fast.status, 'validated');
});

test('o modelo se adapta aos poucos ao ritmo do leitor', async () => {
  const novice = await evaluate({ pages: 20, minutes: 13 });
  const some = await evaluate({ pages: 20, minutes: 13, ...history(0.9, 3) });
  const usual = await evaluate({ pages: 20, minutes: 13, ...history(0.9, 60) });
  assert.ok(novice.plausibility < some.plausibility);
  assert.ok(some.plausibility < usual.plausibility);
  assert.equal(usual.status, 'validated');
});

test('histórico rápido não abre caminho para ritmos impossíveis', async () => {
  const r = await evaluate({ pages: 100, minutes: 10, ...history(0.1, 60) });
  assert.equal(r.analysis.expected_minutes_per_page, cfg.baseline_min_pace);
  assert.equal(r.status, 'review');
});

test('reincidência só pesa em sessões já fora do padrão', async () => {
  const normal = await evaluate({ recent_reviews: 9 });
  assert.equal(normal.plausibility, 100);
  const once = await evaluate({ minutes: 10 });
  const often = await evaluate({ minutes: 10, recent_reviews: 5 });
  assert.ok(often.plausibility < once.plausibility);
});

test('teto diário, teto de correção, releitura e registro antigo', async () => {
  assert.equal((await evaluate({ day_xp_before: cfg.xp_daily_cap - 12 })).xp_awarded, 12);
  assert.equal((await evaluate({ day_xp_before: cfg.xp_daily_cap + 5 })).xp_awarded, 0);
  assert.equal((await evaluate({ xp_ceiling: 7 })).xp_awarded, 7);
  assert.equal((await evaluate({ effective_pages: 5, first_of_day: false })).xp_awarded, 5 * cfg.xp_per_page);
  const old = await evaluate({ timely: false });
  assert.deepEqual([old.status, old.xp_awarded, old.counted], ['history', 0, false]);
});

test('sessões muito curtas não recebem a base', async () => {
  assert.equal((await evaluate({ pages: 1, minutes: 3 })).xp_awarded, cfg.xp_per_page);
});

test('é determinístico e respeita a configuração e o fator externo', async () => {
  assert.deepEqual(await evaluate({ minutes: 11 }), await evaluate({ minutes: 11 }));
  assert.equal((await evaluate({}, { ...cfg, xp_per_page: 1 })).xp_awarded, cfg.xp_base + 20);
  assert.equal((await evaluate({}, cfg, 0.5)).plausibility, 50);
});

test('mensagens nunca acusam o leitor', async () => {
  for (const minutes of [40, 10, 5, 1]) {
    assert.doesNotMatch((await evaluate({ minutes })).explanation, /fraud|trapa|mentir|falso|suspeit/i);
  }
});

test('níveis: limites exatos', async () => {
  const level = async (xp) => (await db.query('select private.level_for($1, 100) as l', [xp])).rows[0].l;
  assert.deepEqual(await Promise.all([-5, 0, 99, 100, 299, 300, 600].map(level)), [1, 1, 1, 2, 2, 3, 4]);
});
