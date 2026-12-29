-- LOGOS 2.2 — cópia dos próprios dados
--
-- Não recebe identificador e exige a senha digitada há pouco. A resposta vai direto
-- a quem pediu: nenhum arquivo fica guardado no servidor. De outras pessoas, só o
-- nome de usuário com quem houve amizade, convite ou bloqueio.
create function public.export_account() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.uid(); v jsonb;
begin
  perform private.require_recent_password(v_uid);
  select jsonb_build_object(
    'gerado_em', now(), 'formato', 1,
    'conta', jsonb_build_object('email', u.email, 'criada_em', u.created_at),
    'perfil', jsonb_build_object('nome', p.full_name, 'nome_de_usuario', p.username, 'fuso_horario', p.timezone,
      'dias_de_leitura', p.reading_days, 'constancia_dias_por_semana', p.consistency_days,
      'alvo_pessoal', p.personal_target, 'foto', p.avatar_path, 'criado_em', p.created_at, 'atualizado_em', p.updated_at),
    'privacidade', jsonb_build_object('mostrar_a_amigos', p.share_with_friends, 'mostrar_a_comunidades', p.share_with_communities,
      'mostrar_conquistas', p.share_achievements, 'aparecer_na_busca', p.searchable, 'lembretes', p.goal_reminders))
    into v from public.profiles p join auth.users u on u.id = p.id where p.id = v_uid;

  v := v || jsonb_build_object(
    'edicoes', (select jsonb_agg(jsonb_build_object('nome', e.name, 'traducao', e.translation_code, 'editora', e.publisher,
        'primeira_pagina', e.first_page, 'ultima_pagina', e.last_page, 'principal', e.is_default,
        'criada_em', e.created_at, 'arquivada_em', e.archived_at) order by e.created_at)
      from public.bible_editions e where e.user_id = v_uid),
    'metas', (select jsonb_agg(jsonb_build_object('periodo', g.period, 'medida', g.metric, 'alvo', g.target,
        'alvo_paginas', g.target_pages, 'vale_desde', g.effective_from) order by g.effective_from, g.id)
      from public.reading_goals g where g.user_id = v_uid),
    'leituras', (select jsonb_agg(jsonb_build_object('data', s.reading_date, 'edicao', e.name, 'livro', b.name,
        'capitulo_inicial', s.chapter_start, 'capitulo_final', s.chapter_end, 'pagina_inicial', s.page_start,
        'pagina_final', s.page_end, 'minutos', s.minutes, 'anotacoes', s.notes, 'resultado', s.status,
        'explicacao', s.explanation, 'xp', s.xp_awarded, 'correcoes', s.edit_count,
        'registrada_em', s.created_at, 'atualizada_em', s.updated_at, 'excluida_em', s.deleted_at) order by s.reading_date, s.created_at)
      from public.reading_sessions s join public.bible_editions e on e.id = s.edition_id join public.bible_books b on b.id = s.book_id
      where s.user_id = v_uid),
    'xp', (select jsonb_agg(jsonb_build_object('data', x.reference_date, 'valor', x.amount, 'motivo', x.reason,
        'lancado_em', x.created_at) order by x.id) from public.user_xp_transactions x where x.user_id = v_uid),
    'conquistas', (select jsonb_agg(jsonb_build_object('nome', a.name, 'descricao', a.description, 'data', ua.earned_on) order by ua.earned_on, a.sort_order)
      from public.user_achievements ua join public.achievements a on a.code = ua.achievement_code where ua.user_id = v_uid),
    'comunidades', (select jsonb_agg(jsonb_build_object('nome', c.name, 'identificador', c.slug, 'papel', m.role,
        'entrou_em', m.joined_at) order by m.joined_at)
      from public.community_members m join public.communities c on c.id = m.community_id where m.user_id = v_uid),
    'desafios', (select jsonb_agg(jsonb_build_object('titulo', c.title, 'entrou_em', cp.joined_on, 'concluiu_em', cp.completed_on) order by cp.joined_on)
      from public.challenge_participants cp join public.community_challenges c on c.id = cp.challenge_id where cp.user_id = v_uid));

  v := v || jsonb_build_object(
    'amizades', (select jsonb_agg(jsonb_build_object('nome_de_usuario', o.username,
        -- como na tela: quem convidou não fica sabendo da recusa
        'situacao', case when f.status = 'accepted' then 'amigos' when f.requester_id = v_uid then 'convite enviado'
          when f.status = 'declined' then 'convite recusado por você' else 'convite recebido' end,
        'desde', f.created_at) order by f.created_at)
      from public.friendships f join public.profiles o on o.id = case when f.requester_id = v_uid then f.addressee_id else f.requester_id end
      where v_uid in (f.requester_id, f.addressee_id)),
    'convites_de_comunidade_recebidos', (select jsonb_agg(jsonb_build_object('comunidade', c.name, 'situacao', i.status,
        'recebido_em', i.created_at, 'respondido_em', i.responded_at) order by i.created_at)
      from public.community_invitations i join public.communities c on c.id = i.community_id where i.invitee_id = v_uid),
    'convites_de_comunidade_enviados', (select jsonb_agg(jsonb_build_object('comunidade', c.name, 'nome_de_usuario', o.username,
        'enviado_em', i.created_at) order by i.created_at)
      from public.community_invitations i join public.communities c on c.id = i.community_id
      join public.profiles o on o.id = i.invitee_id where i.inviter_id = v_uid),
    'pessoas_bloqueadas', (select jsonb_agg(jsonb_build_object('nome_de_usuario', o.username, 'desde', b.created_at) order by b.created_at)
      from public.user_blocks b join public.profiles o on o.id = b.blocked_id where b.blocker_id = v_uid),
    'denuncias_enviadas', (select jsonb_agg(jsonb_build_object('sobre', case r.target_type when 'user' then 'pessoa' else 'comunidade' end,
        'motivo', r.reason, 'detalhes', r.details, 'enviada_em', r.created_at) order by r.created_at)
      from public.reports r where r.reporter_id = v_uid),
    -- avisos escritos sobre outra pessoa saem sem o texto que a identifica
    'notificacoes', (select jsonb_agg(jsonb_build_object('titulo', n.title, 'texto', case when n.actor_id is null then n.body end,
        'recebida_em', n.created_at, 'lida_em', n.read_at) order by n.id) from public.notifications n where n.user_id = v_uid),
    'imagens', (select jsonb_agg(o.name order by o.name) from storage.objects o
      where o.bucket_id = 'images' and starts_with(o.name, v_uid::text || '/')),
    'sessoes_ativas', (select jsonb_agg(jsonb_build_object('inicio', j -> 'created_at', 'aparelho', j -> 'user_agent', 'ip', j -> 'ip'))
      from (select to_jsonb(s) as j from auth.sessions s where s.user_id = v_uid) q),
    'acoes_registradas', (select jsonb_agg(jsonb_build_object('acao', l.action, 'em', l.created_at) order by l.id)
      from public.audit_logs l where l.actor_id = v_uid));

  perform private.audit('account.exported', 'account', '-');
  return v;
end $$;
revoke execute on function public.export_account() from public, anon;
grant execute on function public.export_account() to authenticated;
