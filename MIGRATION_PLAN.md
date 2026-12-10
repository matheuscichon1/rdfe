# Plano de Migração: `localStorage` → Supabase (`legal_sources` + `normative_rules`)

Este documento descreve como migrar o catálogo atualmente salvo no `localStorage` do navegador (`cavok_nt_moc_rules_v1`) para a arquitetura auditável no Supabase, garantindo que **nenhuma regra entre em produção sem revisão humana** (`status = 'pending_review'`).

## 1. Exportar o catálogo atual do navegador
No console do navegador onde o CAVOK `v2` está em uso:

```js
const raw = localStorage.getItem('cavok_normative_catalog_v5') || '[]';
const blob = new Blob([raw], { type: 'application/json' });
const a = document.createElement('a');
a.href = URL.createObjectURL(blob);
a.download = `cavok-export-${new Date().toISOString().slice(0, 10)}.json`;
a.click();
```

## 2. Importar via `POST /v1/rules/ingest`
Para cada item exportado, enviar para `POST /v1/rules/ingest` autenticado com um usuário `revisor` ou `admin`:
- Cria uma entrada append-only em `legal_sources` com `coletado_por = 'manual:<user_id>'` e `status_validacao = 'nao_revisado'`.
- Cria as regras derivadas em `normative_rules` com `status = 'pending_review'` e `created_by = auth.uid()`.

## 3. Revisão e Aprovação
1. O revisor acessa a fila de `pending_review` (ordenada por `confidence_score` ascendente/descendente).
2. Confirma o `trecho_citado` e a `legal_source` vinculada.
3. Chama `POST /v1/rules/:id/approve` (ou `reject`), liberando a regra para leitura pública via RLS (`status = 'approved' AND vigente = true`).
