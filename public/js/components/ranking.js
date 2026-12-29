import { html, mount } from '../lib/html.js';
import { dateShort, number, plural } from '../lib/format.js';
import { api } from '../services/api.js';
import { toAppError } from '../lib/errors.js';
import { avatar, openDialog } from './ui.js';
import { blockPerson, reportDialog } from './safety.js';
import { store } from '../store.js';

export const periods = [['week', 'Semana'], ['month', 'Mês'], ['all', 'Geral']];

export const rankingTable = ({ items, hidden, total = items.length }) => html`${items.length ? html`<table class="table"><thead><tr><th scope="col"><span class="sr">Posição</span></th>
    <th scope="col">Leitor</th><th scope="col" class="r hide-sm">Nível</th><th scope="col" class="r hide-sm">Sequência</th><th scope="col" class="r">XP</th></tr></thead>
  <tbody>${items.map((r) => html`<tr class="${r.is_me ? 'me' : ''}"><td class="pos">${r.position}</td>
    <td><span class="person">${avatar(r)}<span style="min-width:0"><button class="link-btn" data-do="person" data-id="${r.user_id}">${r.full_name}</button>${r.is_me ? ' (você)' : ''}<br><small>@${r.username}</small></span></span></td>
    <td class="r hide-sm">${r.level}</td><td class="r hide-sm">${plural(r.streak, 'dia', 'dias')}</td><td class="r"><b>${number(r.xp)}</b></td></tr>`)}</tbody></table>` : html`<p>Ninguém está compartilhando o progresso por aqui.</p>`}
  ${hidden ? html`<p class="small" style="margin-top:.75rem">${hidden === 1 ? '1 pessoa não aparece' : `${number(hidden)} pessoas não aparecem`} neste ranking.</p>` : ''}${total > items.length ? html`<p class="small" style="margin-top:.75rem">Mostrando as 100 primeiras de ${number(total)} pessoas.</p>` : ''}`;

export async function showPerson(id, onBlocked) {
  let card;
  const dialog = openDialog('Leitor', html`<div data-card><p role="status">Carregando…</p></div><div class="actions"><button class="btn" data-close>Fechar</button></div>`);
  const box = dialog.querySelector('[data-card]');
  try { card = await api.memberCard(id); } catch (e) { mount(box, html`<p>${toAppError(e).message}</p>`); return; }
  dialog.querySelector('h2').textContent = card.full_name;
  if (id !== store.me.id) {
    dialog.querySelector('.actions').insertAdjacentHTML('afterbegin', '<button class="btn quiet" data-report>Denunciar</button><button class="btn quiet" data-block>Bloquear</button>');
    dialog.querySelector('[data-report]').addEventListener('click', () => reportDialog('user', id, card.full_name));
    dialog.querySelector('[data-block]').addEventListener('click', async () => { if (await blockPerson(id, card.full_name)) { dialog.close(); onBlocked?.(); } });
  }
  mount(box, html`<div class="stack"><div class="person">${avatar(card, 'lg')}<p>@${card.username}</p></div>
    ${card.shared ? html`<dl class="facts"><div><dt>Nível</dt><dd>${card.progress.level}</dd></div><div><dt>XP</dt><dd>${number(card.progress.xp)}</dd></div>
      <div><dt>Sequência atual</dt><dd>${plural(card.streak.current_streak, 'dia', 'dias')}</dd></div><div><dt>Dias de leitura</dt><dd>${number(card.active_days)}</dd></div></dl>`
      : html`<p>Esta pessoa prefere não compartilhar o progresso de leitura.</p>`}
    ${card.achievements ? html`<h3>Conquistas</h3>${card.achievements.length ? html`<ul class="earned">${card.achievements.map((a) => html`<li>${a.name}, em ${dateShort(a.earned_on)}</li>`)}</ul>` : html`<p>Nenhuma conquista ainda.</p>`}` : ''}</div>`);
}
