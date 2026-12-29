import { $, html, mount } from '../lib/html.js';
import { api } from '../services/api.js';
import { attempt } from '../components/ui.js';

/** Aberta pelo link do e-mail, sem entrar na conta. O botão evita que um leitor de e-mail descadastre sozinho. */
export default async function unsubscribe(root, { param }) {
  mount(root, html`<section class="panel profile stack"><h1>Cancelar e-mails de novidades</h1><p>Você deixará de receber novidades e promoções do LOGOS. E-mails de segurança da conta, como a recuperação de senha, continuam.</p>
    <div data-area>${param ? html`<button class="btn primary">Cancelar e-mails</button>` : html`<p>Este link está incompleto. Abra-o de novo a partir do e-mail ou mude a opção em <a href="#/perfil/dados">Perfil</a>.</p>`}</div></section>`);
  $('button', root)?.addEventListener('click', (e) => { e.target.disabled = true; attempt(() => api.unsubscribe(param)).then((ok) => {
    if (ok) mount($('[data-area]', root), html`<p role="status"><b>Pronto.</b> Se este link for de uma conta ativa, ela não receberá mais novidades.</p>`); else e.target.disabled = false; }); });
}
