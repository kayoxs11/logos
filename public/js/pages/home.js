import { $, html, mount } from '../lib/html.js';
import { dateLong, duration, goalValue, number, oneDecimal, percent, plural, weekday, weekdays } from '../lib/format.js';
import { api } from '../services/api.js';
import { setMe, store } from '../store.js';
import { bookEdge } from '../components/edge.js';
import { calendar } from '../components/calendar.js';
import { readingList } from '../components/readings.js';
import { meter } from '../components/ui.js';

function bible(c, name) {
  const mark = c?.bookmark;
  const head = (text) => html`<div class="bible-head"><div><h1>${name}</h1><p>${text}</p></div><a class="btn primary" href="#/registrar">Registrar leitura</a></div>`;
  if (!c?.last_page) {
    return html`<section class="bible">${head(mark ? `Você parou em ${mark.book}, página ${number(mark.page)}.` : 'Abra sua Bíblia, leia e registre aqui a primeira sessão.')}
      <div class="panel"><h2>Quantas páginas tem a sua Bíblia?</h2><p>Com a última página da sua edição, mostramos aqui o quanto dela você já percorreu.</p>
      <p style="margin-top:1rem"><a class="btn sm" href="#/perfil">Completar edição</a></p></div></section>`;
  }
  const read = c.ranges.reduce((n, [a, b]) => n + b - a + 1, 0); const total = c.last_page - c.first_page + 1;
  const label = `${c.edition}: ${number(read)} de ${number(total)} páginas lidas${mark ? `, marcador na página ${number(mark.page)}` : ''}.`;
  return html`<section class="bible">${head(mark ? `A fita está em ${mark.book}, página ${number(mark.page)}. Você já leu ${number(read)} das ${number(total)} páginas da ${c.edition}.`
    : `A ${c.edition} tem ${number(total)} páginas à sua espera.`)}
    ${bookEdge({ first: c.first_page, last: c.last_page, ranges: c.ranges, bookmark: mark?.page, label })}</section>`;
}

function today(d, me) {
  const g = d.daily; const planned = me.reading_days.includes(weekday(d.today)); const left = g ? g.target - g.value : 0;
  const top = Math.max(...d.week_days.map((x) => x.minutes), 1);
  return html`<section class="panel"><div class="between"><h2>Hoje</h2><span class="small">${dateLong(d.today)}</span></div>
    ${g ? html`<div><p class="today-value num">${number(g.value)} <small>de ${goalValue(g.metric, g.target)}</small></p>
      <div style="margin:1rem 0 .6rem">${meter(g.value, g.target, 'Meta diária')}</div>
      <p>${left <= 0 ? 'Meta de hoje concluída.' : g.value > 0 ? `Faltam ${goalValue(g.metric, left)} para a meta de hoje.` : planned ? 'Hoje é um dos seus dias de leitura.' : 'Hoje não está entre os seus dias de leitura. Ler mesmo assim conta.'}</p></div>`
      : html`<p>Defina uma meta diária no <a href="#/perfil">perfil</a>.</p>`}
    <ol class="week" aria-label="Minutos lidos nesta semana">${d.week_days.map((x) => html`<li class="${x.goal ? 'goal' : ''} ${x.day === d.today ? 'is-today' : ''} ${!me.reading_days.includes(weekday(x.day)) && !x.minutes ? 'off' : ''}">
      <div class="col" aria-hidden="true"><i style="height:${(x.minutes / top) * 100}%"></i></div><span aria-hidden="true">${weekdays[weekday(x.day)]}</span>
      <span class="sr">${dateLong(x.day)}: ${x.minutes ? duration(x.minutes) : 'sem leitura'}${x.goal ? ', meta concluída' : ''}</span></li>`)}</ol></section>`;
}

const goalRow = (title, g) => g && html`<div><div class="between"><b>${title}</b><span class="small num">${goalValue(g.metric, g.value)} de ${goalValue(g.metric, g.target)} (${percent(g.value, g.target)}%)</span></div>${meter(g.value, g.target, title)}</div>`;

export default async function home(root, { isCurrent }) {
  const d = await api.dashboard();
  if (!isCurrent()) return;
  const me = setMe({ ...store.me, progress: d.progress, today: d.today }); const p = d.progress;
  mount(root, html`${bible(d.coverage, `Olá, ${me.full_name.split(' ')[0]}`)}
    <div class="home"><div>${today(d, me)}
      <section class="panel"><div class="between"><h2>Metas</h2><a class="small" href="#/perfil">Ajustar</a></div><div class="goals">${goalRow('Esta semana', d.weekly)}${goalRow('Este mês', d.monthly)}
        ${me.personal_target ? html`<p><b>Alvo pessoal:</b> ${me.personal_target}</p>` : ''}</div></section>
      <section class="panel"><div class="between"><h2>Leituras recentes</h2>${d.recent.length ? html`<a class="small" href="#/estatisticas">Ver histórico</a>` : ''}</div>
        ${d.recent.length ? readingList(d.recent, d.today) : html`<div class="empty"><p>Suas leituras aparecerão aqui, com páginas, tempo e XP.</p><a class="btn sm" href="#/registrar">Registrar a primeira</a></div>`}</section></div>
    <div><section class="panel"><h2 class="sr">Nível e sequência</h2><div class="level" style="margin-top:0"><span class="level-n num" aria-label="Nível ${p.level}">${p.level}</span>
          <p><b>Nível ${p.level}</b>, ${number(p.xp)} XP</p><div>${meter(p.xp - p.level_start, p.level_end - p.level_start, 'Progresso do nível')}<p class="small" style="margin-top:.35rem">Faltam ${number(p.level_end - p.xp)} XP para o nível ${p.level + 1}</p></div></div>
        <dl class="facts" style="margin-top:1.5rem"><div><dt>Sequência atual</dt><dd>${plural(d.streak.current_streak, 'dia', 'dias')}</dd></div><div><dt>Maior sequência</dt><dd>${plural(d.streak.longest_streak, 'dia', 'dias')}</dd></div></dl></section>
      <section class="panel" data-calendar></section>
      <section class="panel"><h2>Toda a caminhada</h2><dl class="facts"><div><dt>Tempo de leitura</dt><dd>${duration(d.totals.minutes)}</dd></div><div><dt>Páginas</dt><dd>${number(d.totals.pages)}</dd></div>
        <div><dt>Sessões</dt><dd>${number(d.totals.sessions)}</dd></div><div><dt>Dias com leitura</dt><dd>${number(d.totals.active_days)}</dd></div>
        <div><dt>Média por sessão</dt><dd>${duration(d.totals.average_minutes)}</dd></div><div><dt>Ritmo médio</dt><dd>${d.totals.minutes_per_page ? `${oneDecimal(d.totals.minutes_per_page)} min/pág.` : 'Sem dados'}</dd></div></dl></section></div></div>`);
  await calendar($('[data-calendar]', root), d.today);
}
