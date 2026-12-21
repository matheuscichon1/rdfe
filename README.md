# rdfe — Revisor de documentos fiscais

Revisor automático do CAVOK. A pessoa cola uma rejeição da SEFAZ, o JSON ou o
XML da nota, ou faz uma pergunta. O sistema diz onde corrigir no CAVOK, qual
regra oficial se aplica e responde com base nas Notas Técnicas, nas leis e nas
resoluções já confirmadas.

Documentos atendidos: NF-e, CT-e, CT-e OS, MDF-e e NFS-e. NFC-e e BP-e não são
emitidos pelo CAVOK e ficam fora das telas.

Site: `https://matheuscichon1.github.io/rdfe/` (GitHub Pages, pasta `docs/`).

## Como funciona

| Parte | Onde | O que faz |
|---|---|---|
| Chat | `docs/index.html` | Campo único: detecta se o texto é rejeição, JSON, XML ou pergunta. Responde primeiro; laudo, bases e demonstrações ficam recolhidos. Conversas ficam na conta da pessoa. |
| Painel | `docs/admin.html` | Cobertura por documento, métricas do chat, resoluções aprendidas, equipe e saúde da base. Só admin. |
| API | `supabase/functions/api-v1` | `/v1/validate`, `/v1/ask`, `/v1/pre-validar` e rotas de admin. Ver `docs/integracao-cavok.md`. |
| Banco | Supabase (`supabase/migrations`) | Catálogo de rejeições, trechos das NTs e leis, cruzamento com o CAVOK, dúvidas respondidas, resoluções do chat. |
| Buscador | `buscador/` | Rastreia páginas oficiais e gera `docs/data/buscador.json`, usado pelo chat. |
| Agente analista | `agentes/analista-tributario` | Lê as fontes e grava respostas na base. Roda toda noite neste chat. |

### Do erro ao campo do CAVOK

O cruzamento liga cada rejeição ao campo da tela do CAVOK:

1. `rejection_code_catalog`: a regra oficial e a tag do XML.
2. Campo da Focus NFe (`campos.focusnfe.com.br`) para a tag.
3. Campo e tela do CAVOK: `docs/data/cavok-campos.json`.
4. Tags conferidas à mão: `docs/data/cavok-tags-verificadas.json`. Diz o
   campo, se o CAVOK não usa a tag, ou explica a tag.

O script `supabase/scripts/sync-fontes-referencia.ts` monta tudo e grava a
tabela `rejeicao_cruzamento`. O laudo mostra o resultado em "Onde corrigir".
Quando falta o campo, o chat pergunta em qual tela o erro aparece e guarda a
resposta confirmada.

### A IA do chat

A IA responde só com o material da base (RAG) e cita as fontes. O provedor vem
dos secrets da função `api-v1` no Supabase:

- Compatível com a OpenAI (Ollama, Gemini, Groq): `IA_API_URL`,
  `IA_MODELO` (lista separada por vírgula) e `IA_API_KEY` (opcional só para
  Ollama próprio). Tem prioridade quando URL e modelo existem.
- Anthropic direta: `ANTHROPIC_API_KEY`.

#### Ollama (gratuito)

O Ollama fala o formato da OpenAI em `/v1`, então entra pelo mesmo caminho.
Duas formas sem custo:

- **Ollama Cloud (plano gratuito)**: crie uma chave em ollama.com e defina
  `IA_API_URL=https://ollama.com/v1`, `IA_API_KEY=<chave>` e
  `IA_MODELO=gpt-oss:20b` (ou outro modelo da nuvem; vale lista com vírgula).
- **Servidor próprio** (VM gratuita, ex.: Oracle Cloud Always Free): rode
  `ollama serve` com `OLLAMA_HOST=0.0.0.0`, baixe o modelo (`ollama pull
  qwen2.5:7b`) e defina `IA_API_URL=https://<seu-host>/v1` e `IA_MODELO`.
  `IA_API_KEY` é opcional: sem ela o pedido vai sem `Authorization` (proteja o
  endereço com um proxy que exija a chave, se puser uma). A Edge Function não
  alcança `localhost`, o servidor precisa ser público.
- `IA_TIMEOUT_MS` (opcional, 5000–300000, padrão 60000): aumente se o modelo
  roda em CPU e demora a responder.

```bash
supabase secrets set IA_API_URL=https://ollama.com/v1 IA_API_KEY=... IA_MODELO=gpt-oss:20b
```

Sem IA (sem chave ou sem cota), o chat ainda mostra catálogo, trechos e
"Onde corrigir", mas sem o texto do Copiloto.

### Busca híbrida com Ollama (opcional)

Com o Ollama configurado, o `/v1/ask` cruza a base e a IA em quatro etapas.
Cada etapa tem prazo curto e, se falhar, o chat segue com a busca por palavra.

1. **Reescrita**: o modelo auxiliar extrai documento, tags e sinônimos da
   pergunta, que entram na busca. Código de rejeição só vale se a pessoa o
   escreveu.
2. **Busca híbrida**: embedding da pergunta (`bge-m3`, 1024 dimensões) mais
   tsvector, juntados por RRF em `buscar_trechos_hibrido` e
   `buscar_resolucoes_hibrido` (migration 028).
3. **Reranking**: o modelo dá nota de 0 a 3 a cada trecho. Os trechos com nota
   0 saem antes do prompt.
4. **Verificação**: depois da resposta, cada afirmação é conferida contra o
   material. Se a maioria não tiver fonte, a resposta vira "parcial" e a
   pergunta entra na fila de lacunas. A resposta traz `verificacao` e `busca`.

Respostas que a equipe reprovou e que se parecem com a pergunta entram no
prompt como "NÃO REPETIR". Resoluções aprovadas ganham peso no ranking.

Secrets da função `api-v1` (`supabase secrets set ...`, nunca no código ou no git):

| Secret | O que é |
|---|---|
| `OLLAMA_URL` | Endereço do proxy na frente do Ollama. Precisa ser `https://`; `http://` só vale para localhost. |
| `OLLAMA_TOKEN` | Token que o proxy exige (`Authorization: Bearer`). O Ollama não tem autenticação própria: não o exponha sem proxy. |
| `OLLAMA_EMBED_MODELO` | Padrão `bge-m3`. Precisa gerar vetores de 1024 dimensões. |
| `OLLAMA_MODELO_AUX` | Modelo das etapas 1, 3 e 4. Padrão `qwen2.5:7b-instruct`. |

Os embeddings da base são gerados pelo workflow "Gerar embeddings da base"
(01:59), que chama `/v1/admin/embeddings` com a chave de serviço. Trocar o
modelo de embedding refaz tudo, e texto alterado volta para a fila.

## Rotinas automáticas (horário de Brasília)

| Hora | Workflow | O que faz |
|---|---|---|
| 00:17 | Sincronizar Notas Técnicas | Baixa NTs novas e grava os trechos. |
| 00:53 | Sincronizar bases de referência | Refaz o cruzamento rejeição → CAVOK. |
| 01:29 | Raspar legislação | Leis e decretos, com prioridade da reforma. |
| 01:59 | Gerar embeddings da base | Embeddings (Ollama) dos trechos, resoluções e dúvidas novos. |
| 02:37 | Prova de qualidade da IA | Testa o chat com perguntas e conversas. |
| 03:00 | Rodada noturna (neste chat) | O agente cobre 30 rejeições sem resposta e a fila de lacunas. |
| 03:17 | Auditoria | Testa a produção com uma conta de teste. |
| 05:23 | Índice do buscador | Rastreia e publica o índice. |
| seg 06:41 | Atualizar tabelas NCM e CEST | |

Os workflows de coleta também rodam por `workflow_dispatch`.

## Desenvolvimento

```bash
node --test tests/frontend/*.test.js
```

```bash
node --test tests/e2e/auditoria.test.mjs
```

```bash
cd supabase/functions && deno test -A _shared/ api-v1/
```

```bash
cd agentes/analista-tributario && python3 -m pytest -q test_verificar.py
```

O CI (`testes.yml` e `auditoria.yml`) roda nos PRs. O merge na `main` publica
o site no Pages. Migrations e a função `api-v1` são aplicadas no Supabase à
parte, com o comando abaixo:

```bash
npx supabase functions deploy api-v1 --project-ref okgkebsridvnkyhewijk --no-verify-jwt --use-api
```

## Mais documentos

- `docs/integracao-cavok.md`: API, atalhos `#validar=` e `#perguntar=`, componente para o CAVOK.
- `agentes/analista-tributario/INSTRUCOES.md`: regras do agente e da rodada noturna.
- `buscador/README.md`: crawler e índice.
- `supabase/scripts/README.md`: scripts de coleta.
- `MIGRATION_PLAN.md`: migração antiga do catálogo do navegador para o Supabase.

## Frontend em React + Astryx (`web/`)

As telas estão migrando para React 19 com o design system Astryx
(`@astryxdesign/core`, tema `neutral`, textos em pt-BR). O código fica em
`web/`; o build grava o HTML em `docs/` e os bundles em `docs/app/`, que o
GitHub Pages publica como antes.

```bash
cd web && npm install && npm run build
```

Depois de mudar algo em `web/`, rode o build e faça commit também do que mudou
em `docs/`. Já migradas: `entrar.html` e `admin.html`. O chat (`index.html`) migra por partes: a 1ª etapa (paleta de comandos, detecção do texto colado, começo rápido, atalhos e conferência do laudo), a 2ª (lista do Histórico, abas e filtros da Base normativa), a 3ª (painel da Reforma: cClassTrib, simulador e calendário), a 4ª (botões do compositor) e, da 5ª (respostas, uma por vez), o laudo da rejeição, a resposta de Perguntar às normas, a busca na web, o retorno da SEFAZ, o lote de arquivos, a auditoria do cadastro de produtos e o painel "Corrigir esta nota" já rodam em React + Astryx sobre o código antigo. No painel de correção, a situação da nota vem da própria nota (protocolo e cStat), sem escolha na tela.
