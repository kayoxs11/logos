import { html, mount } from '../lib/html.js';
import { api } from '../services/api.js';
import { toAppError } from '../lib/errors.js';

export default async function invite(root, { param, isCurrent }) {
  try {
    const id = await api.joinByCode(param ?? '');
    if (isCurrent()) location.replace(`#/comunidades/${id}`);
  } catch (raw) {
    const error = toAppError(raw);
    if (isCurrent()) mount(root, html`<section class="panel empty"><h1>${error.code === 'entry_restricted' ? 'Entrada não liberada' : 'Convite não encontrado'}</h1><p>${error.message}</p><a class="btn" href="#/comunidades">Ver comunidades</a></section>`);
  }
}
