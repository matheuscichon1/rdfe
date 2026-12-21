# Agente do NotebookLM

Usa o seu notebook do NotebookLM para criar perguntas, responder com as fontes
dele e gravar as respostas como resoluções do chat.

1. **No seu computador** (onde o `notebooklm login` foi feito):

   ```bash
   python3 notebooklm/agente.py --notebook "Nome do notebook"
   ```

   Para cada tema de `temas.txt`, o agente pede ao notebook 5 perguntas
   (`--por-tema`), pergunta cada uma e grava `respostas/AAAA-MM-DD-HHMM.json`.
   Resposta sem fonte citada é descartada. Com `--perguntas arquivo.txt` ele
   usa perguntas prontas em vez de gerar.

2. **Commit e push** do arquivo novo para o `main`.

3. O workflow **Importar respostas do NotebookLM** grava cada item pela RPC
   `registrar_resolucao` como **pendente**, com as fontes marcadas
   "NotebookLM: …". O chat só usa resolução aprovada por um revisor (ou com 2
   votos "Sim"). Para gravar já aprovadas, rode o workflow manualmente com
   "aprovar" marcado.

Segurança: o login do NotebookLM fica só no seu computador e nunca entra no
repositório. A importação usa os secrets `SUPABASE_URL` e
`SUPABASE_SERVICE_ROLE_KEY` do GitHub Actions, os mesmos da prova de qualidade.
