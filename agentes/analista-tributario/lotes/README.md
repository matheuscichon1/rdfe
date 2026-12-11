# Lotes verificados

Lotes que já passaram pelo `verificar.py` e ainda precisam ser importados em
algum banco. O agente grava os lotes das rodadas fora do repositório; aqui
ficam só os que foram montados à mão e conferidos antes de existir a tabela
`duvidas_fiscais` em produção.

| Arquivo | Itens | Fontes | Situação |
|---|---|---|---|
| `2026-12-11-inicial.json` | 16 (soluções de consulta da Receita e respostas da SEFAZ-SP) | 47 lidas | Importado em produção em 11/12/2026 (16 novas, todas publicadas) |

Para importar um lote (o verificador baixa as fontes de novo e só grava o que
continuar batendo):

```bash
python3 -I agentes/analista-tributario/verificar.py agentes/analista-tributario/lotes/2026-12-11-inicial.json --importar
```

Itens com todas as fontes em `.gov.br` entram publicados; os demais entram
pendentes e aparecem no Painel para revisão.
