# Retenção de dados

Proposta técnica. **Os prazos não foram aprovados por advogado** e as bases legais são hipóteses. Onde não havia motivo técnico para um número, o prazo ficou em aberto e nada é apagado.

Os prazos ficam em `private.retention_policy`, e a limpeza, em `private.run_retention()`. **A limpeza não roda sozinha:** é preciso agendá-la ([producao.md](producao.md)).

| Categoria | Finalidade | Base legal (hipótese) | Prazo | Começa a contar | Exceções | Quem apaga |
|---|---|---|---|---|---|---|
| 1. Conta ativa | Oferecer o serviço | Contrato | Enquanto a conta existir | Exclusão da conta | Conta inativa: prazo a definir | Exclusão da conta |
| 2. Histórico de leitura | Acompanhamento e XP | Consentimento específico | Enquanto a conta existir. Leitura excluída: anotação na hora, números em **30 dias** (proposta) | Exclusão da leitura | O lançamento de XP permanece, sem os números da leitura | `leituras_excluidas` |
| 3. Atividade em comunidades | Grupos e desafios | Consentimento específico | Enquanto participar. Convites sem resposta: **180 dias** (proposta) | Saída do grupo ou envio do convite | Nome e descrição do grupo são do grupo | Saída do grupo; `convites_pendentes` |
| 4. Amizades | Ranking de amigos | Contrato ou consentimento | Enquanto existir. Pedido sem resposta: **180 dias** (proposta) | Envio do pedido | Nenhuma | `convites_pendentes` |
| 5. Notificações | Avisar | Contrato | **180 dias** (proposta) | Criação | Nenhuma | `notificacoes` |
| 6. Autorização de novidades | Provar a escolha | Obrigação legal ou exercício de direitos | **A definir** | Retirada da autorização | Sai com a conta | `consentimentos`, desligado |
| 7. Acesso e segurança | Investigar abusos e proteger contas | Legítimo interesse; Marco Civil, art. 15, a confirmar | Troca de senha: **30 dias**; auditoria de leituras: **180 dias** (propostas). Auditoria administrativa: **a definir**. Registros do Supabase: conforme o plano | Evento | Investigação em andamento | `trocas_de_senha`, `auditoria_de_leituras`; provedor |
| 8. Denúncias e moderação | Proteger as pessoas | Legítimo interesse ou exercício de direitos | **A definir** | Encerramento | Sem autoria nem texto se quem denunciou sair | `denuncias`, desligado |
| 9. Registro de exclusão de conta | Provar que houve exclusão | Exercício de direitos | **A definir** | Exclusão | Só data, sem identificar a pessoa | `auditoria_administrativa`, desligado |
| 10. Cópias temporárias dos dados | Portabilidade | Direito do titular | **Não são guardadas**: vão direto ao navegador | | Nenhuma | Não se aplica |
| 11. Imagens de perfil | Reconhecimento | Consentimento | Até trocar ou excluir a conta | Troca ou exclusão | Pode continuar por um tempo no cache da rede | Aplicativo, pela API do Storage |
| 12. Preferências de cookies | Lembrar a escolha | Obrigação legal | No navegador, até a pessoa limpar ou mudar. Hoje **nada é gravado**, por não haver serviço opcional | Escolha | Nenhuma | A própria pessoa |

As solicitações de privacidade encerradas (`solicitacoes_encerradas`) também aguardam prazo. Remoções e banimentos em comunidades (`restricoes_de_comunidades`) valem até serem revogados, ou até a conta ou a comunidade acabar; um prazo máximo depende da revisão jurídica.

Backups seguem o plano do Supabase. A cópia manual em `LOGOS-backups` contém dados pessoais: defina quando apagá-la.

## Mudar um prazo

```sql
update private.retention_policy set days = 90 where category = 'notificacoes';
```

- Só as cinco categorias com prazo têm rotina. Definir dias nas outras cinco faz a limpeza parar com erro, de propósito: cada uma precisa antes de uma regra própria, em uma migration.
- Ao mudar um prazo, atualize a política de privacidade.

## O que a limpeza preserva

O XP e os totais não mudam, porque ficam em tabelas próprias. Aceites não são tocados. Cada execução registra em `audit_logs` quantas linhas apagou, sem dados pessoais. O teste está em `tests/db/privacy.test.mjs`.

## Suspender a limpeza

Se uma investigação ou ordem judicial exigir guardar dados, pare o agendamento:

```sql
select cron.unschedule('logos-retencao');
```
