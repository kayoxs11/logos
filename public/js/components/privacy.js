import { $, html, mount } from '../lib/html.js';
import { instant, number } from '../lib/format.js';
import { consents, documents } from '../lib/legal.js';
import { api } from '../services/api.js';
import { refreshMe } from '../store.js';
import { attempt, confirmDialog, part } from './ui.js';

const stored = { readings: 'Leituras', notes: 'Leituras com anotação', editions: 'Bíblias', goals: 'Metas, com o histórico', xp: 'Lançamentos de XP', achievements: 'Conquistas', communities: 'Comunidades',
  friends: 'Amigos', blocked: 'Pessoas bloqueadas', reports: 'Denúncias feitas', notifications: 'Notificações', images: 'Imagens', sessions: 'Sessões abertas' };
const title = (kind) => documents[kind]?.title ?? (kind === 'leitura' ? 'Registros de leitura' : 'Novidades por e-mail');
const action = (h) => (documents[h.kind] ? 'Aceite' : h.granted ? 'Autorizado' : 'Retirado');
const choice = (kind, on, label, text) => html`<li><div><b>${label}</b><p class="small">${text}</p></div><button type="button" class="btn sm" data-consent="${kind}" data-on="${on ? '1' : ''}">${on ? 'Retirar' : 'Autorizar'}<span class="sr"> ${label}</span></button></li>`;

/** Autorizações, histórico e resumo do que está guardado. */
export const privacyPanel = (box) => part(box, async () => {
  const p = await api.privacy();
  mount(box, html`<h3>Autorizações</h3><ul class="list">${choice('leitura', p.reading, title('leitura'), p.reading ? 'Autorizado. Ao retirar, seu progresso deixa de ser mostrado e novas leituras não são aceitas.' : 'Não autorizado. O LOGOS não registra novas leituras.')}
      ${choice('marketing', p.marketing, title('marketing'), p.marketing ? 'Você recebe novidades e promoções.' : 'Você não recebe novidades nem promoções.')}</ul>
    <details class="more"><summary>Histórico de aceites</summary>${p.history.length ? html`<ul class="list">${p.history.map((h) => html`<li><div><b>${title(h.kind)}</b>, versão ${h.version}<p class="small">${action(h)} em ${instant(h.created_at)}</p></div></li>`)}</ul>` : html`<p>Nenhum registro ainda.</p>`}</details>
    <details class="more"><summary>O que o LOGOS guarda sobre você</summary><p>E-mail, nome, nome de usuário, foto, fuso horário, preferências e:</p><dl class="stored">${Object.entries(stored).map(([k, label]) => html`<div><dt>${label}</dt><dd>${number(p.stored[k])}</dd></div>`)}</dl><p>Para ver tudo em detalhe, baixe seus dados.</p></details>`);
  box.querySelectorAll('[data-consent]').forEach((el) => el.addEventListener('click', async () => {
    const kind = el.dataset.consent; const grant = !el.dataset.on;
    // retirar novidades é um clique; só a retirada que muda o uso do LOGOS explica antes o que acontece
    if (grant && !await confirmDialog({ title: 'Autorizar?', text: html`<p>${consents[kind].text}</p>`, confirm: 'Autorizar' })) return;
    if (!grant && kind === 'leitura' && !await confirmDialog({ title: 'Retirar a autorização?', confirm: 'Retirar autorização',
      text: html`<p>Seu progresso deixa de ser mostrado e você sai dos desafios. O LOGOS não aceitará novas leituras. O que já existe fica guardado até você apagar ou excluir a conta.</p>` })) return;
    if (await attempt(async () => { await api.setConsent(kind, grant, consents[kind].version); await refreshMe().catch(() => {}); }, grant ? 'Autorização registrada.' : 'Autorização retirada.')) {
      await privacyPanel(box); $(`[data-consent=${kind}]`, box)?.focus();
    }
  }));
});
