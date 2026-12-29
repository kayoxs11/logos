import { html, mount } from '../lib/html.js';
import { date, dateShort, duration, number, plural } from '../lib/format.js';
import { api } from '../services/api.js';
import { getReference } from '../store.js';
import { meter } from '../components/ui.js';

const mark = (a) => (a.code.startsWith('horas') ? `${a.threshold / 60}h` : number(a.threshold));
const seal = (a) => { const n = mark(a); return html`<li class="seal ${a.earned_on ? 'got' : ''}"><span class="n num ${n.length > 3 ? 'long' : ''}" aria-hidden="true">${n}</span><div><h3>${a.name}</h3><p>${a.description}</p>
  ${a.earned_on ? html`<p><b>Conquistada em ${date(a.earned_on)}</b></p>` : html`${meter(a.value, a.threshold, a.name)}<p class="small num">${a.code.startsWith('horas') ? `${duration(a.value)} de ${duration(a.threshold)}` : `${number(a.value)} de ${number(a.threshold)}`}, vale ${a.xp} XP</p>`}</div></li>`; };

export default async function achievements(root, { isCurrent }) {
  const [a, d, reference] = await Promise.all([api.achievements(), api.dashboard(), getReference()]);
  if (!isCurrent()) return;
  const p = a.progress; const got = a.items.filter((i) => i.earned_on).length; const r = d.records;
  const books = reference.books.filter((b) => !b.deuterocanonical || a.books.includes(b.id));
  mount(root, html`<header class="page-head"><div><h1>Conquistas</h1><p>${got ? `Você alcançou ${got} de ${a.items.length} marcos.` : 'Os marcos celebram constância, não velocidade. O primeiro chega com sua primeira leitura.'}</p></div></header>
    <div class="stack-lg"><div class="charts"><section class="panel"><h2>Nível</h2><div class="level"><span class="level-n num" aria-hidden="true">${p.level}</span><p><b>Nível ${p.level}</b>, ${number(p.xp)} XP</p>
        <div>${meter(p.xp - p.level_start, p.level_end - p.level_start, 'Progresso do nível')}<p class="small" style="margin-top:.35rem">Faltam ${number(p.level_end - p.xp)} XP para o nível ${p.level + 1}</p></div></div></section>
      <section class="panel"><h2>Recordes pessoais</h2><dl class="facts"><div><dt>Maior sequência</dt><dd>${plural(d.streak.longest_streak, 'dia', 'dias')}</dd></div><div><dt>Sessão mais longa</dt><dd>${r.longest_session ? duration(r.longest_session) : 'Sem dados'}</dd></div>
        <div><dt>Dia com mais páginas</dt><dd>${r.best_day ? `${number(r.best_day.pages)}, em ${dateShort(r.best_day.day)}` : 'Sem dados'}</dd></div></dl></section></div>
    ${[...new Set(a.items.map((i) => i.category))].map((c) => html`<section class="stack"><h2>${c}</h2><ul class="seals">${a.items.filter((i) => i.category === c).map(seal)}</ul></section>`)}
    <section class="panel"><div class="between"><h2>Livros concluídos</h2><span class="small">${number(a.books.length)} de ${books.length}</span></div><p>Um livro é concluído quando suas leituras cobrem todos os capítulos.</p>
      <ul class="bookshelf">${books.map((b) => html`<li class="${a.books.includes(b.id) ? 'got' : ''}">${b.name}${a.books.includes(b.id) ? html`<span class="sr"> (concluído)</span>` : ''}</li>`)}</ul></section>
    <section class="panel"><h2>Extrato de XP</h2>${a.xp_history.length ? html`<table class="table"><thead><tr><th scope="col">Data</th><th scope="col">Origem</th><th scope="col" class="r">XP</th></tr></thead><tbody>${a.xp_history.map((x) => html`<tr><td>${dateShort(x.date)}</td><td>${x.reason}</td><td class="r"><b>${x.amount > 0 ? '+' : '−'}${number(Math.abs(x.amount))}</b></td></tr>`)}</tbody></table>`
      : html`<p>Cada ponto recebido aparecerá aqui, com a sua origem.</p>`}</section></div>`);
}
