import { $, html } from '../lib/html.js';
import { api } from '../services/api.js';
import { attempt, bindForm, confirmDialog, field, openDialog, option, toast } from './ui.js';

const reasons = [['conteudo', 'Conteúdo inadequado'], ['assedio', 'Assédio ou desrespeito'], ['perfil_falso', 'Perfil falso'], ['spam', 'Spam ou propaganda'], ['outro', 'Outro motivo']];

export function reportDialog(type, id, name) {
  openDialog(`Denunciar ${name}`, html`<form class="form"><p>A denúncia é confidencial: ${type === 'user' ? 'a pessoa' : 'a comunidade'} não é avisada.</p>
    ${field({ name: 'reason', label: 'Motivo', options: reasons.map(([v, t]) => option(v, t)) })}
    ${field({ name: 'details', label: 'O que aconteceu', optional: true, type: 'textarea', attrs: html`maxlength="1000"` })}
    <div class="actions" style="margin-top:0"><button class="btn" type="button" data-close>Cancelar</button><button class="btn primary" type="submit">Enviar denúncia</button></div></form>`,
  (dialog) => bindForm($('form', dialog), async (d) => { await api.report({ target_type: type, target_id: id, ...d }); dialog.close(); toast('Denúncia enviada.'); }));
}

export async function blockPerson(id, name) {
  return await confirmDialog({ title: `Bloquear ${name}?`, confirm: 'Bloquear', danger: true,
    text: html`<p>A amizade é desfeita e vocês deixam de se encontrar na busca, trocar convites e ver o perfil um do outro. Nas comunidades em comum, um não aparece para o outro; só quem administra continua vendo o nome na lista de pessoas. Você pode desbloquear no perfil.</p>` })
    && attempt(() => api.blockUser(id), 'Pessoa bloqueada.');
}
