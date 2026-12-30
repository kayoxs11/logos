# Privacidade e dados pessoais

Documento técnico para quem opera o LOGOS e para a revisão jurídica. **Não é parecer nem afirma conformidade com a LGPD.** A política que as pessoas leem está em `public/legal/privacidade-0.1.html` e ainda é rascunho.

Outros documentos: [termos](termos.md), [retenção](retencao-de-dados.md), [acessibilidade](acessibilidade.md), [licenças](open-source-licenses.md), [produção](producao.md).

Hábitos de leitura da Bíblia podem revelar convicção religiosa, **dado sensível** na LGPD (art. 5º, II, e art. 11). Eles não são usados para publicidade, perfil comercial nem qualquer outra finalidade.

## 1. Inventário

Tudo fica no Postgres do Supabase (região us-west-2, Estados Unidos), salvo indicação. "Nós" é quem tem acesso ao painel do Supabase. O Supabase opera a infraestrutura e, por isso, hospeda todos os itens; a coluna "Quem vê" trata das pessoas. Os prazos estão em [retencao-de-dados.md](retencao-de-dados.md). Salvo indicação, a exclusão da conta apaga tudo.

| Dado | Origem | Para quê | Onde | Quem vê | É necessário? | Como sai |
|---|---|---|---|---|---|---|
| E-mail | Cadastro | Entrar, recuperar a senha, avisos da conta | `auth.users` | A pessoa e nós | Sim | Exclusão da conta |
| Senha | Cadastro | Entrar | `auth.users`, só o hash | Ninguém | Sim | Exclusão da conta |
| Cópia do formulário de cadastro | Cadastro | Criar o perfil | `auth.users.raw_user_meta_data` | A pessoa (na cópia) e nós | **Só no cadastro.** Ver achado 3 | Exclusão da conta |
| Nome | Cadastro, perfil | Ser reconhecido por amigos e grupos | `profiles.full_name` | Amigos, comunidades e quem busca, se permitido | Sim, e não precisa ser o nome completo | Alterar ou excluir a conta |
| Nome de usuário | Cadastro, perfil | Identificador para convites | `profiles.username` | Como o nome; quem digitar o usuário exato encontra | Sim | Alterar ou excluir a conta |
| Foto (opcional) | Envio | Reconhecimento | Storage `images` | Quem tiver o endereço, que é aleatório | Não: opcional | Trocar ou excluir a conta |
| Fuso horário | Navegador, perfil | Definir quando o dia termina | `profiles.timezone` | A pessoa e nós | Sim | Exclusão da conta |
| Tradução e páginas da Bíblia | Cadastro, perfil | Calcular ritmo e progresso | `bible_editions` | A pessoa e nós | Sim. **Pode sugerir a confissão** | Arquivar ou excluir a conta |
| Metas, dias de leitura e alvo pessoal | Cadastro, perfil | Acompanhar a constância | `reading_goals`, `profiles` | A pessoa e nós | Meta sim; alvo opcional | Alterar ou excluir a conta |
| Leituras: livro, capítulos, páginas, minutos, data | Registro | Função principal | `reading_sessions` | A pessoa e nós. Livros nunca são mostrados a outros | Sim. **Sensível** | Excluir a leitura |
| Anotações (opcional) | Registro | Uso pessoal | `reading_sessions.notes` | A pessoa e nós | Não: opcional. **Sensível** | Some na hora ao excluir a leitura |
| Nota de consistência e seus parâmetros | Calculado | Definir o XP | `session_evaluations` | Nós. A pessoa vê a explicação | Sim | Com a leitura |
| XP, nível, sequência, conquistas, totais | Calculado | Gamificação | `user_xp_transactions`, `user_achievements`, `reading_totals` | Amigos e comunidades, **se a pessoa ligar** | Sim | Exclusão da conta |
| Páginas e minutos por dia | Calculado | Atividade do grupo | derivado das leituras | Comunidades, **se a pessoa ligar** | Só para quem liga | Desligar a opção |
| Amizades | Uso | Ranking de amigos | `friendships` | As duas pessoas e nós | Só para quem usa | Desfazer |
| Comunidades, papel, desafios | Uso | Grupos. **Sensível** | `community_members`, `challenge_participants` | Membros do grupo | Só para quem usa | Sair do grupo |
| Bloqueios | Uso | Proteção | `user_blocks` | Quem bloqueou e nós | Sim | Desbloquear |
| Denúncias (motivo, texto) | Uso | Moderação | `reports` | Quem denunciou e nós | Sim | Sem autoria nem texto ao excluir a conta |
| Notificações | Uso | Avisar | `notifications` | A pessoa e nós | Sim | Prazo |
| Histórico de alterações | Uso | Investigar erros e abusos | `audit_logs` | Nós | Sim | Ver exclusão |
| Aceites e autorizações | Cadastro, perfil | Demonstrar o que foi aceito, quando e em qual versão | `private.consent_records` | A pessoa e nós | Sim | Exclusão da conta |
| Solicitações de privacidade | Formulário | Responder ao titular | `private.privacy_requests` | A pessoa e nós | Sim | Exclusão da conta |
| Código de descadastro | Gerado | Cancelar e-mails sem entrar | `private.unsubscribe_tokens` | Quem recebeu o e-mail | Só para quem autorizou | Exclusão da conta |
| Data da última troca de senha | Uso | Espera de 24 horas | `private.password_changes` | Nós | Sim | Prazo |
| Sessões: IP e navegador | Supabase Auth | Manter a sessão | `auth.sessions` | A pessoa (na cópia) e nós | Criado pelo Supabase | Sair da conta |
| Registros de acesso: IP, navegador, horário | Supabase, Cloudflare e hospedagem | Segurança e operação | Fora do banco | Nós e os provedores | Criado pelos provedores | Prazo do plano |

**Não coletamos:** idade, telefone, endereço, localização, contatos, igreja ou denominação, identificador de aparelho. O registro de aceite não guarda IP nem navegador.

### Achados da auditoria

| # | Achado | O que foi feito |
|---|---|---|
| 1 | Contas novas nasciam mostrando progresso, conquistas e presença na busca | Nascem desligadas. Contas existentes não foram alteradas |
| 2 | Não havia aceite nem consentimento | Aceite no cadastro, autorização separada para dados sensíveis, histórico |
| 3 | O Supabase Auth guarda uma cópia do formulário de cadastro, que não acompanha as mudanças do perfil | Incluída na cópia dos dados e descrita aqui. **Não apagada**: o efeito em contas reais precisa ser testado |
| 4 | O endereço do Supabase devolve um cookie da Cloudflare (`__cf_bm`, cerca de 30 minutos) | Informado na política e na página de cookies. As imagens passaram a ser pedidas sem credenciais |
| 5 | O campo pedia "Nome completo" | Passou a "Nome", com aviso de que não precisa ser completo |
| 6 | Nada expirava | Prazos propostos e rotina de limpeza, que **só roda depois de agendada** |
| 7 | Dados de pessoas no Brasil ficam nos Estados Unidos | Informado. Falta o mecanismo jurídico (art. 33) |
| 8 | Quem administra o banco consegue ler anotações e denúncias | Limitar o acesso ao painel e exigir duas etapas de verificação |
| 9 | O Supabase Auth pode gravar nome, e-mail e IP em `auth.audit_log_entries`, que sobrevive à exclusão da conta | Estava vazia no backup de 29/12/2026. Manter a opção desligada ([producao.md](producao.md)) |

## 2. Autorizações

| Tipo | Obrigatória | Como se retira | Efeito |
|---|---|---|---|
| Termos de Uso | Para usar | Excluir a conta | |
| Ciência da Política | Para usar | Não é consentimento | |
| Registros de leitura (dado sensível) | Para registrar | Perfil → Privacidade e dados | O compartilhamento é desligado, a pessoa sai dos desafios e o LOGOS não aceita novas leituras. O que existe permanece até ser apagado |
| Novidades por e-mail | **Não** | Um clique no perfil ou no link do e-mail | Só os e-mails de divulgação param |

- Nenhuma caixa vem marcada, e cada finalidade tem a sua.
- O servidor confere a versão. Sem os aceites obrigatórios, ele recusa novas leituras, comunidades e convites, mesmo por fora da tela. Baixar os dados e excluir a conta continuam disponíveis.
- Cada aceite aponta para uma versão com o hash SHA-256 do texto. Os registros não podem ser alterados; só saem com a conta.
- Contas criadas antes da 2.3 verão a tela de aceite no próximo acesso.

## 3. Cookies e serviços opcionais

Não existe nenhum hoje. Por isso o aviso de cookies **não aparece**: pedir permissão para algo que não existe confundiria. O mecanismo está pronto e testado com serviços fictícios: nada carrega antes da escolha, recusar tem o mesmo destaque de aceitar, e retirar a autorização recarrega a página sem o serviço.

Para incluir um serviço, declare-o em `public/js/services/optional.js` (`id`, `name`, `provider`, `purpose`, `category`, `load`, `clear`), libere o domínio na política de segurança de conteúdo e atualize a política de privacidade. Dados de leitura nunca devem ir para esses serviços.

## 4. Terceiros

| | Supabase | Cloudflare | Hospedagem do site | Envio de e-mail |
|---|---|---|---|---|
| Finalidade | Banco, login, arquivos, tempo real | Proteção e rede do Supabase | Entregar os arquivos | Confirmação e recuperação |
| Dados | Todos os do inventário | IP, navegador, tráfego | IP, navegador | E-mail e conteúdo da mensagem |
| Quando | Desde a página de entrada com sessão ou login | A cada chamada ao Supabase | Em toda visita | Cadastro, recuperação, troca de e-mail |
| Necessário | Sim | Sim, vem com o Supabase | Sim | Sim |
| Consentimento de cookies | Não: função pedida | Cookie de segurança; confirmar na revisão | Não | Não |
| Fora do Brasil | Sim, Estados Unidos | Sim | **A definir** | **A definir** |
| Retenção | Conforme o plano | Cerca de 30 minutos (cookie); registros conforme a Cloudflare | **A definir** | **A definir** |
| Contrato de tratamento de dados | **Assinar ou confirmar no painel** | Pelo contrato do Supabase, a confirmar | **A definir** | **A definir** |
| Pode ser desligado | Não | Não | Trocar de provedor | Trocar de provedor |

Não há análise de audiência, anúncios, fontes externas, monitoramento de erros, IA externa nem login por redes sociais. Um teste falha se o código passar a citar os rastreadores mais comuns ou carregar recursos de outro domínio.

## 5. Direitos

| Direito | Onde |
|---|---|
| Confirmar e acessar | Perfil → Privacidade e dados: resumo e cópia em JSON |
| Corrigir | Perfil e Histórico de leituras |
| Levar a outro serviço | Cópia em JSON |
| Excluir | Leitura por leitura ou a conta inteira |
| Retirar o consentimento | Perfil → Privacidade e dados |
| Revisão da avaliação automática | Solicitações → "Revisão da avaliação automática" |
| Outros pedidos | `#/privacidade/solicitacoes`, com protocolo e histórico. Quem não tem conta usa o e-mail de contato |

A cópia traz dados de outras pessoas só como nomes de usuário, em amizades, convites e bloqueios feitos. Ela **não inclui** denúncias recebidas, bloqueios feitos por outros, recusas de amizade nem os parâmetros da validação.

### Como responder uma solicitação

Não há tela de administração nem aviso automático: consulte **pelo menos duas vezes por semana**.

1. Liste as abertas: `npx supabase db query --remote --read-only -f supabase/checks/solicitacoes.sql`.
2. Quem abriu já provou ser a pessoa, pelo login. **Pedido por e-mail:** responda só ao endereço da conta. Se vier de outro, peça que entre e use o formulário. Não peça documento.
3. Responda no SQL Editor. A pessoa recebe um aviso no LOGOS.
   ```sql
   select private.answer_request('LG-XXXXXXXXXX', 'em_analise', 'Recebemos e estamos analisando.');
   select private.answer_request('LG-XXXXXXXXXX', 'respondida', 'Texto da resposta.');
   ```
   Situações: `em_analise`, `respondida`, `encerrada`. Se o pedido não puder ser atendido, explique o motivo.
4. **Prazo:** a LGPD prevê declaração completa em até 15 dias para confirmação e acesso (art. 19, II). Os outros prazos dependem da revisão jurídica.
5. **Não revele** quem denunciou, quem bloqueou nem os parâmetros da validação.

## 6. O que a exclusão faz

A pessoa abre Perfil → Privacidade e dados → Excluir conta, digita o nome de usuário e a senha. O servidor confere que a senha foi digitada nos últimos 2 minutos e só exclui a conta de quem chama. Se a senha foi trocada há menos de 24 horas, é preciso esperar: a espera protege quem teve a sessão ou a senha roubada.

| Dado | Destino |
|---|---|
| E-mail, senha, sessões, identidades | Apagados |
| Aceites, solicitações de privacidade e código de descadastro | Apagados |
| Perfil, edições, metas, leituras, anotações, avaliações, XP, conquistas | Apagados |
| Amizades, bloqueios, convites enviados e recebidos, participações | Apagados |
| Remoções e banimentos da pessoa em comunidades | Apagados. Os que ela aplicou continuam valendo, sem autoria |
| Notificações da pessoa e avisos a outros que citam o nome dela | Apagados |
| Imagens de perfil e de comunidade que enviou | Apagadas pela API do Storage, antes da conta |
| Comunidade em que é responsável, com outros membros | Passa à administração mais antiga ou, sem ela, ao membro mais antigo, que é avisado |
| Comunidade em que está só | Apagada |
| Denúncias **contra** a pessoa | Apagadas |
| Denúncias **feitas** pela pessoa | Mantidas sem autoria e sem o texto livre |
| Auditoria das leituras | Apagada |
| Auditoria de ações em comunidades | Mantida sem autoria nem detalhes |

Fica um registro `account.deleted` só com a data. Nome e descrição de comunidades e desafios que continuam existindo são conteúdo do grupo e permanecem.

O efeito é imediato: o banco recusa qualquer token cuja sessão não exista mais. O mesmo vale ao sair ou trocar a senha.

Se a conta for removida pelo painel do Supabase, o banco faz a mesma limpeza, mas a pasta da pessoa no bucket `images` precisa ser apagada à mão.

### O que pode permanecer fora do banco

- **Registros de acesso do Supabase** (API, Auth), pelo prazo do plano contratado. O Marco Civil da Internet (art. 15) pode obrigar empresas a guardar registros de acesso por 6 meses. O LOGOS não cria nem administra esses registros.
- **Backups**, até expirarem. Depois de restaurar um backup, repita as exclusões feitas desde a data dele.
- **Provedor de e-mail**, conforme a política dele.

O banco do LOGOS não retém nenhum dado identificável por obrigação legal. Se isso mudar, registre aqui o dado, o motivo e o prazo.

## 7. Bloqueio

Vale nos dois sentidos: busca, convites, cartão, lista de pessoas, atividade, conquistas, ranking e desafios. As posições do ranking não mudam; a linha é omitida.

- **Entrada em comunidades:** um bloqueio, em qualquer sentido, entre a pessoa e quem administra impede a entrada por código, busca ou convite. A resposta é a de um código ou convite inexistente. Quem já participa permanece até sair ou ser removido.
- **Saída, remoção e banimento** são coisas diferentes, e o servidor confere em todos os caminhos (código, link, busca, convite):

  | Situação | Como volta | Quem decide |
  |---|---|---|
  | Saiu por conta própria | Conforme a configuração da comunidade | A própria pessoa |
  | Foi removida | Com um convite posterior à remoção ou com a volta liberada | Qualquer pessoa da administração |
  | Foi banida | Só depois de o banimento ser revogado. Convite não resolve | Só o responsável |
  | Teve o convite cancelado | Por outro caminho aberto ou com novo convite. Não é punição | Qualquer pessoa da administração |

  A restrição fica em `private.community_restrictions`, sem motivo escrito. A pessoa é avisada e a encontra na cópia dos dados, sem saber quem a criou. A lista só aparece para a administração, com nome e usuário.
- **Abrir ou fechar a comunidade:** só o responsável, com confirmação. Todos são avisados. A auditoria (`community.visibility_changed`) guarda autoria, data e valor anterior; se a pessoa excluir a conta, autoria e detalhes saem.
- **Administração:** continua vendo nome e papel de todos, sem foto nem progresso de quem está bloqueado.

Totais do grupo incluem todos os que compartilham. Em grupos pequenos, é possível deduzir a presença ou a leitura de alguém por diferença.

## 8. Padrões manipulativos

Revisão das telas de cadastro, autorizações, cookies, compartilhamento e saída.

| Risco | Como está |
|---|---|
| Caixas pré-marcadas | Nenhuma. Verificado por teste |
| Recusar mais difícil que aceitar | Botões idênticos. Verificado por teste |
| Autorizações misturadas | Uma caixa por finalidade |
| Fechar ou navegar valer como aceite | Não vale. Verificado por teste |
| Dificultar a saída | Excluir a conta fica no perfil e pede usuário e senha, sem telas de retenção |
| Insistência | Retirar as novidades é um clique, sem pergunta |
| Culpa ou pressão religiosa | Os textos não associam sequência ou XP a fé |
| Urgência falsa | Não há |

**Ponto a observar:** a espera de 24 horas após a troca de senha adia a exclusão e a cópia. Ela existe contra roubo de conta e é avisada na tela, mas precisa de avaliação jurídica.

## 9. Lista para revisão jurídica

**LGPD (Lei 13.709/2018)**

- [ ] Preencher os trechos entre colchetes da política e dos termos.
- [ ] Base legal de cada tratamento. O código supõe consentimento específico para leitura e comunidades (art. 11, I); confirmar as demais.
- [ ] O texto da autorização é específico e destacado o bastante? É aceitável que registrar leituras dependa dela?
- [ ] Encarregado: é necessário ou há dispensa para agente de pequeno porte (art. 41)?
- [ ] A avaliação que define o XP é decisão automatizada nos termos do art. 20?
- [ ] Os aceites são apagados com a conta. É preciso guardar prova depois, e por quanto tempo?
- [ ] [Prazos de retenção](retencao-de-dados.md), inclusive os que ficaram em aberto.
- [ ] Transferência aos Estados Unidos (art. 33) e contratos com os provedores.
- [ ] Espera de 24 horas após a troca de senha.
- [ ] Relatório de impacto (art. 38) e plano de resposta a incidentes (art. 48).
- [ ] Marco Civil da Internet, art. 15: guarda de registros de acesso por 6 meses.

**Crianças e adolescentes** (LGPD, art. 14, e [ECA Digital, Lei 15.211/2025](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/L15211.htm))

- [ ] O LOGOS é de "acesso provável" por menores (art. 1º)? O decreto que regulamenta a lei não foi analisado aqui.
- [ ] Idade mínima e consentimento dos responsáveis. O LOGOS **não pergunta a idade**.
- [ ] Vínculo da conta de menores de 16 anos à de um responsável (art. 24).
- [ ] Canal de denúncia, resposta e recurso (arts. 28 a 30). Hoje ninguém é avisado de uma denúncia e não há recurso.
- [ ] Gamificação: sequências e lembretes respeitam a regra contra uso compulsivo (art. 8º)?

Verificação de idade por documento ou biometria não foi incluída: coletaria dados mais sensíveis que os atuais, e a necessidade e a proporcionalidade precisam ser avaliadas antes.

**Outros**

- [ ] Termos: responsabilidade, moderação, foro e titularidade da marca.
- [ ] Uso dos nomes das traduções da Bíblia.

## 10. Situação de cada item

**Implementado e testado** (banco embutido, emulador local e navegador)

- Aceite no cadastro, novo aceite por versão, histórico e retirada.
- Recusa no servidor de dados novos sem aceite.
- Padrões privados em contas novas.
- Descadastro sem entrar.
- Controle de cookies, com serviços fictícios.
- Cópia dos dados, exclusão da conta e solicitações com protocolo.
- Rotina de retenção, executada à mão.
- Contraste, teclado e regras automáticas de acessibilidade.
- Inventário de licenças.

**Testado também com PostgreSQL 17, Supabase Auth e PostgREST reais, em laboratório local** (29/12/2026)

- As doze migrations sobre a cópia do backup e as dezoito em instalação do zero, com o mesmo resultado.
- Aceite gravado antes da confirmação do e-mail.
- Senha recente para baixar e excluir; senha atual obrigatória na troca.
- Recuperação de senha e descadastro sem entrar.
- Exclusão sem vestígio nos esquemas `public`, `private`, `auth` e `storage`.

**Conferido no projeto Supabase de produção, sem gravar dados** (29/12/2026)

- As doze migrations da 2.x, aplicadas. Estrutura, permissões e RLS iguais às da instalação de teste.
- Consultas de cada conta, isolamento entre contas e recusa a quem não entrou.
- Documentos legais, prazos de retenção e resumo de privacidade disponíveis.

**Implementado, mas falta ver no projeto Supabase de produção**

- Cadastro, aceite, nova leitura, cópia dos dados e exclusão de conta.
- Envio e exclusão de imagens pelo Storage real e avisos pelo Realtime: o laboratório não tinha esses dois serviços.
- Limpeza agendada com `pg_cron`.
- E-mails enviados pelo SMTP definitivo.

**Exige configuração manual** ([producao.md](producao.md))

- Opção "Require current password when updating".
- SMTP com domínio próprio.
- `LOGOS_PRIVACY_CONTACT`.
- Agendamento da retenção.
- Verificação em duas etapas no painel do Supabase.
- Contrato de tratamento de dados com os provedores.

**Exige revisão jurídica**

- Tudo da seção 9.

**Não se aplica hoje**

- Consentimento para análise, marketing ou publicidade: não há esses serviços.
- Envio de e-mails de divulgação: há consentimento e descadastro, mas nenhum envio.
- Pagamentos, localização e login social: não existem.
