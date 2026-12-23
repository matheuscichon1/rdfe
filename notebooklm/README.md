# Agente do NotebookLM

Usa o seu notebook do NotebookLM para criar perguntas, responder com as fontes
dele e gravar as respostas como resoluções do chat.

1. **No seu computador** (onde o `notebooklm login` foi feito):

   ```bash
   python3 notebooklm/agente.py --notebook "Nome do notebook" --publicar
   ```

   Cada rodada usa no máximo 100 consultas ao NotebookLM (`--max-consultas`),
   contando as que geram perguntas. O valor é para o plano Google AI Plus; no
   gratuito, use `--total 50 --rejeicoes 40 --max-consultas 50`. Para ver
   quanto resta na conta: `notebooklm usage`.
   As perguntas (`--total`) se dividem assim:
   - 90 vêm do catálogo de rejeições (`rejeicoes.tsv`: NF-e, CT-e, MDF-e e
     NFS-e, os documentos que o CAVOK emite), na ordem, pulando as já feitas
     (`--rejeicoes`);
   - o resto vem dos temas de `temas.txt` (ICMS, ICMS ST, ICMS desonerado,
     ISS, PIS, COFINS, IBS, CBS, imposto de importação, DUIMP…), começando
     num tema diferente a cada rodada.

   As perguntas feitas ficam em `perguntadas.txt`, e o agente não repete.
   Resposta sem fonte citada, ou que admite que as fontes não trazem a regra,
   é descartada. As rejeições sem regra ficam marcadas `semfonte:` e são
   puladas; depois de adicionar fontes ao notebook, rode com
   `--repetir-sem-fonte` para perguntar de novo.
   Se a resposta vier em duas partes, só a "Resposta para o Cliente" é
   gravada; a análise interna do suporte fica de fora. Cada resposta é salva
   na hora. O agente para no limite de consultas, com 5 falhas seguidas ou com
   Ctrl+C, e publica o que já veio.

   **Ficha de solução:** nas perguntas de rejeição, o agente pede também a
   resposta em campos fixos, num bloco JSON no fim (`ficha.py`). O bloco sai
   do texto, e a ficha é conferida contra o catálogo do CAVOK
   (`supabase/functions/_shared/cavok_campos.json`): o menu precisa ser de uma
   tela que vale para o documento, e há causa, passos, reenvio
   (`mesmo_numero`, `novo_numero` ou `nao_reenviar`) e fonte. A ficha boa vai
   no item, em `ficha`; a ruim é descartada, e o texto continua valendo.
   Campo que o catálogo não liga à tela não descarta a ficha: fica em
   `ficha_avisos`, como lista do que falta no catálogo. A importação grava a
   ficha na resolução (coluna `ficha`), e o chat, quando a resolução aprovada
   tem ficha, monta o laudo por ela: causa, pergunta antes de corrigir,
   passos, campos a conferir em cada tela, "se não resolver", reenvio e a
   resposta completa recolhida.

   **Converter as respostas que já existem:** `--converter` não faz perguntas
   novas. Ele manda ao NotebookLM o texto aprovado de cada resposta de
   rejeição sem ficha e pede a ficha só com o que está nele. A importação
   anexa a ficha à resolução (`anexar_ficha`), sem mexer no texto nem no
   status. Texto que não cabe no limite da pergunta do NotebookLM (uns 4.000
   caracteres) fica só como texto. As convertidas ficam em `perguntadas.txt`
   como `ficha:` e não são refeitas.

2. **Publicação:** com `--publicar` o agente faz commit e push sozinho, só se
   o clone estiver no `main`. Sem a opção, faça commit e push à mão.

   **Segunda a sexta:** `bash notebooklm/agendar.sh "Nome do notebook"` põe o
   agente no crontab do seu usuário (sem sudo), às 10h07 e às 15h20, com
   log em `~/.cache/rdfe-notebooklm.log`. Só roda com o computador ligado.
   Para tirar: `bash notebooklm/agendar.sh --remover`.

3. O workflow **Importar respostas do NotebookLM** grava cada item pela RPC
   `registrar_resolucao` como **pendente**, com as fontes marcadas
   "NotebookLM: …". O chat só usa resolução aprovada por um revisor (ou com 2
   votos "Sim"). Para gravar já aprovadas, rode o workflow manualmente com
   "aprovar" marcado.

Segurança: o login do NotebookLM fica só no seu computador e nunca entra no
repositório. A importação usa os secrets `SUPABASE_URL` e
`SUPABASE_SERVICE_ROLE_KEY` do GitHub Actions, os mesmos da prova de qualidade.
