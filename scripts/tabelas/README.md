# Tabelas oficiais da auditoria do cadastro

`atualizar_ncm_cest.py` baixa e grava em `docs/data/`:

- `ncm.json`: tabela NCM vigente, do download oficial do Portal Único Siscomex
  (link da página "Download NCM" da Receita Federal).
- `cest.json`: CEST e NCM de cada item da lista do RICMS-MG, Anexo XV, Parte 2
  (SEF/MG), que traz o CEST do Convênio ICMS 142/2018. É a lista de MG: cobre
  os segmentos que MG adota na substituição tributária. Um CEST fora dela não
  é conferido contra o NCM, só avisado.

```bash
python3 -I scripts/tabelas/atualizar_ncm_cest.py
```

Rode quando sair uma resolução Gecex que mude a NCM ou um decreto que mude o
Anexo XV, e faça commit dos dois arquivos.

## Alíquota interna por UF (`docs/data/uf.json`)

`python3 -I scripts/tabelas/atualizar_uf.py` lê a alíquota interna geral do
ICMS no regulamento oficial de cada UF listada em `FONTES` e guarda o trecho
literal, a URL e a data. Hoje: MG e SC. As outras UFs não respondem a partir
da nuvem (SP mudou os endereços do RICMS, RS fecha a conexão) e ficam fora:
a validação não confere alíquota delas. Para incluir uma UF, acrescente a
página e o padrão do inciso em `FONTES` e rode o script.

O arquivo também guarda a regra nacional do prazo de cancelamento da NF-e
(24 horas, regra 2P12-14, rejeição 501). A api-v1 usa uma cópia em
`supabase/functions/_shared/uf.json`: depois de mudar, copie e faça deploy.
