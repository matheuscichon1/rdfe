import { Text } from '@astryxdesign/core/Text';
import { docNome, plural } from '../../compartilhado/formato';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Bancada, Parte } from '../revisao';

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
    <Bancada
      titulo="Telas sugeridas"
      intro="Quando o cliente diz em qual tela o erro aparece e a conversa resolve, o par rejeição e tela vira sugestão. Aprovada, o chat vai direto a essa tela para o código, sem perguntar."
      carga={carga}
      erro={(m) => `As sugestões não carregaram: ${m}. Elas dependem da migration 027 em produção.`}
      vazio="Nenhuma sugestão a revisar."
      itens={(lista) => lista.map((m) => ({
        id: `${m.codigo}-${m.doc_type}-${m.tela}`,
        titulo: `Rejeição ${m.codigo} na tela ${m.tela}`,
        resumo: `${docNome(m.doc_type)} · ${plural(Number(m.resolucoes) || 0, 'resolução', 'resoluções')}`,
        etiquetas: [{ rotulo: `Rejeição ${m.codigo}`, cor: 'red' as const }, { rotulo: docNome(m.doc_type), cor: 'blue' as const }],
        acoes: [
          { rotulo: 'Descartar', fazer: () => revisar(m, 'descartado') },
          { rotulo: 'Aprovar e ir para a próxima', variante: 'primary' as const, fazer: () => revisar(m, 'aprovado') },
        ],
        corpo: (
          <>
            <Parte titulo="Tela do CAVOK"><Text display="block">{m.tela}</Text></Parte>
            {m.exemplo && <Parte titulo="Exemplo de conversa"><Text display="block">{m.exemplo}</Text></Parte>}
          </>
        ),
      }))}
    />
  );
}
