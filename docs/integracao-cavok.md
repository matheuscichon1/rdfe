# Conserto de rejeição dentro do CAVOK

Quando a SEFAZ rejeita uma nota, o CAVOK chama o revisor automático e mostra, na
própria tela de emissão:

- o que a rejeição quer dizer;
- os passos para resolver;
- os campos do CAVOK a mexer, com um botão que leva ao campo;
- com o XML da nota, o valor informado e o esperado de cada item.

O analista não precisa copiar o erro e colar no site. Há dois jeitos de
integrar: o componente pronto (mais rápido) ou a API direto.

Demonstração: `docs/widget/demo.html` (publicada em
`https://matheuscichon1.github.io/rdfe/widget/demo.html`).

## 1. Componente pronto

```html
<script src="https://matheuscichon1.github.io/rdfe/widget/cavok-conserto.js"></script>
<div id="conserto"></div>
<script>
  // Chamar quando o retorno da SEFAZ trouxer rejeição (cStat diferente de 100/150).
  CavokConserto.abrir('#conserto', {
    cStat: retorno.cStat,          // obrigatório, ex.: '528'
    xMotivo: retorno.xMotivo,      // recomendado, a mensagem da SEFAZ
    xml: xmlDaNota,                // opcional: traz os valores informado e esperado
    docType: 'nfe',                // opcional: nfe, nfce, cte, mdfe, nfse...
    aoIrParaCampo: function (campo, tag) {
      // campo.rota: tela do CAVOK (ex.: /cvk/contabil/tabela2/)
      // tag: campo do XML (ex.: pICMS). Abra a tela e foque o campo.
    },
    aoCarregar: function (resposta) {},  // opcional
    aoErro: function (erro) {},          // opcional
  });
</script>
```

Sem `aoIrParaCampo`, o botão "Ir para o campo" abre `campo.rota#tag`.

O componente usa Shadow DOM: o CSS do CAVOK não muda o dele, e o dele não
vaza para a página. A fonte é herdada da página. Se a API não responder, o
componente mostra um aviso e a tela da SEFAZ continua como está.

O botão "Não ajudou" registra a rejeição na fila do que a base não sabe.
O agente analista tributário pesquisa primeiro o topo dessa fila.

## 2. API

`POST https://okgkebsridvnkyhewijk.supabase.co/functions/v1/api-v1/v1/conserto`

Corpo (JSON, até 5 MB):

| Campo | Obrigatório | Descrição |
|---|---|---|
| `cStat` | sim | Código da rejeição (3 ou 4 dígitos). |
| `xMotivo` | não | Mensagem da SEFAZ. Melhora a busca. |
| `xml` | não | XML da nota rejeitada. Para NF-e e NFC-e, traz os valores. |
| `doc_type` | não | `nfe`, `nfce`, `cte`, `mdfe`, `nfse`... Sem ele, vem do XML ou vale NF-e. |
| `ia` | não | `false` desliga a IA e devolve só o resumo da base. |

Resposta:

```json
{
  "codigo": "528",
  "doc_type": "nfe",
  "mensagem": "Rejeição: Valor do ICMS difere do produto BC e Alíquota",
  "o_que_aconteceu": "O valor do ICMS do item não é a base × alíquota...",
  "passos": ["Confira a base do item.", "Confira a alíquota.", "Reenvie a nota."],
  "campos": [{
    "campo": "Alíquota (%)",
    "tela": "tabela2",
    "menu": "Financeiro > Notas fiscais > Configurações > Parametrizações NFe",
    "rota": "/cvk/contabil/tabela2/",
    "grau": "afetado",
    "tags": ["pICMS"],
    "itens": [{ "tag": "pICMS", "rotulo": "Alíquota do ICMS (%)" }],
    "confirmar": false
  }],
  "valores": [{
    "item": 1, "campo": "ICMS do item",
    "mensagem": "Item 1: ICMS de 190,00, mas base 1.000,00 × 18% = 180,00.",
    "informado": 190, "sugerido": 180,
    "como_corrigir": "Confira a alíquota e a base do item na parametrização (Tabela 2).",
    "severidade": "conferir"
  }],
  "xml_erro": null,
  "regra_oficial": { "mensagem": "...", "regra": "..." },
  "origem": "ia"
}
```

- `origem`: `ia` (resposta escrita pela IA só com a base), `base` (resumo
  tirado da base) ou `sem_base` (a base não explica; a rejeição entra na
  fila de pesquisa).
- `grau`: `afetado` quando a regra cita o campo; `possivel` quando só pode
  estar envolvido. Com algum campo `afetado`, os `possivel` não vêm.
- `confirmar: true`: o nome do campo no CAVOK ainda precisa ser conferido.
- `valores`: só com `xml` de NF-e ou NFC-e. `sugerido` é o valor calculado
  pela auditoria; confira antes de usar.

Erros: `400` (corpo inválido, `cStat` ausente), `413` (mais de 5 MB),
`500`/`503` (falha da base). A mensagem vem em `error`.

A chamada é pública, como o Perguntar. A IA tem cota diária; acabada a
cota, a resposta vem com `origem: base`.

## 2.1 Antes de transmitir: `POST /v1/pre-validar`

O CAVOK chama antes de enviar a nota à SEFAZ. Assim a rejeição é evitada, em vez de tratada depois.

```http
POST /functions/v1/api-v1/v1/pre-validar
Content-Type: application/json

{ "xml": "<NFe ...>...</NFe>" }
```

O XML pode estar assinado ou não. Resposta:

| Campo | O que é |
|---|---|
| `pode_transmitir` | `true` se passou em todas as regras conferidas |
| `proxima_rejeicao` | a primeira pendência (código, campo, mensagem, como corrigir), ou `null` |
| `pendencias` / `conferir` | o que impede a transmissão / o que vale conferir |
| `correcoes` | valores que o revisor automático sabe corrigir: `campo`, `item`, `tag`, `de`, `para`, `em_cascata` |
| `passaria_depois_de_corrigir` | se, aplicando `correcoes`, a nota passaria |

No componente: `CavokConserto.preValidar(xml, { alvo: '#painel' })` devolve a mesma resposta e, com `alvo`, mostra o resultado.

Sugestão de fluxo: se `pode_transmitir` for `false`, mostrar as pendências e só liberar o envio depois da correção, ou com uma justificativa registrada pelo usuário.

A pré-validação confere as regras de negócio que o revisor automático conhece. Ela não confere o schema nem a assinatura, e não substitui a validação da SEFAZ. A estrutura do XML (schema oficial) pode ser conferida no site, no painel "Corrigir esta nota".

## 3. Atalho sem integração: abrir o revisor automático já preenchido

Enquanto o componente não está na tela de emissão, um botão ou link no CAVOK
pode abrir o revisor automático com a rejeição pronta. Não precisa de login nem de API:

```
https://matheuscichon1.github.io/rdfe/#validar=<texto com encodeURIComponent>
https://matheuscichon1.github.io/rdfe/#perguntar=<pergunta com encodeURIComponent>
```

- `#validar=` aceita a mensagem de rejeição, o JSON ou o XML da nota e roda a
  validação na hora.
- `#perguntar=` abre o modo Perguntar e faz a pergunta (até 2.000 caracteres).
- O texto sai do endereço assim que a página abre e não fica no histórico do
  navegador.

Exemplo em JavaScript:

```js
const url = 'https://matheuscichon1.github.io/rdfe/#validar=' +
  encodeURIComponent(`Rejeição ${cStat}: ${xMotivo}`);
window.open(url, '_blank', 'noopener');
```

## 4. Equipe e uso

- **Convites:** no Painel (admin), seção Equipe. O convite usa o e-mail
  padrão do Supabase, que tem limite baixo por hora; para convidar muita gente
  de uma vez, configure um SMTP próprio em Authentication > Emails. Se o
  e-mail não sair, a pessoa pode criar a conta pelo botão Entrar e o admin
  muda o papel dela na mesma seção.
- **Uso:** o site conta, por dia, quantas vezes cada recurso foi usado (sem o
  texto consultado). Os números aparecem no Painel, em Saúde da base.

## Para o time do CAVOK

1. Carregar `cavok-conserto.js` na tela de emissão (NF-e, NFC-e, CT-e,
   MDF-e).
2. No retorno com rejeição, chamar `CavokConserto.abrir` com `cStat`,
   `xMotivo` e o XML.
3. Implementar `aoIrParaCampo` para abrir a tela de `campo.rota` e focar o
   campo da `tag`.
