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
  const slow = await evaluate({ pages: 20, minutes: 11, ...history(2.5, 10) });
  const mixed = await evaluate({ pages: 20, minutes: 11, ...history(1.3, 10) });
  const usual = await evaluate({ pages: 20, minutes: 11, ...history(0.9, 60) });
  assert.ok(slow.plausibility < mixed.plausibility);
  assert.ok(mixed.plausibility < usual.plausibility);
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

test('leitor novo tem tolerância maior, que diminui aos poucos', async () => {
  const at = (n) => evaluate({ pages: 20, minutes: 9, history_count: n, history_mean: Math.log(2.5), history_ss: 0.36 * n });
  const scores = [];
  for (const n of [0, 2, 4, 5]) scores.push((await at(n)).plausibility);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
  assert.ok(scores[0] > scores.at(-1));
  assert.ok((await at(0)).reason_codes.includes('BASELINE_BUILDING'));
  assert.ok(!(await at(5)).reason_codes.includes('BASELINE_BUILDING'));
});

test('duração e frequência fora do hábito, sozinhas, não tiram XP', async () => {
  const habit = { ...history(2.5, 20), habit_count: 20, habit_mean: Math.log(15), habit_ss: 0.5 };
  const long = await evaluate({ pages: 60, minutes: 150, same_day_sessions: 9, ...habit });
  assert.ok(long.reason_codes.includes('DURATION_UNUSUAL') && long.reason_codes.includes('SESSIONS_FREQUENT'));
  assert.deepEqual([long.status, long.multiplier], ['validated', 1]);
  const both = await evaluate({ pages: 100, minutes: 100, ...habit });
  const onlyPace = await evaluate({ pages: 100, minutes: 100, ...history(2.5, 20) });
  assert.ok(both.plausibility < onlyPace.plausibility);
});

test('códigos de motivo descrevem a decisão', async () => {
  const codes = async (over) => (await evaluate(over)).reason_codes;
  assert.ok((await codes({})).includes('CONSISTENT'));
  assert.ok((await codes({ minutes: 3 })).includes('PACE_EXTREME'));
  assert.ok((await codes({ timely: false })).includes('LATE_RECORD'));
  assert.ok((await codes({ day_xp_before: 9999 })).includes('DAILY_CAP'));
  assert.ok((await codes({ xp_ceiling: 1 })).includes('EDIT_CEILING'));
  assert.ok((await codes({ effective_pages: 3 })).includes('PAGES_ALREADY_COUNTED'));
  assert.doesNotMatch((await evaluate({ day_xp_before: 9999 })).explanation, /pontos foram adicionados/);
});
