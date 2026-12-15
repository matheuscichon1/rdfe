# Buscador local

Mecanismo de busca na web que roda inteiro na sua máquina: rastreia páginas a partir de URLs iniciais, extrai o texto limpo, guarda num SQLite com índice invertido (FTS5) e responde buscas ranqueadas por BM25. Não usa nenhuma chave de API nem IA.

## Estrutura

```
buscador/
├── config.py          parâmetros (seeds, escopo, delays, concorrência, re-rastreamento)
├── db.py              schema SQLite, conexão (WAL) e operações da fila
├── indexer.py         normalização de URL, extração de texto, deduplicação e gravação no FTS5
├── crawler.py         worker assíncrono contínuo (python crawler.py)
├── exportar.py        gera docs/buscador/indice.json para o GitHub Pages
├── api.py             FastAPI: /search, /status e a página de busca em / (docs/buscador/index.html)
├── requirements.txt
├── tests/
│   └── test_buscador.py   testes ponta a ponta contra um site falso local
└── data/              criado na primeira execução (buscador.db)
```

## Instalação

Python 3.11 ou mais novo. O SQLite embutido no Python já vem com FTS5 nas distribuições oficiais; para conferir:

```bash
python3 -c "import sqlite3; sqlite3.connect(':memory:').execute('create virtual table t using fts5(x)'); print('FTS5 ok')"
```

```bash
cd buscador
```

```bash
python3 -m venv .venv
```

```bash
source .venv/bin/activate
```

No Windows: `.venv\Scripts\activate`.

```bash
pip install -r requirements.txt
```

## Como rodar

O crawler e a API são processos separados que compartilham o mesmo arquivo `data/buscador.db`. O modo WAL do SQLite deixa a API ler enquanto o crawler escreve. Abra dois terminais na pasta `buscador`, com o ambiente virtual ativo.

Terminal 1, o crawler (roda até você parar com Ctrl+C):

```bash
python crawler.py
```

Terminal 2, a API e a página de busca:

```bash
uvicorn api:app --port 8000
```

Abra http://127.0.0.1:8000 no navegador.

Para rodar os dois num terminal só (Linux e macOS):

```bash
python crawler.py & uvicorn api:app --port 8000; kill %1
```

### Comandos úteis do crawler

Adicionar seeds e continuar de onde parou:

```bash
python crawler.py --seed https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm --seed https://portal.fazenda.sp.gov.br/
```

Rodar só 50 páginas (bom para testar):

```bash
python crawler.py --max-pages 50
```

Parar quando não houver nada pronto na fila, em vez de esperar o próximo re-rastreamento:

```bash
python crawler.py --until-idle
```

### Configuração

Os valores padrão estão em `config.py`. Qualquer um pode ser trocado por variável de ambiente com o prefixo `BUSCADOR_`, sem editar o código:

| Variável | Padrão | O que faz |
|---|---|---|
| `BUSCADOR_SEEDS` | LC 87/1996 e LC 214/2025 (Planalto), legislação do CONFAZ, orientação tributária da Receita, Portal da NF-e, portal DF-e da SVRS | URLs iniciais, separadas por vírgula |
| `BUSCADOR_ALLOWED_DOMAINS` | os domínios das seeds | só segue links destes domínios e subdomínios; vazio = qualquer domínio |
| `BUSCADOR_EXCLUDE_PATTERNS` | busca interna, login, carrinho… | expressões regulares de URLs que nunca entram na fila |
| `BUSCADOR_MAX_DEPTH` | `3` | profundidade máxima a partir de uma seed |
| `BUSCADOR_CONCURRENCY` | `8` | requisições simultâneas (sempre em hosts diferentes) |
| `BUSCADOR_PER_HOST_DELAY` | `2.0` | segundos entre requisições ao mesmo host (o Crawl-delay do robots.txt vale se for maior) |
| `BUSCADOR_RECRAWL_AFTER` | `604800` | segundos até uma página visitada voltar para a fila (7 dias) |
| `BUSCADOR_USER_AGENT` | `BuscadorLocalBot/1.0 (+https://example.com/bot…)` | troque a URL pela sua página de contato |
| `BUSCADOR_DB_PATH` | `data/buscador.db` | arquivo do banco |

Exemplo, para indexar só as leis complementares do Planalto com 4 conexões:

```bash
BUSCADOR_SEEDS=https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp87.htm BUSCADOR_ALLOWED_DOMAINS=planalto.gov.br BUSCADOR_CONCURRENCY=4 python crawler.py
```

## Ligar ao Revisor automático

O botão "Buscar na web" do modo Perguntar do revisor automático pode usar este buscador em vez da busca com IA. Não precisa de chave nem tem cota.

1. Publique a API do buscador num endereço que a função `api-v1` do Supabase alcance (um servidor com HTTPS, por exemplo `https://buscador.suaempresa.com.br`). O endereço `127.0.0.1` da sua máquina não serve: a função roda nos servidores do Supabase.
2. No Supabase, em Edge Functions, Secrets, crie `BUSCADOR_URL` com esse endereço.
3. Sem `ANTHROPIC_API_KEY`, o "Buscar na web" passa a usar o buscador. Com as duas configuradas, a IA continua sendo o padrão, e a API aceita `{ "motor": "local" }` em `POST /v1/ask/web` para usar o buscador.

A resposta traz os trechos das páginas, com link. A base legal lista só as normas (lei, LC, decreto, convênio, ajuste SINIEF, NT) que aparecem escritas nos próprios trechos.

## API

`GET /search?q=...&limit=10&offset=0` devolve os resultados ranqueados por BM25, com o título valendo 10 vezes o corpo:

```json
{
  "query": "arrecadação receita",
  "match": "\"arrecadação\" AND \"receita\"",
  "mode": "all",
  "total": 2,
  "took_ms": 0.6,
  "results": [
    {
      "url": "https://www.gov.br/receitafederal/pt-br/assuntos/noticias/arrecadacao-e-cobranca",
      "title_html": "<mark>Arrecadação</mark> e Cobrança — <mark>Receita</mark> Federal",
      "snippet_html": "… a <mark>arrecadação</mark> do mês de outubro …",
      "score": 0.000123
    }
  ]
}
```

Na busca:

- Todos os termos são exigidos. Se nenhum documento tiver todos, a busca é refeita aceitando qualquer termo (`"mode": "any"`).
- `"frase entre aspas"` busca a frase exata, e `pyth*` busca por prefixo.
- Acentos não importam: `indice` acha `índice`.
- O que a pessoa digita nunca é interpretado como operador do FTS5. Cada termo vai entre aspas, então `AND`, `NEAR(`, `-` e `:` não quebram a consulta.
- `title_html` e `snippet_html` já vêm com o HTML escapado, e só a tag `<mark>` é inserida.

`GET /status` mostra quantos documentos estão indexados, o tamanho da fila por situação, os resultados das visitas na última hora e o tamanho do banco.

## Como funciona

**Fila persistente.** A tabela `frontier` é ao mesmo tempo a fila e o histórico. Cada URL passa pelos estados `queued`, `in_progress`, `done`, `skipped` (robots.txt, não-HTML, 410) e `failed` (erros demais). Se o crawler cair no meio, as URLs que estavam em `in_progress` voltam para `queued` na próxima execução. Com Ctrl+C, ele termina as requisições em curso e devolve o resto à fila.

**Re-rastreamento.** Uma página visitada fica em `done` com `next_fetch_at = agora + RECRAWL_AFTER`. Quando esse horário chega, ela volta para a fila. A nova visita usa GET condicional (`If-None-Match` e `If-Modified-Since`), então uma página que não mudou responde 304 e não é baixada de novo. Uma página que passou a dar 404 ou 410 sai do índice.

**Deduplicação.** O documento é identificado pelo SHA-256 do texto limpo, com espaços e maiúsculas normalizados. Uma URL com o mesmo conteúdo de outra não vira um segundo documento. Além disso, as URLs são normalizadas antes de entrar na fila: sem `#fragmento`, sem `utm_*`, `fbclid` e parecidos, com a query ordenada e o host em minúsculas. O `<link rel="canonical">` da página também é respeitado.

**Cortesia (politeness).**

- O `robots.txt` de cada host é lido com `urllib.robotparser` e fica em cache por 24 horas no banco.
- Seguindo a RFC 9309, um robots.txt com 4xx libera tudo, e um com 5xx ou erro de rede bloqueia o host por 1 hora.
- O `Crawl-delay` é respeitado, com teto configurável.
- A fila nunca entrega duas URLs do mesmo host ao mesmo tempo, e o intervalo mínimo entre requisições ao mesmo host vale até entre execuções, porque fica gravado em `hosts.next_allowed_at`.
- Respostas 429 e 503 com `Retry-After` pausam o host inteiro.
- Erros transitórios têm recuo exponencial, até `MAX_ATTEMPTS` tentativas.
- Redirecionamentos não são seguidos automaticamente: o destino entra na fila e passa pelo robots.txt e pelo escopo quando chegar a vez dele.
- Páginas com `<meta name="robots" content="noindex">` não são indexadas, e `nofollow` não tem os links seguidos.
- Arquivos que não são HTML são descartados pela extensão antes de qualquer requisição, ou pelo `Content-Type` sem baixar o corpo. O corpo de uma página é limitado a 3 MB.

**Extração.** O trafilatura tira menu, rodapé e anúncios. Quando ele devolve pouco texto (páginas-índice), entra o BeautifulSoup sem `script`, `style`, `nav`, `header`, `footer` e `aside`. O charset vem do cabeçalho HTTP, depois do `<meta charset>`, depois UTF-8.

**Índice.** `docs_fts` é uma tabela FTS5 com `content='documents'`: o texto fica só uma vez no banco, e gatilhos mantêm o índice em sincronia a cada inserção, atualização e exclusão. O tokenizador `unicode61 remove_diacritics 2` ignora acentos. A ordenação usa `bm25(docs_fts, 10.0, 1.0)`, e os trechos vêm de `snippet()`.

## Schema

O schema completo, comentado, está em `db.py` (constante `SCHEMA`). Resumo:

| Tabela | Papel |
|---|---|
| `hosts` | robots.txt em cache, Crawl-delay e próximo horário permitido por host |
| `frontier` | fila e histórico de URLs: estado, profundidade, próxima visita, tentativas, ETag e Last-Modified |
| `fetches` | log de cada requisição: status, tipo, bytes, tempo e resultado (indexed, duplicate, unchanged, robots_blocked…) |
| `documents` | páginas indexadas: URL canônica, título, texto e hash SHA-256 (único) |
| `docs_fts` | tabela virtual FTS5 (title, body) sobre `documents` |

## Testes

```bash
python -m pytest -q tests
```

Os testes sobem um site falso local com robots.txt, página duplicada, redirecionamento, `noindex`, arquivo de texto, PDF, 404, 410 e ETag. Eles conferem robots.txt, intervalo por host, User-Agent, deduplicação, retomada depois de queda, re-rastreamento com 304, remoção de página que sumiu e a API (ranqueamento, frase, prefixo, acentos, consultas maliciosas e HTML escapado). Nada sai para a internet.

## Manutenção

Para compactar o índice depois de muitas atualizações:

```bash
python -c "import db, indexer; c = db.connect('data/buscador.db'); indexer.optimize_index(c)"
```

Para ver o que o crawler fez na última hora:

```bash
curl -s http://127.0.0.1:8000/status
```

Para recomeçar do zero, pare o crawler e apague `data/buscador.db*`.

## Limites conhecidos

- Não executa JavaScript: páginas que montam o conteúdo no navegador (SPAs) aparecem vazias ou curtas.
- Um processo de crawler por banco. Para mais vazão, aumente `CONCURRENCY` em vez de abrir outro processo.
- Não lê `sitemap.xml`. As URLs vêm só dos links.

## Bancada no GitHub Pages

A página de busca fica em `docs/buscador/index.html` e é publicada pelo GitHub Pages em `https://matheuscichon1.github.io/rdfe/buscador/`. Por padrão ela busca no índice publicado (abaixo), sem servidor. Para usar a API da sua máquina, salve `http://localhost:8000` no campo API do painel Telemetria; apagar o campo volta para o índice publicado.

A API já libera o domínio do Pages no CORS. Para liberar outras origens, defina `BUSCADOR_CORS_ORIGINS` (separadas por vírgula) antes de subir o uvicorn.

### Índice publicado (sem servidor)

No Pages, sem endereço de API salvo, a bancada busca direto no navegador sobre `docs/buscador/indice.json`: título e começo do texto de até 4 000 páginas, ranqueados por BM25 (título pesa 10, acentos ignorados, frases e prefixos como na API). Esse arquivo é gerado pelo workflow **Índice do buscador** (`.github/workflows/buscador-indice.yml`), que roda todo dia às 05:23 (BRT), a cada mudança no código do buscador na main e sob demanda em Actions → Índice do buscador → Run workflow. Ele retoma a fila da execução anterior (banco guardado no cache do Actions), visita até 800 páginas, exporta o índice e grava na main; se a main não aceitar push do bot, abre um pull request.

Para gerar o mesmo arquivo a partir do seu banco local:

```bash
python exportar.py
```
