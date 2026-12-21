-- Remove a busca híbrida da 028 (embeddings do Ollama). A IA fica desligada
-- por ora; a busca por palavra (search_passages) segue como antes.
DROP TRIGGER IF EXISTS trg_passages_embedding   ON public.source_passages;
DROP TRIGGER IF EXISTS trg_resolucoes_embedding ON public.resolucoes_conversa;
DROP TRIGGER IF EXISTS trg_duvidas_embedding    ON public.duvidas_fiscais;

DROP FUNCTION IF EXISTS public.buscar_trechos_hibrido(TEXT, TEXT, TEXT, BOOLEAN, INTEGER);
DROP FUNCTION IF EXISTS public.buscar_resolucoes_hibrido(TEXT, TEXT, TEXT, TEXT[], INTEGER);
DROP FUNCTION IF EXISTS public.buscar_resolucoes_negativas(TEXT, TEXT, INTEGER);
DROP FUNCTION IF EXISTS public.pendentes_embedding(TEXT, TEXT, INTEGER);
DROP FUNCTION IF EXISTS public.gravar_embeddings(TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.ler_vetor(TEXT);
DROP FUNCTION IF EXISTS public.limpar_embedding_se_texto_mudou();

DROP INDEX IF EXISTS public.idx_source_passages_embedding;
DROP INDEX IF EXISTS public.idx_resolucoes_embedding;
DROP INDEX IF EXISTS public.idx_duvidas_embedding;

ALTER TABLE public.source_passages     DROP COLUMN IF EXISTS embedding, DROP COLUMN IF EXISTS embedding_modelo;
ALTER TABLE public.resolucoes_conversa DROP COLUMN IF EXISTS embedding, DROP COLUMN IF EXISTS embedding_modelo;
ALTER TABLE public.duvidas_fiscais     DROP COLUMN IF EXISTS embedding, DROP COLUMN IF EXISTS embedding_modelo;
