# Prova de qualidade da IA tributária

50 perguntas com o que a resposta certa precisa conter. Roda todo dia às
02:37 (horário de Brasília) pelo GitHub Actions ("Prova de qualidade da IA"),
e quando alguém troca o modelo: em Actions, "Run workflow" com as listas de
modelos a comparar. O resultado aparece no Painel do revisor automático, em
"Prova de qualidade da IA", e no resumo da execução no GitHub.

## Formato de `perguntas.json`

```json
{
  "id": "rej-1037",
  "pergunta": "Rejeição 1037: Alíquota da CBS inválida",
  "categoria": "rejeicao",
  "doc_type": "nfe",
  "espera": {
    "contem": [["0,9"]],
    "campos": [["pCBS"]],
    "nao_contem": ["corrija a chave de acesso"]
  },
  "lacuna_conhecida": false
}
```

- `contem`: cada grupo é uma lista de alternativas; basta uma aparecer na
  resposta. Comparação sem acento e sem caixa. Para uma palavra curta solta,
  use espaços: `" ie "` não casa com "série".
- `campos`: cada grupo é uma lista de tags ou nomes de campo do CAVOK; basta
  um aparecer nos campos indicados.
- `nao_contem`: frases que a resposta não pode ter (um conselho errado já
  visto, por exemplo).
- `fontes_esperadas` (opcional): pedaços do código ou do título das normas
  que a busca precisa trazer entre os trechos (ex.: `"NT 2024.002"`). Não
  muda a nota; entra no "recall das fontes" do relatório, que mede a busca.
- `lacuna_conhecida`: a base ainda não cobre o tema. Entra na nota geral,
  mas a nota "sem lacunas" a deixa de fora.

Nota da pergunta: checagens certas ÷ total × 10. Resposta vazia vale 0.

O relatório também mostra quantas perguntas usaram a busca híbrida, o
recall das fontes esperadas e a parte das afirmações da IA que o verificador
(Ollama) achou no material.
Sem a IA (cota, falha, recusa do verificador), vale o resumo da base, que é
o que o usuário vê nesse caso.

As perguntas iniciais saíram do catálogo oficial de rejeições e de dúvidas
já testadas. Troque e acrescente perguntas reais da equipe: quanto mais
parecidas com o dia a dia, mais a nota diz.

## Conversas (`conversas.json`)

Casos de vários turnos, rodados junto com `perguntas.json` na rota `ask`.
Cada turno vai para `/v1/ask` com os anteriores em `conversa`, como a tela
faz. Cada turno tem `pergunta` e `espera`, com as mesmas chaves de cima e
mais:

- `cenario`: `triagem` ou `solucao`, o cenário que a resposta deve ter;
- `pergunta_tela`: a triagem pergunta em qual tela do CAVOK o erro aparece.

Do segundo turno em diante, a pergunta de triagem não pode repetir a do
turno anterior. A nota da conversa é a parte de todas as checagens, de
todos os turnos, que passou. Conversas não entram na fila do analista.

## Consultor fiscal

`--rota consultor` faz as mesmas perguntas ao consultor (`POST /v1/consultor`)
e acrescenta as de `perguntas_consultor.json`: com XML (`xml_arquivo`, caminho
a partir desta pasta), com cálculo e as que a base não cobre
(`"nao_sei": true`, que só passa com o erro "Não foi possível encontrar soluções coerentes"; com `"ou_web": true`, uma resposta apoiada em página da web também passa). No consultor, o campo tem de
aparecer no texto, com a tag entre parênteses, e toda resposta que não seja
"não sei" precisa trazer ao menos uma fonte (`"fontes": 2` pede duas).

Com `--gravar`, toda resposta nota 10 do consultor apoiada em página da web
vai para a base de dúvidas como pendente (`importar_duvidas_lote`), e o
analista aprova ou rejeita no Painel. Resposta tirada só das bases internas
já está nelas e não entra de novo. Pergunta com XML também não entra.

Em Actions, "Run workflow" com `rota = consultor`. A rodada do consultor fica
gravada para comparar com a do Perguntar, mas não mexe na fila do analista.
O consultor só deve substituir o Perguntar se tirar nota igual ou maior.

## Rodar à mão

```bash
python3 avaliar.py                                 # produção, como um visitante vê
python3 avaliar.py --apenas rej-778,cbs-2026
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... python3 avaliar.py \
  --modelos "google/gemma-4-31b-it:free" --modelos "deepseek/deepseek-v4.1-flash" --gravar
```

Com a chave de serviço, a prova escolhe o modelo, não usa o cache e não
gasta a cota dos usuários. Sem ela, mede o que um visitante vê hoje (com
cache e cota de visitante) e não pode gravar.

## Ciclo de qualidade

Com `--gravar` e sem `--modelos` (a rodada noturna), cada pergunta com nota
abaixo de 7 entra na fila do que a base não sabe, com o motivo da reprovação
("faltou o campo pCBS", "trouxe o que não devia: corrija a chave de acesso").
O analista tributário pesquisa essa fila primeiro. Quando a pergunta volta a
passar, o contador zera e, se a prova era o único motivo, a lacuna é fechada.
Comparação de modelos (`--modelos`) não mexe na fila.

No Painel, "Refazer resposta" apaga a resposta guardada da IA para aquela
pergunta e pede uma nova, sem esperar os 7 dias do cache. O mesmo botão
aparece para revisores no cartão de cada resposta do Perguntar.
