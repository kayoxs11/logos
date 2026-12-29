import { $, actions, html, mount } from '../lib/html.js';
import { dateLong, dateShort, duration, goalValue, monthShort, monthYear, number, oneDecimal, plural } from '../lib/format.js';
import { api } from '../services/api.js';
import { calendar } from '../components/calendar.js';
import { bindTips, columns, line, weekCells } from '../components/charts.js';
import { readingList } from '../components/readings.js';
import { attempt, pressOnly, segmented } from '../components/ui.js';

const PAGE = 10;
const daily = (s) => { const total = s.daily.reduce((n, d) => n + d.minutes, 0);
  return html`<p class="small">${total ? `${duration(total)} no período` : 'Sem leituras neste período'}</p>${columns({ title: 'Tempo de leitura por dia', head: ['Dia', 'Tempo'], format: (v) => `${number(v)} min`,
    items: s.daily.map((d) => ({ label: dateShort(d.day), full: dateLong(d.day), value: d.minutes, text: duration(d.minutes), on: d.day === s.today })) })}`; };
const week = (w, last) => ({ label: dateShort(w.start), full: `Semana de ${dateShort(w.start)} a ${dateShort(w.end)}`, on: last });

export default async function statistics(root, { isCurrent }) {
  const [d, s, history] = await Promise.all([api.dashboard(), api.statistics(30), api.readings(PAGE)]);
  if (!isCurrent()) return;
  const last = s.weekly.length - 1; const withGoal = s.weekly.filter((w) => w.goal);
  mount(root, html`<header class="page-head"><div><h1>Estatísticas</h1><p>Tudo aqui é calculado a partir das leituras que você registrou.</p></div></header>
    <div class="stack-lg"><section class="panel"><h2>Resumo</h2><dl class="facts wide"><div><dt>Tempo de leitura</dt><dd>${duration(d.totals.minutes)}</dd></div><div><dt>Páginas</dt><dd>${number(d.totals.pages)}</dd></div>
      <div><dt>Sessões</dt><dd>${number(d.totals.sessions)}</dd></div><div><dt>Dias com leitura</dt><dd>${number(d.totals.active_days)}</dd></div><div><dt>Média por sessão</dt><dd>${duration(d.totals.average_minutes)}</dd></div>
      <div><dt>Ritmo médio</dt><dd>${d.totals.minutes_per_page ? `${oneDecimal(d.totals.minutes_per_page)} min/pág.` : 'Sem dados'}</dd></div>
      <div><dt>Sequência atual</dt><dd>${plural(d.streak.current_streak, 'dia', 'dias')}</dd></div><div><dt>Maior sequência</dt><dd>${plural(d.streak.longest_streak, 'dia', 'dias')}</dd></div></dl></section>
    <div class="charts"><section class="panel full"><div class="between"><h2>Tempo de leitura por dia</h2>${segmented('days', [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias']], '30', 'Período')}</div><div data-daily>${daily(s)}</div></section>
      <section class="panel"><h2>Páginas por semana</h2>${columns({ title: 'Páginas por semana', head: ['Semana', 'Páginas'], format: number, items: s.weekly.map((w, i) => ({ ...week(w, i === last), value: w.pages, text: plural(w.pages, 'página', 'páginas') })) })}</section>
      <section class="panel"><h2>Dias de leitura por semana</h2>${weekCells({ title: 'Dias de leitura por semana', head: ['Semana', 'Dias'], items: s.weekly.map((w, i) => ({ ...week(w, i === last), value: w.active_days, text: plural(w.active_days, 'dia', 'dias') })) })}</section>
      <section class="panel"><h2>Evolução mensal</h2><p class="small">Horas de leitura por mês</p>${line({ title: 'Horas de leitura por mês', head: ['Mês', 'Tempo'], format: (v) => `${oneDecimal(v)} h`, items: s.monthly.map((m, i) => ({ label: monthShort(m.month), full: monthYear(m.month), value: m.minutes / 60, text: duration(m.minutes), on: i === s.monthly.length - 1 })) })}</section>
      <section class="panel"><h2>Meta semanal</h2>${withGoal.length ? html`<p class="small">Quanto da meta você alcançou; a linha tracejada marca 100%</p>${columns({ title: 'Meta semanal alcançada', head: ['Semana', 'Alcançado'], format: (v) => `${number(v)}%`, reference: 100,
        items: s.weekly.map((w, i) => { const p = w.goal ? Math.round((w.goal.value / w.goal.target) * 100) : 0; return { ...week(w, i === last), value: Math.min(p, 200), text: w.goal ? `${p}% (${goalValue(w.goal.metric, w.goal.value)} de ${goalValue(w.goal.metric, w.goal.target)})` : 'Sem meta definida' }; }) })}` : html`<p>Defina uma meta semanal no <a href="#/perfil">perfil</a>.</p>`}</section>
      <section class="panel" data-calendar></section>
      <section class="panel"><h2>Histórico de leituras</h2><div data-history>${history.total ? readingList(history.items, d.today) : html`<div class="empty"><p>Nenhuma leitura registrada ainda.</p><a class="btn sm" href="#/registrar">Registrar leitura</a></div>`}</div>
        ${history.total > PAGE ? html`<p style="margin-top:1rem"><button class="btn sm" data-do="more">Mostrar mais</button></p>` : ''}</section></div></div>`);
  bindTips(root);
  let shown = history.items;
  actions(root, {
    days: (el) => attempt(async () => { const next = await api.statistics(Number(el.dataset.value)); pressOnly(el); const box = $('[data-daily]', root); mount(box, daily(next)); bindTips(box); }),
    more: (el) => attempt(async () => {
      const next = await api.readings(PAGE, shown.length); shown = [...shown, ...next.items];
      mount($('[data-history]', root), readingList(shown, d.today)); if (shown.length >= next.total || !next.items.length) el.remove();
    }),
  });
  await calendar($('[data-calendar]', root), d.today);
}
