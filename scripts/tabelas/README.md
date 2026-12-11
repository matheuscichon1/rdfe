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
