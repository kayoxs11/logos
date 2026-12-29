import { html, mount } from '../lib/html.js';
import { date } from '../lib/format.js';
import { documents, history } from '../lib/legal.js';
import { AppError } from '../lib/errors.js';

/** Termos e política: arquivos do próprio site, com versão. `param` abre uma versão anterior. */
const legal = (kind) => async (root, { param, isCurrent }) => {
  const doc = documents[kind]; const version = history[kind].includes(param) ? param : doc.version;
  const response = await fetch(`legal/${kind}-${version}.html`);
  if (!response.ok) throw new AppError('unavailable');
  const text = await response.text();
  if (!isCurrent()) return;
  const old = history[kind].filter((v) => v !== version);
  mount(root, html`<header class="page-head"><div><h1>${doc.title}</h1><p>Versão ${version}${version === doc.version ? `, de ${date(doc.date)}` : ', anterior à atual'}</p></div></header>
    <article class="panel prose" data-text></article>${old.length ? html`<p class="small" style="margin-top:1rem">Outras versões: ${old.map((v) => html`<a href="#/${kind}/${v}">${v}</a> `)}</p>` : ''}`);
  root.querySelector('[data-text]').innerHTML = text; // conteúdo nosso, da mesma origem
};
export const termos = legal('termos');
export const privacidade = legal('privacidade');
