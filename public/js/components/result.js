import { html } from '../lib/html.js';
import { number, plural } from '../lib/format.js';
import { store } from '../store.js';

const titles = { validated: 'Sessão validada', partial: 'Sua sessão recebeu pontuação parcial', review: 'Precisamos revisar os dados desta leitura', history: 'Leitura adicionada ao histórico' };
export function resultView(r, editing) {
  const { session: s, progress: p } = r; const text = s.explanation.replace(/^(Sessão validada\.|Sua sessão recebeu pontuação parcial\.|Precisamos revisar os dados desta leitura\.)\s*/, '');
  const earned = [r.goal_completed && 'Meta diária concluída', r.level_up && `Você chegou ao nível ${p.level}`, ...r.achievements.map((a) => a.title)].filter(Boolean);
  return html`<section class="panel result"><h1>${titles[s.status]}</h1>
    ${s.status === 'history' ? '' : html`<p class="xp-big num">${editing ? '' : '+'}${number(s.xp_awarded)} XP</p>`}<p>${text}</p>
    ${s.status === 'partial' || s.status === 'review' ? html`<p class="small" style="margin-top:.6rem">Consistência dos dados: ${s.plausibility} de 100. A avaliação compara tempo e páginas com o seu ritmo habitual.</p>` : ''}
    ${earned.length ? html`<ul class="earned" style="margin-top:1rem">${earned.map((e) => html`<li><b>${e}</b></li>`)}</ul>` : ''}
    <p style="margin-top:1rem">${plural(s.pages, 'página', 'páginas')} de ${s.book}. Seu total agora é ${number(p.xp)} XP.</p>
    ${!store.me.editions.some((e) => e.last_page) ? html`<p class="small" style="margin-top:.6rem">Informe a última página da sua edição no <a href="#/perfil">perfil</a> para ver o avanço no corte da Bíblia.</p>` : ''}
    <div class="row" style="margin-top:1.5rem"><a class="btn primary" href="#/">Ir para o início</a>
      ${s.status === 'review' || s.status === 'partial' ? html`<a class="btn" href="#/leitura/${s.id}">Conferir os dados</a>` : editing ? '' : html`<button class="btn" data-do="again">Registrar outra</button>`}</div></section>`;
}
