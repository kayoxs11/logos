-- Só leitura: solicitações de privacidade em aberto, da mais antiga à mais nova.
-- Contém dados pessoais: não salve o resultado. Para responder, no SQL Editor:
--   select private.answer_request('LG-XXXXXXXXXX', 'respondida', 'Texto que a pessoa verá.');
-- Situações: em_analise, respondida, encerrada.
select r.protocol, r.kind, r.status, r.created_at, now()::date - r.created_at::date as dias, p.username, u.email, r.message
  from private.privacy_requests r join public.profiles p on p.id = r.user_id join auth.users u on u.id = p.id
 where r.status in ('recebida', 'em_analise') order by r.created_at;
