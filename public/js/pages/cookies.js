import { html, mount } from '../lib/html.js';
import { optionalServices } from '../services/optional.js';
import { bindCookieForm, cookieForm } from '../components/cookies.js';
import { toast } from '../components/ui.js';

const necessary = [
  ['sb-…-auth-token', 'Manter você conectado', 'Até você sair da conta'],
  ['sb-…-code-verifier', 'Conferir o link enviado por e-mail', 'Até você abrir o link'],
  ['logos-invite', 'Lembrar o convite enquanto você cria a conta', 'Até fechar a aba'],
  ['__cf_bm', 'Cookie da Cloudflare, usado pelo Supabase para barrar robôs', 'Cerca de 30 minutos'],
];
export default async function cookies(root) {
  mount(root, html`<header class="page-head"><div><h1>Configurações de cookies</h1><p>O que o LOGOS guarda no seu navegador e por quê.</p></div></header>
    <div class="stack-lg profile"><section class="panel"><h2>Necessários</h2><div class="table-wrap" tabindex="0" role="region" aria-label="Itens necessários"><table class="table"><thead><tr><th scope="col">Nome</th><th scope="col">Para quê</th><th scope="col">Duração</th></tr></thead>
      <tbody>${necessary.map(([name, why, time]) => html`<tr><td><code>${name}</code></td><td>${why}</td><td>${time}</td></tr>`)}</tbody></table></div></section>
    <section class="panel"><h2>Opcionais</h2>${optionalServices.length ? cookieForm()
      : html`<p>O LOGOS não usa cookies de análise, marketing ou publicidade, então não há nada para aceitar ou recusar. Se isso mudar, eles virão desligados e você decidirá aqui.</p>`}</section></div>`);
  if (optionalServices.length) bindCookieForm(root, () => toast('Preferências salvas.'));
}
