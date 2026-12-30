import { $, html, mount } from '../lib/html.js';
import { dateLong, dateShort, duration, goalCurrent, goalMissing, goalPercent, goalTarget, number, oneDecimal, plural, weekday, weekdays } from '../lib/format.js';
import { api } from '../services/api.js';
import { setMe, store } from '../store.js';
import { bookEdge } from '../components/edge.js';
import { calendar } from '../components/calendar.js';
import { readingList } from '../components/readings.js';
import { avatar, meter, part } from '../components/ui.js';

const pagesOf = (n) => plural(n, 'página', 'páginas');
const fact = (label, value) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`;
const head = (title, href, link) => html`<div class="between"><h2>${title}</h2>${href ? html`<a class="small" href="${href}">${link}</a>` : ''}</div>`;
const loading = html`<p role="status">Carregando…</p>`;

function welcome(d, me, day) {
  const text = !d.totals.sessions ? 'Abra sua Bíblia, leia e registre aqui a primeira sessão.'
    : day.minutes ? 'Sua leitura de hoje já está registrada.'
      : me.reading_days.includes(weekday(d.today)) ? 'Hoje é um dos seus dias de leitura.' : 'Hoje não está entre os seus dias de leitura. Ler mesmo assim conta.';
  return html`<header class="welcome"><div><h1>Olá, ${me.full_name.split(' ')[0]}</h1><p>${text}</p></div><a class="btn primary" href="#/registrar">Registrar leitura</a></header>`;
}

const pagesRead = (c) => (c?.ranges ?? []).reduce((n, [a, b]) => n + b - a + 1, 0);
function bible(c) {
  const mark = c?.bookmark; const place = mark && `${mark.book}, página ${number(mark.page)}`;
  if (!c?.last_page) {
    return html`<section class="panel bible-setup"><div><h2>${place ?? 'Quantas páginas tem a sua Bíblia?'}</h2>
      <p>${place ? 'Você parou aqui. ' : ''}Com a última página da sua edição, mostramos o quanto dela você já percorreu.</p></div><a class="btn sm" href="#/perfil">Completar edição</a></section>`;
  }
  const read = pagesRead(c); const total = c.last_page - c.first_page + 1;
  const share = `${oneDecimal(Math.floor((read / total) * 1000) / 10)}%`; // para baixo: 100% só com a última página
  const label = `${c.edition}: ${number(read)} de ${number(total)} páginas lidas, ${share}${mark ? `, marcador na página ${number(mark.page)}` : ''}.`;
  return html`<section class="bible"><div class="bible-head"><div><h2>${place ?? c.edition}</h2><p>${place ? `Onde você parou na ${c.edition}` : 'A primeira página está à sua espera.'}</p></div>
      <p class="bible-share"><b class="num">${share}</b> <span>${number(read)} de ${number(total)} páginas lidas</span></p></div>
    ${bookEdge({ first: c.first_page, last: c.last_page, ranges: c.ranges, bookmark: mark?.page, label })}</section>`;
}

function today(d, day) {
  const g = d.daily; const left = g ? goalMissing(g) : '';
  const shown = g?.metric === 'both' && g.value === day.minutes && g.value_pages === day.pages; // o número grande já diz tempo e páginas
  const done = !day.minutes ? 'Nenhuma leitura registrada hoje.' : shown ? '' : `${pagesOf(day.pages)} em ${duration(day.minutes)}.`;
  return html`<section><div class="between"><h2>Hoje</h2><span class="small day-date">${dateLong(d.today)}</span></div>
    ${g ? html`<p class="today-value num">${number(g.value)} <small>${g.metric === 'both' ? `min e ${pagesOf(g.value_pages)}` : `de ${goalTarget(g)}`}</small></p>
      ${meter(goalPercent(g), 100, 'Meta diária')}
      <p>${done} ${!left ? `Meta de hoje concluída${g.metric === 'both' ? `: ${goalTarget(g)}` : ''}.` : g.value > 0 || g.metric === 'both' ? `Para a meta de hoje: mais ${left}.` : ''}</p>`
      : html`<p class="today-value num">${number(day.minutes)} <small>min e ${pagesOf(day.pages)}</small></p><p>Defina uma meta diária no <a href="#/perfil">perfil</a>.</p>`}</section>`;
}

const level = (p) => html`<section><div class="between"><h2>Nível ${p.level}</h2></div>
  <div class="level"><span class="level-n num" aria-hidden="true">${p.level}</span><p class="today-value num">${number(p.xp)} <small>XP acumulados</small></p></div>
  ${meter(p.xp - p.level_start, p.level_end - p.level_start, 'Progresso do nível')}<p>Faltam ${number(p.level_end - p.xp)} XP para o nível ${p.level + 1}.</p></section>`;

function time(d, me) {
  const top = Math.max(...d.week_days.map((x) => x.minutes), 1); const t = d.periods;
  return html`<section class="time"><div class="between"><h2>Tempo de leitura</h2></div>
    <ol class="week" aria-label="Minutos lidos nesta semana">${d.week_days.map((x) => html`<li class="${x.goal ? 'goal' : ''} ${x.day === d.today ? 'is-today' : ''} ${!me.reading_days.includes(weekday(x.day)) && !x.minutes ? 'off' : ''}">
      <div class="col" aria-hidden="true"><i style="height:${(x.minutes / top) * 100}%"></i></div><span aria-hidden="true">${weekdays[weekday(x.day)]}</span>
      <span class="sr">${dateLong(x.day)}: ${x.minutes ? duration(x.minutes) : 'sem leitura'}${x.goal ? ', meta concluída' : ''}</span></li>`)}</ol>
    ${t ? html`<dl class="periods"><div><dt>Nesta semana</dt><dd><b>${duration(t.week_minutes)}</b>, ${pagesOf(t.week_pages)}</dd></div><div><dt>Neste mês</dt><dd><b>${duration(t.month_minutes)}</b>, ${pagesOf(t.month_pages)}</dd></div></dl>` : ''}</section>`;
}

const bar = (title, text, value, target) => html`<div><div class="between"><b>${title}</b><span class="small num">${text}</span></div>${meter(value, target, title)}</div>`;
const goalRow = (title, g) => g && bar(title, `${goalCurrent(g)} de ${goalTarget(g)} (${goalPercent(g)}%)`, goalPercent(g), 100);
/** Metas somam só as leituras em dia e avaliadas; quando isso muda o número, a tela explica. */
const differs = (g, minutes, pages) => g && ((g.metric !== 'pages' && g.value !== minutes) || (g.metric !== 'minutes' && (g.metric === 'both' ? g.value_pages : g.value) !== pages));

function goals(d, me) {
  const t = d.periods; const note = t && (differs(d.weekly, t.week_minutes, t.week_pages) || differs(d.monthly, t.month_minutes, t.month_pages));
  return html`<section class="panel">${head('Metas', '#/perfil', 'Ajustar')}<div class="goals">${goalRow('Esta semana', d.weekly)}${goalRow('Este mês', d.monthly)}
    ${!d.weekly && !d.monthly ? html`<p>Você ainda não definiu metas para a semana e o mês.</p>` : ''}
    ${me.personal_target ? html`<p><b>Alvo pessoal:</b> ${me.personal_target}</p>` : ''}
    ${note ? html`<p class="small">Leituras lançadas com atraso ou à espera de conferência entram no tempo de leitura, mas não nas metas.</p>` : ''}</div></section>`;
}

const recent = (d) => html`<section class="panel recent">${head('Leituras recentes', d.recent.length && '#/leituras', 'Ver histórico')}
  ${d.recent.length ? readingList(d.recent, d.today) : html`<div class="empty"><p>Suas leituras aparecerão aqui, com páginas, tempo e XP.</p><a class="btn sm" href="#/registrar">Registrar a primeira</a></div>`}</section>`;

const constancy = (d) => html`<section class="panel"><h2>Constância</h2>
  <dl class="facts">${fact('Sequência atual', plural(d.streak.current_streak, 'dia', 'dias'))}${fact('Maior sequência', plural(d.streak.longest_streak, 'dia', 'dias'))}</dl>
  ${d.consistency ? html`<div class="goals">${bar('Constância na semana', `${plural(d.consistency.days, 'dia', 'dias')} de ${d.consistency.target}`, d.consistency.days, d.consistency.target)}</div>` : ''}
  <div class="home-cal" data-calendar>${loading}</div></section>`;

const achievements = (list) => html`<section class="panel">${head('Conquistas recentes', '#/conquistas', 'Ver todas')}${list.length
  ? html`<ul class="earned">${list.map((a) => html`<li><span><b>${a.name}</b>, em ${dateShort(a.earned_on)}</span></li>`)}</ul>` : html`<p>A primeira chega com sua primeira leitura validada.</p>`}</section>`;

const highlights = (mine) => (mine.length ? html`<ul class="list">${mine.slice(0, 3).map((c) => html`<li><div class="person">${avatar(c, 'square')}<div><a href="#/comunidades/${c.id}"><b>${c.name}</b></a><small>${plural(c.members, 'pessoa', 'pessoas')}</small></div></div></li>`)}</ul>`
  : html`<p>Você ainda não participa de nenhuma.</p>`);

const journey = (t, read) => html`<section class="panel"><h2>Toda a caminhada</h2><dl class="facts wide">${fact('Tempo de leitura', duration(t.minutes))}${fact('Páginas acumuladas', number(t.pages))}
  ${fact('Sessões', number(t.sessions))}${fact('Dias com leitura', number(t.active_days))}${fact('Média por sessão', duration(t.average_minutes))}
  ${fact('Ritmo médio', t.minutes_per_page ? `${oneDecimal(t.minutes_per_page)} min/pág.` : 'Sem dados')}</dl>
  ${t.pages !== read ? html`<p class="small">As páginas acumuladas somam todas as sessões, com releituras e outras edições. O avanço na Bíblia conta cada página uma vez.</p>` : ''}</section>`;

export default async function home(root, { isCurrent }) {
  const d = await api.dashboard();
  if (!isCurrent()) return;
  const me = setMe({ ...store.me, progress: d.progress, today: d.today });
  const day = d.week_days.find((x) => x.day === d.today) ?? { minutes: 0, pages: 0 };
  const extra = html`${goals(d, me)}${d.achievements ? achievements(d.achievements) : ''}`;
  const few = d.recent.length < 3; // com poucas leituras, metas e conquistas sobem para não deixar um vazio ao lado do calendário
  mount(root, html`<div class="home">${welcome(d, me, day)}${bible(d.coverage)}
    <div class="panel summary">${today(d, day)}${level(d.progress)}${time(d, me)}</div>
    <div class="home-main"><div class="home-first">${recent(d)}${few ? extra : ''}</div>${constancy(d)}</div>
    <div class="home-more">${few ? '' : extra}
      <section class="panel">${head('Suas comunidades', '#/comunidades', 'Ver todas')}<div data-communities>${loading}</div></section></div>
    ${journey(d.totals, pagesRead(d.coverage))}</div>`);
  await Promise.all([
    calendar($('[data-calendar]', root), d.today),
    part($('[data-communities]', root), async (box) => mount(box, highlights((await api.communities()).mine))),
  ]);
}
