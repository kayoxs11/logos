# Termos de Uso e versões dos documentos

O texto está em `public/legal/termos-0.1.html` e aparece em `#/termos`. **É um rascunho, sem revisão jurídica.** Os 21 tópicos cobrem cadastro, segurança, responsabilidades, leituras, XP, comunidades, rankings, amizades, condutas proibidas, moderação, exclusão, propriedade intelectual, terceiros, disponibilidade, mudanças e contato.

## Falta preencher

`npm run legal` lista os trechos entre colchetes: responsável legal, CPF ou CNPJ, contatos, titular da marca, regras de idade, prazos, provedores e pontos jurídicos. **Não publique com colchetes.** O build avisa enquanto houver algum.

## Publicar uma versão nova

Nunca edite um texto já publicado: o hash é a prova do que cada pessoa aceitou.

1. Crie o arquivo, por exemplo `public/legal/termos-1.0.html`. Mantenha o antigo.
2. Em `public/js/lib/legal.js`, atualize a versão e a data e mantenha a anterior no histórico.
3. Rode `npm run legal -- --write` para gravar o hash.
4. Crie uma migration com o hash mostrado:
   ```sql
   select private.publish_document('termos', '1.0', 'HASH', true);
   ```
   - `true`: mudança relevante. Todos precisam aceitar para continuar registrando.
   - `false`: ajuste pequeno. As pessoas só recebem um aviso.
5. Rode `npm run legal` e `npm test`.
6. Aplique a migration e publique o site em seguida. No intervalo, um novo cadastro pode pedir o aceite outra vez.

O mesmo vale para `privacidade` e para os textos das autorizações `leitura` e `marketing`. Mudar a finalidade de uma autorização pede sempre `true`.

A versão 0.1 é a do rascunho. A primeira versão revisada deve ser publicada como 1.0, com `true`, antes da abertura ao público.

## Aceites

Ficam em `private.consent_records`. Para ver quantas pessoas aceitaram cada versão:

```sql
select d.kind, d.version, count(distinct r.user_id)
from private.legal_documents d left join private.consent_records r on r.document_id = d.id and r.granted
group by 1, 2 order by 1, 2;
```
