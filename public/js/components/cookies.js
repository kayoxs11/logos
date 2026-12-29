import { $, actions, html, mount } from '../lib/html.js';
import { acceptAll, categories, preferences, rejectAll, savePreferences, startConsent } from '../lib/consent.js';
import { optionalServices } from '../services/optional.js';
import { check, openDialog } from './ui.js';

export const cookieForm = () => html`<form class="form" data-cookies><p><b>Necessários.</b> Sempre ligados: sem eles não dá para entrar na conta.</p>
  <div>${categories.map(([id, name]) => check(id, name, optionalServices.filter((s) => s.category === id).map((s) => `${s.name}, de ${s.provider}: ${s.purpose}`).join(' '), preferences()?.[id]))}</div>
  <div class="actions" style="margin-top:0"><button class="btn" type="button" data-reject>Recusar opcionais</button><button class="btn" type="submit">Salvar preferências</button></div></form>`;
export function bindCookieForm(root, done) {
  const form = $('[data-cookies]', root);
  form.addEventListener('submit', (e) => { e.preventDefault(); savePreferences(Object.fromEntries(categories.map(([id]) => [id, form.elements[id].checked]))); done(); });
  $('[data-reject]', form).addEventListener('click', () => { rejectAll(); done(); });
}

/** Aviso da primeira visita. Três botões iguais; navegar sem responder não é aceitar. */
export function cookieBanner() {
  if (!startConsent()) return;
  const box = Object.assign(document.createElement('section'), { className: 'cookie-banner' });
  box.setAttribute('aria-label', 'Cookies');
  mount(box, html`<p>Além dos cookies necessários, o LOGOS pode usar opcionais. Você escolhe. <a href="#/cookies">Saiba mais</a></p>
    <div class="row"><button class="btn" data-do="accept">Aceitar todos</button><button class="btn" data-do="reject">Recusar opcionais</button><button class="btn" data-do="custom">Personalizar</button></div>`);
  const close = () => box.remove();
  actions(box, { accept: () => { acceptAll(); close(); }, reject: () => { rejectAll(); close(); },
    custom: () => { const dialog = openDialog('Escolher cookies', cookieForm()); bindCookieForm(dialog, () => { dialog.close(); close(); }); } });
  document.body.prepend(box);
}
