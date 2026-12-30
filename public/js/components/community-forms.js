import { $, html } from '../lib/html.js';
import { addDays } from '../lib/format.js';
import { api, removeImage, uploadImage } from '../services/api.js';
import { serverOutdated, store } from '../store.js';
import { bindForm, field, intOrNull, openDialog, option } from './ui.js';

export function communityDialog(community, done) {
  const c = community ?? {};
  openDialog(community ? 'Editar comunidade' : 'Criar comunidade', html`<form class="form">
    ${field({ name: 'name', label: 'Nome', value: c.name, attrs: html`required minlength="3" maxlength="60"` })}
    ${serverOutdated() ? '' : field({ name: 'slug', label: 'Identificador único', optional: !community, value: c.slug, hint: community ? null : 'Em branco, criamos um a partir do nome. Ex.: celula-betania', attrs: html`maxlength="40" autocapitalize="none" spellcheck="false"` })}
    ${field({ name: 'description', label: 'Descrição', optional: true, type: 'textarea', value: c.description, attrs: html`maxlength="500"` })}
    ${field({ name: 'image', label: 'Imagem', optional: true, type: 'file', attrs: html`accept="image/jpeg,image/png,image/webp"` })}
    ${community ? '' : field({ name: 'visibility', label: 'Quem pode entrar', options: [option('private', 'Só com convite ou código', true), option('public', 'Qualquer leitor do LOGOS')] })}
    ${field({ name: 'weekly_goal_minutes', label: 'Meta semanal do grupo, em minutos', optional: true, type: 'number', value: c.weekly_goal_minutes, attrs: html`min="1" max="1000000" step="1" inputmode="numeric"` })}
    <div class="actions" style="margin-top:0"><button class="btn" type="button" data-close>Cancelar</button><button class="btn primary" type="submit">${community ? 'Salvar alterações' : 'Criar comunidade'}</button></div></form>`,
  (dialog) => bindForm($('form', dialog), async (d) => {
    const p = { name: d.name, slug: d.slug, description: d.description, weekly_goal_minutes: intOrNull(d.weekly_goal_minutes) };
    if (!community) p.visibility = d.visibility; // depois de criada, a mudança tem confirmação própria
    if (d.image?.size) p.image_path = await uploadImage(store.me.id, d.image);
    let id;
    try { id = community ? (await api.updateCommunity(c.id, p), c.id) : await api.createCommunity(p); } catch (e) { if (p.image_path) removeImage(p.image_path); throw e; }
    dialog.close(); done(id);
  }));
}

export function challengeDialog(community, done) {
  openDialog('Criar desafio', html`<form class="form two">
    ${field({ name: 'title', label: 'Título', className: 'full', attrs: html`required minlength="3" maxlength="80"` })}
    ${field({ name: 'kind', label: 'Tipo', className: 'full', options: [option('reading_days', 'Dias de leitura de cada pessoa'), option('group_streak', 'Sequência do grupo, em dias seguidos'), option('collective_pages', 'Páginas somadas pelo grupo'), option('collective_minutes', 'Minutos somados pelo grupo')] })}
    ${field({ name: 'target', label: 'Alvo', type: 'number', value: 7, className: 'full', hint: 'Em dias, páginas ou minutos, conforme o tipo. Na sequência do grupo, um dia conta quando ao menos metade dos participantes lê.', attrs: html`required min="1" max="10000000" step="1" inputmode="numeric"` })}
    ${field({ name: 'starts_on', label: 'Início', type: 'date', value: community.today, attrs: html`required min="${community.today}"` })}
    ${field({ name: 'ends_on', label: 'Fim', type: 'date', value: addDays(community.today, 6), attrs: html`required min="${community.today}"` })}
    ${field({ name: 'description', label: 'Descrição', optional: true, type: 'textarea', className: 'full', attrs: html`maxlength="500"` })}
    <div class="actions full" style="margin-top:0"><button class="btn" type="button" data-close>Cancelar</button><button class="btn primary" type="submit">Criar desafio</button></div></form>`,
  (dialog) => bindForm($('form', dialog), async (d) => { await api.createChallenge(community.id, { ...d, target: Number(d.target) }); dialog.close(); done(); }));
}

/** Campo único de @usuário, para amizade e para convite a comunidades. */
export const usernameForm = (label, button) => html`<form class="form"><div>${field({ name: 'username', label, attrs: html`required maxlength="25" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="@nome"` })}</div>
  <div><button class="btn sm" type="submit">${button}</button></div></form>`;
