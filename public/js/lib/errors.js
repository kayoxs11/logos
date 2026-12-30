// Códigos do servidor → texto para o leitor (e, quando houver, o campo do formulário).
const messages = {
  not_authenticated: ['Sua sessão terminou. Entre novamente.'],
  username_taken: ['Este nome de usuário já está em uso. Escolha outro.', 'username'],
  invalid_username: ['Use de 3 a 24 letras minúsculas, números, ponto ou sublinhado.', 'username'],
  invalid_name: ['Informe um nome válido.', 'full_name'],
  invalid_edition_pages: ['A última página precisa ser maior que a primeira.', 'last_page'],
  invalid_translation: ['Escolha uma tradução da lista.', 'translation_code'],
  edition_not_found: ['Escolha uma das suas edições.', 'edition_id'],
  edition_pages_conflict: ['Você já tem leituras fora deste intervalo de páginas. Ajuste o intervalo ou corrija as leituras.', 'last_page'],
  too_many_editions: ['Você chegou ao limite de 20 edições. Arquive uma para adicionar outra.'],
  default_edition: ['Defina outra edição como principal antes de arquivar esta.'],
  invalid_goal: ['Confira os valores das metas e escolha ao menos um dia da semana.'],
  invalid_book: ['Este livro não faz parte da edição escolhida.', 'book_id'],
  invalid_pages: ['Informe páginas entre 1 e 10.000.', 'page_start'],
  page_order: ['A página final não pode ser menor que a inicial.', 'page_end'],
  too_many_pages: ['Registre no máximo 500 páginas por sessão.', 'page_end'],
  pages_outside_edition: [(d) => `Sua edição vai das páginas ${d}. Confira o intervalo ou ajuste a edição no perfil.`, 'page_end'],
  invalid_minutes: ['A duração precisa ser de pelo menos 1 minuto.', 'minutes'],
  too_many_minutes: ['Registre no máximo 12 horas (720 minutos) por sessão.', 'minutes'],
  invalid_chapters: [(d) => `Confira os capítulos: preencha início e fim, até o capítulo ${d}.`, 'chapter_end'],
  invalid_date: ['Informe a data da leitura.', 'reading_date'],
  future_date: ['A data da leitura não pode estar no futuro.', 'reading_date'],
  date_too_old: ['Só é possível registrar leituras do último ano.', 'reading_date'],
  notes_too_long: ['As anotações têm limite de 2.000 caracteres.', 'notes'],
  too_many_sessions: ['Você já registrou 20 sessões neste dia. Edite uma delas para completar os dados.'],
  day_overflow: ['As sessões deste dia somariam mais de 24 horas. Confira a duração.', 'minutes'],
  duplicate_session: ['Você já registrou estas páginas nesta data.', 'page_start'],
  overlap_needs_confirmation: ['Parte destas páginas já está registrada.', 'page_start'],
  session_not_found: ['Esta leitura não existe ou foi excluída.'],
  invalid_community_name: ['O nome precisa ter de 3 a 60 caracteres.', 'name'],
  description_too_long: ['A descrição tem limite de 500 caracteres.', 'description'],
  too_many_communities: ['Você já criou 10 comunidades, o limite por pessoa.'],
  invalid_invite_code: ['Código não encontrado. Confira os 8 caracteres com quem convidou você.', 'code'],
  entry_restricted: ['Sua entrada nesta comunidade depende de uma liberação de quem a administra.'],
  user_banned: ['Esta pessoa está banida da comunidade. O banimento precisa ser revogado antes do convite.', 'username'],
  restriction_not_found: ['Esta restrição já não existe. Recarregue a página.'],
  visibility_not_confirmed: ['Mudar quem pode entrar exige uma confirmação. Recarregue a página e tente de novo.'],
  community_not_found: ['Você não participa desta comunidade, ou ela foi encerrada.'],
  last_admin: ['A comunidade precisa de pelo menos uma pessoa administradora. Promova alguém antes.'],
  not_admin: ['Só quem administra a comunidade pode fazer isso.'],
  member_is_admin: ['Retire o papel de administração desta pessoa antes de removê-la.'],
  member_not_found: ['Esta pessoa não está mais na comunidade.'],
  user_not_found: ['Nenhum leitor encontrado com esse nome de usuário.', 'username'],
  already_member: ['Esta pessoa já participa da comunidade.', 'username'],
  already_invited: ['Esta pessoa já recebeu um convite.', 'username'],
  too_many_invites: ['Você enviou muitos convites hoje. Tente de novo amanhã.'],
  invitation_not_found: ['Este convite não está mais disponível.'],
  invalid_title: ['O título precisa ter de 3 a 80 caracteres.', 'title'],
  invalid_period: ['O desafio precisa começar hoje ou depois e durar até um ano.', 'ends_on'],
  invalid_challenge_target: ['O alvo precisa ser positivo e caber no período do desafio.', 'target'],
  challenge_ended: ['Este desafio já terminou.'],
  challenge_not_found: ['Este desafio não existe mais.'],
  self_friend: ['Este é o seu próprio nome de usuário.', 'username'],
  already_friends: ['Vocês já são amigos.', 'username'],
  already_requested: ['Você já enviou um convite para esta pessoa.', 'username'],
  request_waiting: ['Esta pessoa já convidou você. Responda em "Convites recebidos".', 'username'],
  invalid_file: ['Não foi possível usar esta imagem. Envie-a novamente.'],
  image_type: ['Escolha uma imagem JPG, PNG ou WebP.'],
  invalid_publisher: ['O nome da editora tem limite de 80 caracteres.', 'publisher'],
  not_owner: ['Só a pessoa responsável pela comunidade pode fazer isso.'],
  owner_must_transfer: ['Você é responsável pela comunidade. Passe a responsabilidade a outra pessoa antes.'],
  invalid_slug: ['Use de 3 a 40 letras minúsculas, números e hifens.', 'slug'],
  slug_taken: ['Este identificador já está em uso. Escolha outro.', 'slug'],
  query_too_short: ['Digite pelo menos 3 caracteres.', 'username'],
  self_block: ['Não é possível bloquear a si mesmo.'],
  invalid_report: ['Não foi possível enviar a denúncia. Confira o motivo escolhido.', 'reason'],
  too_many_reports: ['Você enviou muitas denúncias hoje. Tente de novo amanhã.'],
  wrong_password: ['Senha incorreta.', 'current_password'],
  username_mismatch: ['Digite o seu nome de usuário exatamente como aparece no perfil.', 'confirm_username'],
  reauth_required: ['A confirmação da senha expirou. Digite-a novamente.', 'current_password'],
  password_just_changed: ['Sua senha foi trocada há menos de 24 horas. Por segurança, isto só fica disponível depois desse prazo.'],
  acceptance_required: ['Falta aceitar os documentos em vigor. Abra o Início para continuar.'],
  documents_changed: ['Os documentos mudaram desde que você abriu esta página. Recarregue-a para ler a versão atual.'],
  invalid_consent: ['Não foi possível registrar a escolha. Recarregue a página e tente de novo.'],
  invalid_request: ['Descreva o pedido, com 10 a 2.000 caracteres.', 'message'],
  too_many_requests: ['Você já enviou 5 solicitações hoje. Tente de novo amanhã.', 'message'],
  images_remaining: ['Não foi possível apagar todas as suas imagens, então a conta foi mantida. Tente de novo em instantes.'],
  // falhas técnicas: dizem o que aconteceu sem expor o banco
  network: ['Sem conexão com o servidor. Verifique a internet e tente de novo.'],
  outdated: ['Esta parte ainda não está disponível no servidor. O LOGOS está sendo atualizado.'],
  timeout: ['O servidor demorou demais para responder. Tente de novo em instantes.'],
  forbidden: ['O servidor não autorizou esta consulta. Saia da conta, entre novamente e tente de novo.'],
  unavailable: ['O servidor está com problemas no momento. Tente de novo em instantes.'],
  render: ['Os dados chegaram, mas não foi possível mostrá-los. Tente de novo; se continuar, avise quem cuida do LOGOS.'],
  // autenticação
  invalid_credentials: ['E-mail ou senha incorretos.', 'password'],
  user_already_exists: ['Já existe uma conta com este e-mail. Entre ou recupere a senha.', 'email'],
  email_exists: ['Já existe uma conta com este e-mail. Entre ou recupere a senha.', 'email'],
  email_not_confirmed: ['Confirme seu e-mail pelo link que enviamos antes de entrar.', 'email'],
  email_address_invalid: ['Este e-mail não foi aceito. Confira o endereço.', 'email'],
  weak_password: ['Escolha uma senha mais forte, com pelo menos 8 caracteres.', 'password'],
  same_password: ['A nova senha precisa ser diferente da atual.', 'password'],
  over_email_send_rate_limit: ['Muitos e-mails enviados. Aguarde alguns minutos e tente de novo.'],
  over_request_rate_limit: ['Muitas tentativas. Aguarde alguns minutos e tente de novo.'],
  signup_disabled: ['Novos cadastros estão desativados no momento.'],
};

// códigos do PostgREST e do Postgres → falhas técnicas acima
const technical = {
  PGRST202: 'outdated', PGRST205: 'outdated', 42883: 'outdated', '42P01': 'outdated', 42703: 'outdated',
  57014: 'timeout', PGRST003: 'timeout', 42501: 'forbidden',
};
export const isDev = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);

export class AppError extends Error {
  constructor(code, detail = '') {
    const [text, field] = messages[code] ?? ['Não foi possível concluir. Tente novamente em instantes.'];
    super(typeof text === 'function' ? text(detail) : text);
    this.code = code; this.detail = detail; this.field = field; this.known = code in messages;
  }
}

/** Em desenvolvimento, tudo; em produção, só a operação e o código, sem dados nem estrutura do banco. */
function report(error, raw, status) {
  const source = raw?.code ?? raw?.error_code ?? raw?.name ?? 'desconhecido';
  error.diagnostic = [error.operation ?? 'tela', source, isDev && raw?.message].filter(Boolean).join(' | ');
  if (isDev) console.error(`[LOGOS] ${error.diagnostic}`, { status, details: raw?.details, hint: raw?.hint }, raw);
  else console.error(`[LOGOS] ${error.diagnostic}`);
  return error;
}

/** `operation`: a função do banco chamada; ausente quando o erro nasceu na tela. */
export function toAppError(error, { operation, status } = {}) {
  if (error instanceof AppError) return error;
  // P0001 = regra de negócio: o código vem na mensagem
  const code = error?.code === 'P0001' ? error.message : (error?.code || error?.error_code);
  if (error?.code === 'P0001' || (messages[code] && !technical[code])) return new AppError(code, error.details);
  let kind = technical[code];
  if (!kind && (/fetch|network/i.test(error?.message ?? '') || error?.name === 'AuthRetryableFetchError')) kind = 'network';
  if (!kind && status >= 500) kind = 'unavailable';
  if (!kind && !code && (error instanceof TypeError || error instanceof ReferenceError)) kind = 'render';
  return report(Object.assign(new AppError(kind ?? code ?? 'unknown'), { operation }), error, status);
}
