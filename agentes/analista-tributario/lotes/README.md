# Lotes verificados

Lotes que já passaram pelo `verificar.py` e ainda precisam ser importados em
algum banco. O agente grava os lotes das rodadas fora do repositório; aqui
ficam só os que foram montados à mão e conferidos antes de existir a tabela
`duvidas_fiscais` em produção.

| Arquivo | Itens | Fontes | Situação |
|---|---|---|---|
| `2026-12-11-inicial.json` | 16 (soluções de consulta da Receita e respostas da SEFAZ-SP) | 47 lidas | Importado no ambiente local; falta produção (depende da migration 014) |

Para importar depois que a migration 014 estiver em produção (o verificador
baixa as fontes de novo e só grava o que continuar batendo):

```bash
python3 -I agentes/analista-tributario/verificar.py agentes/analista-tributario/lotes/2026-12-11-inicial.json --importar
```

Itens com todas as fontes em `.gov.br` entram publicados; os demais entram
pendentes e aparecem no Painel para revisão.
