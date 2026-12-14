# Sincronização das Notas Técnicas

`sync-notas-tecnicas.ts` mantém na base normativa as **Notas Técnicas vigentes** dos
portais nacionais:

| Portal | Documentos | O que conta como vigente |
| --- | --- | --- |
| Portal NF-e (`www.nfe.fazenda.gov.br`) | NF-e, NFC-e | seção "Documentos vigentes" da página |
| Portal CT-e (`www.cte.fazenda.gov.br`) | CT-e, CT-e OS, BP-e, GTV-e | última versão de cada NT publicada desde 2020 (o portal lista o histórico inteiro, sem separar) |
| Portal DF-e SVRS (`dfe-portal.svrs.rs.gov.br`) | MDF-e | todas as NTs listadas |
| NFS-e Nacional (`www.gov.br/nfse`, página RTC) | NFS-e | última versão de cada NT SE/CGNFS-e listada |

Só a versão mais recente de cada NT entra. Para cada uma, o script:

1. baixa o PDF e guarda no bucket privado `legal-sources` (`notas-tecnicas/<portal>/...`);
2. cria a fonte em `legal_sources` (tipo `Notas Técnicas`, com número, versão, data e tipos de documento);
3. lê as tabelas de regras de validação e grava em `rejection_code_catalog`
   (ex.: regra UB56-10 → rejeição 1037 "Alíquota da CBS inválida").

NT que sai da lista de vigentes (nova versão, revogação) fica com a fonte e as regras
marcadas como não vigentes; nada é apagado (`legal_sources` é append-only). O site
lista as NTs em **Base Normativa → Notas Técnicas** e abre o PDF por URL assinada
(`/v1/sources/:id/file`).

## Por que Node e não uma Edge Function

O portal da NF-e só aceita TLS 1.2 com suítes CBC (`ECDHE-RSA-AES256-SHA384`), que o
rustls (motor TLS do Deno e das Edge Functions) não implementa. Em Node (OpenSSL) funciona.

Os portais também usam a cadeia nova do Let's Encrypt (intermediário YR2 → "Root YR")
sem enviar o certificado cruzado. `certs/le-root-yr-by-x1.pem` é esse certificado
cruzado, assinado pela ISRG Root X1 (baixado de letsencrypt.org; SHA-256
`07:26:39:D0:B1:40:D5:BF:FA:E1:6A:D9:C3:F6:CC:60:86:04:06:21:F5:1E:E6:1A:6D:46:A8:91:5C:07:CF:76`),
passado em `NODE_EXTRA_CA_CERTS`. A verificação TLS continua ligada.

## Como rodar

```bash
cd supabase/scripts && npm ci
```

```bash
NODE_EXTRA_CA_CERTS=certs/le-root-yr-by-x1.pem node --experimental-strip-types sync-notas-tecnicas.ts --dry-run --limit 3
```

```bash
NODE_EXTRA_CA_CERTS=certs/le-root-yr-by-x1.pem SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<service role key> node --experimental-strip-types sync-notas-tecnicas.ts
```

Opções: `--dry-run` (baixa e extrai sem gravar), `--limit N`, `--only "NT 2025.002"`.
Rodar de novo só baixa NTs novas; a execução agendada fica em
`.github/workflows/sync-notas-tecnicas.yml` (semanal, ou manual em Actions → Run workflow),
com os segredos `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` do repositório.

# Bases de referência dos erros

`sync-fontes-referencia.ts` atualiza as bases que a validação consulta quando acusa
um erro (`GET /v1/referencias` e o bloco "O que as bases de referência dizem" no site):

| Fonte | Tabela | Conteúdo |
| --- | --- | --- |
| WebMania, coleção "Rejeições" (`ajuda.webmania.com.br`) | `rejeicoes_explicadas` | motivo, solução e base normativa de ~400 rejeições |
| Oobj, Base de Conhecimento "Legislação fiscal" (API REST do WordPress em `oobj.com.br/bc`) | `rejeicoes_explicadas` (`fonte = 'oobj'`) | ~740 artigos: causa, regra da SEFAZ, exceções, como resolver e referência; o `robots.txt` libera robôs |
| Portal da Conformidade Fácil, SVRS (`/CFF/ClassificacaoTributaria`) | `cff_classificacao_tributaria` | cClassTrib do IBS/CBS (avisa se o `cclasstrib.json` embutido ficou para trás) |
| Portal da Conformidade Fácil, SVRS (`/CFF/TabelaIndicadoresDosLocaisDeOperacao`) | `cff_locais_operacao` | indicadores do local da operação (cIndOp) |
| Focus NFe, municípios integrados da NFS-e | `nfse_municipios_integrados` | código IBGE, UF e adesão ao ambiente nacional |
| Portal da NF-e: MOC Anexo I (+ NTs já baixadas e pares "tag/id" das regras) | `nt_leiaute_campos` (familia `nfe`) | ID do campo na NT (X04) → tag, grupo pai, tipo, tamanho |
| NFS-e Nacional, planilha Anexo VI mais recente (página RTC no gov.br) | `nt_leiaute_campos` (familia `nfse`) e `rejection_code_catalog` (`doc_type = 'nfse'`) | leiaute da DPS e regras com os códigos E1234 |
| `docs/data/cavok-campos.json` | `cavok_campos_tags` | tela, campo e rota do CAVOK para cada tag |
| Cruzamento (roda por último) | `rejeicao_cruzamento` | rejeição → campo do XML → campo da Focus → tela/campo/rota do CAVOK; também preenche `focus_field_mapping.rejection_codes_relacionados` |

Os campos XML da Focus NFe (NF-e/NFC-e, DPS da NFS-e Nacional, CT-e/CT-e OS e MDF-e)
continuam com a edge function `sync-focus-docs` (`?alvo=nfe|nfse|cte|mdfe|geral`),
que grava propostas em `focus_field_mapping` com status `pending_review`.

A lista de rejeições da TecnoSpeed ficou de fora: o site bloqueia robôs (Cloudflare).

```bash
NODE_EXTRA_CA_CERTS=certs/le-root-yr-by-x1.pem node --experimental-strip-types sync-fontes-referencia.ts --dry-run --only webmania --limit 5
```

Opções: `--dry-run`, `--only <fonte>` (webmania, oobj, svrs_classificacao, svrs_locais,
focus_municipios, leiaute_nfe, nfse_regras, cavok_dicionario, cruzamento), `--except <fontes>` e `--limit N` (artigos WebMania por execução; os novos e os coletados
há mais tempo vêm primeiro). Agendado em `.github/workflows/sync-fontes-referencia.yml`
(terças, ou manual), com os mesmos segredos do repositório; o mesmo workflow chama o
`sync-focus-docs` para cada grupo de campos e, no fim, o cruzamento.
