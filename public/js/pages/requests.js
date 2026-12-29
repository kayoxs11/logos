import { $, html, mount } from '../lib/html.js';
import { instant } from '../lib/format.js';
import { api } from '../services/api.js';
import { privacyContact } from '../services/client.js';
import { store } from '../store.js';
import { bindForm, field, option, part, toast } from '../components/ui.js';

const kinds = { acesso: 'Acessar meus dados', correcao: 'Corrigir dados', exclusao: 'Apagar dados', consentimento: 'Retirar uma autorização', compartilhamento: 'Saber com quem meus dados são compartilhados',
  tratamento: 'Dúvida sobre o uso dos dados', revisao: 'Revisar a avaliação automática de uma leitura', outro: 'Outro direito' };
const statuses = { recebida: 'Recebida', em_analise: 'Em análise', respondida: 'Respondida', encerrada: 'Encerrada' };
const contact = () => (privacyContact ? html`<a href="mailto:${privacyContact}">${privacyContact}</a>` : html`<b>[E-MAIL DE CONTATO DE PRIVACIDADE]</b>`);
const list = (items) => (items.length ? html`<ul class="list">${items.map((r) => html`<li><div style="width:100%"><div class="between"><b>${kinds[r.kind]}</b><span class="small">${statuses[r.status]}</span></div>
  <p class="small">Protocolo ${r.protocol}, enviado em ${instant(r.created_at)}</p><p class="pre">${r.message}</p>
  <ol class="timeline">${r.events.map((e) => html`<li><b>${statuses[e.status]}</b> <span class="small">em ${instant(e.created_at)}</span>${e.body ? html`<p class="pre">${e.body}</p>` : ''}</li>`)}</ol></div></li>`)}</ul>` : html`<p>Você ainda não enviou nenhuma solicitação.</p>`);

export default async function requests(root) {
  const head = html`<header class="page-head"><div><h1>Solicitações sobre dados pessoais</h1><p>Exerça aqui os direitos previstos na LGPD, sem custo.</p></div></header>`;
  if (!store.me) {
    mount(root, html`${head}<section class="panel profile stack"><h2>Entre para enviar</h2><p>Para proteger seus dados, precisamos saber que é você. Entre na conta para enviar e acompanhar uma solicitação.</p><p><a class="btn primary" href="#/entrar">Entrar</a></p>
      <p>Não tem conta ou perdeu o acesso? Escreva para ${contact()}. Podemos pedir uma confirmação de identidade antes de responder.</p></section>`);
    return;
  }
  mount(root, html`${head}<div class="profile"><section class="panel"><h2>Resolva na hora</h2><p>Baixar, corrigir ou apagar seus dados e retirar autorizações não depende de pedido: está em <a href="#/perfil/dados">Perfil, Privacidade e dados</a>.</p></section>
    <section class="panel"><h2>Nova solicitação</h2><form class="form">${field({ name: 'kind', label: 'Assunto', options: Object.entries(kinds).map(([v, t]) => option(v, t)) })}
      ${field({ name: 'message', label: 'O que você precisa', type: 'textarea', hint: 'Só quem atende o LOGOS lê. Não inclua senhas nem documentos.', attrs: html`required minlength="10" maxlength="2000"` })}<div><button class="btn primary" type="submit">Enviar solicitação</button></div></form></section>
    <section class="panel"><h2>Suas solicitações</h2><div data-list><p role="status">Carregando…</p></div></section>
    <p class="small">Se preferir, escreva para ${contact()}.</p></div>`);
  const load = () => part($('[data-list]', root), async (box) => mount(box, list((await api.privacy()).requests)));
  bindForm($('form', root), async (d, form) => { const protocol = await api.submitPrivacyRequest(d.kind, d.message); form.reset(); toast(`Solicitação enviada. Protocolo ${protocol}.`); await load(); });
  await load();
}
