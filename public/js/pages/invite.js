import { html, mount } from '../lib/html.js';
import { api } from '../services/api.js';
import { toAppError } from '../lib/errors.js';

export default async function invite(root, { param, isCurrent }) {
  try {
    const id = await api.joinByCode(param ?? '');
    if (isCurrent()) location.replace(`#/comunidades/${id}`);
  } catch (error) {
    if (isCurrent()) mount(root, html`<section class="panel empty"><h1>Convite não encontrado</h1><p>${toAppError(error).message}</p><a class="btn" href="#/comunidades">Ver comunidades</a></section>`);
  }
}
