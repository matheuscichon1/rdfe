# Agente do NotebookLM

Usa o seu notebook do NotebookLM para criar perguntas, responder com as fontes
dele e gravar as respostas como resoluções do chat.

1. **No seu computador** (onde o `notebooklm login` foi feito):

   ```bash
   python3 notebooklm/agente.py --notebook "Nome do notebook" --publicar
   ```

   Cada rodada usa no máximo 50 consultas ao NotebookLM (`--max-consultas`),
   o limite diário do plano gratuito, contando as que geram perguntas. Com
   plano pago, aumente `--max-consultas` e a frequência em `agendar.sh`.
   As perguntas (`--total`) se dividem assim:
   - 30 vêm do catálogo de rejeições (`rejeicoes.tsv`: NF-e, CT-e, MDF-e e
     NFS-e, os documentos que o CAVOK emite), na ordem, pulando as já feitas
     (`--rejeicoes`);
   - o resto vem dos temas de `temas.txt` (ICMS, ICMS ST, ICMS desonerado,
     ISS, PIS, COFINS, IBS, CBS, imposto de importação, DUIMP…), começando
     num tema diferente a cada rodada.

   As perguntas feitas ficam em `perguntadas.txt`, e o agente não repete.
   Resposta sem fonte citada é descartada. Se o NotebookLM avisar limite de
   consultas, o agente para e guarda o que já veio.

2. **Publicação:** com `--publicar` o agente faz commit e push sozinho, só se
   o clone estiver no `main`. Sem a opção, faça commit e push à mão.

   **Todo dia:** `bash notebooklm/agendar.sh "Nome do notebook"` põe o
   agente no crontab do seu usuário (sem sudo), às 12h07, com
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

## Rodar no GitHub Actions

O workflow **Agente do NotebookLM** (`.github/workflows/agente-notebooklm.yml`)
roda todo dia às 12h07 e também pode ser disparado à mão. Ele pergunta,
publica as respostas no `main` e importa como resoluções pendentes.

### Configurar (uma vez, no seu computador)

1. No GitHub: **Settings → Environments → New environment** com o nome
   `notebooklm`. Em **Deployment branches and tags**, escolha
   **Selected branches** e adicione só `main`. Se quiser aprovar cada rodada,
   marque **Required reviewers** com o seu usuário.
2. Gere a credencial sem navegador (abre o navegador uma única vez):
   ```bash
   ~/.local/bin/uv tool install --force "notebooklm-py[browser,headless]==0.8.7"
   ~/.local/bin/notebooklm login --master-token --account SEU_EMAIL
   ```
3. Cifre e grave nos secrets (precisa do `gh` logado):
   ```bash
   bash notebooklm/cifrar.sh
   ```
4. Tire o agendamento do seu computador, para não gastar o limite duas vezes:
   ```bash
   bash notebooklm/agendar.sh --remover
   ```

### Barreiras de segurança

1. **Credencial cifrada em dois pedaços.** `cifrar.sh` cifra o
   `master_token.json` com AES-256 (PBKDF2, 600 mil iterações, sal) e grava o
   texto cifrado e a chave em dois secrets diferentes. Um sem o outro não
   serve. O GitHub ainda cifra os secrets por conta própria.
2. **Ambiente protegido.** Os secrets ficam só no ambiente `notebooklm`, que
   só aceita o ramo `main` (e, se você marcar, pede a sua aprovação).
3. **Gatilhos fechados.** Só agenda e disparo manual, só no `main` e só neste
   repositório. Pull request nunca roda este workflow.
4. **Jobs isolados.** O job com a credencial do Google só lê o repositório e
   não tem a chave do Supabase. O job que publica não tem nenhum secret. O
   job que importa tem a chave do Supabase, mas não a do Google.
5. **Credencial de vida curta.** É decifrada numa pasta temporária com
   permissão só do dono, mascarada nos logs e apagada no fim, mesmo se algo
   falhar.
6. **Saída conferida.** `conferir_saida.py` bloqueia a publicação se aparecer
   algo com cara de token, cookie de sessão ou o conteúdo da credencial, ou
   qualquer arquivo fora do esperado. Confere de novo no job que publica.
7. **Dependências fixas.** Ações do GitHub fixadas por commit e a ferramenta
   na versão exata 0.8.7. `CODEOWNERS` marca o agente e os workflows como
   seus; ative em **Settings → Branches** a revisão obrigatória de code owners
   para que ninguém altere esses arquivos sem você.

### Se a credencial vazar

Revogue em myaccount.google.com → **Segurança → Seus dispositivos** (ou
"Apps de terceiros com acesso à conta"), troque a senha, gere uma nova com o
passo 2 e rode `cifrar.sh` de novo.
