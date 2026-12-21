import { docNome } from '../../compartilhado/formato';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { ItemRevisao, ListaRevisao } from '../revisao';
import { Secao } from '../ui';

type Sugestao = { codigo: string; doc_type: string; tela: string; resolucoes: number; exemplo?: string };

// A tela que o cliente informou numa resolução vira sugestão. Aprovada,
// o chat passa a usá-la para o código sem perguntar.
export function Mapeamentos() {
  const { sb } = usePainel();
  const { carga, recarregar } = useCarregar(async () => ((await ou(sb.rpc('sugestoes_mapeamento'))) ?? []) as Sugestao[], []);
  async function revisar(m: Sugestao, status: 'aprovado' | 'descartado') {
    const { error } = await sb.rpc('revisar_mapeamento', { p_codigo: m.codigo, p_doc_type: m.doc_type, p_tela: m.tela, p_status: status });
    if (error) return error.message;
    recarregar();
    return null;
  }
  return (
    <Secao
      titulo="Telas sugeridas pelas conversas"
      intro="Quando o cliente diz em qual tela o erro aparece e a conversa resolve, o par rejeição e tela vira sugestão. Aprovada, o chat vai direto a essa tela para o código, sem perguntar."
      carga={carga}
      erro={(m) => `As sugestões não carregaram: ${m}. Elas dependem da migration 027 em produção.`}
    >
      {(lista) => (
        <ListaRevisao
          vazio="Nenhuma sugestão a revisar."
          itens={lista.map((m) => (
            <ItemRevisao
              key={`${m.codigo}-${m.doc_type}-${m.tela}`}
              titulo={`Rejeição ${m.codigo} (${docNome(m.doc_type)}) na tela ${m.tela}`}
              meta={`${Number(m.resolucoes) || 0} ${Number(m.resolucoes) === 1 ? 'resolução' : 'resoluções'}. Exemplo: ${String(m.exemplo ?? '').slice(0, 200)}`}
              acoes={[
                { rotulo: 'Aprovar tela', variante: 'primary', fazer: () => revisar(m, 'aprovado') },
                { rotulo: 'Descartar', fazer: () => revisar(m, 'descartado') },
              ]}
            />
          ))}
        />
      )}
    </Secao>
  );
}
