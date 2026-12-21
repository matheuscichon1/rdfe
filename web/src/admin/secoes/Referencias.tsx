import { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { docNome, pct } from '../../compartilhado/formato';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Nota, Numeros, Secao, Subtitulo, Tabela, simNao } from '../ui';

type Cob = { doc_type: string; codigos: number; com_campo: number; com_focus: number; com_cavok: number; com_explicacao: number };
type Campo = { doc_type: string; pendentes: number };
type SemResp = { cod: string; consultas: number; tem_explicacao: boolean; tem_cavok: boolean };
type Resolveu = { cod: string; resolveu: number; nao_resolveu: number; tem_explicacao: boolean; tem_cavok: boolean };
type Refs = {
  bases?: { rejeicoes_explicadas?: number; leiaute?: number; regras_nfse?: number };
  cobertura?: Cob[]; campos_focus?: Campo[]; consultados_sem_resposta?: SemResp[]; resolveu_por_codigo?: Resolveu[];
};

// NFC-e e BP-e não são emitidos pelo CAVOK e ficam fora das telas.
const SEM_EMISSAO = new Set(['bpe', 'nfce']);
const emitido = (d: { doc_type: string }) => !SEM_EMISSAO.has(String(d.doc_type).toLowerCase());

export function Referencias() {
  const { sb, dias } = usePainel();
  const { carga, recarregar } = useCarregar(async () => ((await ou(sb.rpc('painel_referencias', { p_dias: dias }))) ?? {}) as Refs, [dias]);
  return (
    <Secao titulo="Bases de referência dos erros" carga={carga} erro={(m) => `Ainda indisponível: ${m}`}>
      {(d) => {
        const b = d.bases ?? {};
        const cob = (d.cobertura ?? []).filter((c) => c.codigos > 0 && emitido(c));
        const campos = (d.campos_focus ?? []).filter(emitido);
        const pend = campos.reduce((a, c) => a + (c.pendentes || 0), 0);
        const p = (k: keyof Cob) => ({ key: k, align: 'end' as const, renderCell: (c: Cob) => pct(Number(c[k]), c.codigos) });
        return (
          <VStack gap={5}>
            <Numeros itens={[
              { rotulo: 'Rejeições explicadas', valor: b.rejeicoes_explicadas ?? 0, detalhe: 'artigos WebMania e Oobj' },
              { rotulo: 'Campos de leiaute', valor: b.leiaute ?? 0, detalhe: 'ID da NT → tag do XML' },
              { rotulo: 'Regras da NFS-e Nacional', valor: b.regras_nfse ?? 0, detalhe: 'códigos E do Anexo VI' },
              { rotulo: 'Campos Focus a revisar', valor: pend, detalhe: campos.map((c) => `${docNome(c.doc_type)} ${c.pendentes}`).join(' · ') },
            ]} />
            {cob.length > 0 && (
              <Tabela dados={cob} id="doc_type" vazio="" colunas={[
                { key: 'doc_type', header: 'Documento', renderCell: (c) => docNome(c.doc_type) },
                { key: 'codigos', header: 'Códigos', align: 'end' },
                { ...p('com_campo'), header: 'Com campo do XML' },
                { ...p('com_focus'), header: 'Com campo Focus' },
                { ...p('com_cavok'), header: 'Com tela do CAVOK' },
                { ...p('com_explicacao'), header: 'Com explicação' },
              ]} />
            )}
            <VStack gap={3}>
              <Subtitulo>Consultadas e ainda sem resposta completa</Subtitulo>
              <Tabela dados={d.consultados_sem_resposta ?? []} id="cod" vazio="Tudo o que foi consultado no período tem explicação e tela do CAVOK." colunas={[
                { key: 'cod', header: 'Rejeição' },
                { key: 'consultas', header: 'Consultas', align: 'end' },
                { key: 'tem_explicacao', header: 'Explicação', renderCell: (l) => simNao(l.tem_explicacao) },
                { key: 'tem_cavok', header: 'Tela do CAVOK', renderCell: (l) => simNao(l.tem_cavok) },
              ]} />
            </VStack>
            <VStack gap={3}>
              <Subtitulo>O diagnóstico resolveu?</Subtitulo>
              <Tabela dados={d.resolveu_por_codigo ?? []} id="cod" vazio='Ninguém respondeu "Isso resolveu?" no período.' colunas={[
                { key: 'cod', header: 'Rejeição' },
                { key: 'resolveu', header: 'Resolveu', align: 'end' },
                { key: 'nao_resolveu', header: 'Não resolveu', align: 'end', renderCell: (l) => (l.nao_resolveu ? <Text weight="semibold">{l.nao_resolveu}</Text> : 0) },
                { key: 'tem_explicacao', header: 'Explicação', renderCell: (l) => (l.tem_explicacao ? 'Sim' : 'Não') },
                { key: 'tem_cavok', header: 'Tela do CAVOK', renderCell: (l) => (l.tem_cavok ? 'Sim' : 'Não') },
              ]} />
            </VStack>
            {pend > 0 && <AprovarFocus campos={campos.filter((c) => c.pendentes)} aoAprovar={recarregar} />}
          </VStack>
        );
      }}
    </Secao>
  );
}

function AprovarFocus({ campos, aoAprovar }: { campos: Campo[]; aoAprovar: () => void }) {
  const { sb } = usePainel();
  const [doc, setDoc] = useState('');
  const [msg, setMsg] = useState('');
  async function aprovar() {
    setMsg('');
    const { data: n, error } = await sb.rpc('aprovar_campos_focus', { p_doc_type: doc || null, p_min_confianca: 0.9 });
    if (error) { setMsg(`Não aprovou: ${error.message}`); return; }
    setMsg(`${n} campos aprovados.`);
    setTimeout(aoAprovar, 1200);
  }
  return (
    <VStack gap={3}>
      <Subtitulo>Aprovar campos da Focus em lote</Subtitulo>
      <Nota>Aprova os campos lidos da documentação da Focus que já têm tag do XML e confiança alta. Campos aprovados deixam de aparecer como "ainda não revisado" no diagnóstico.</Nota>
      <HStack gap={3} align="end" wrap="wrap">
        <Selector
          label="Documento"
          value={doc}
          onChange={(v) => setDoc(v ?? '')}
          options={[{ value: '', label: 'Todos os documentos' }, ...campos.map((c) => ({ value: c.doc_type, label: `${docNome(c.doc_type)} (${c.pendentes})` }))]}
          width={240}
        />
        <Button label="Aprovar com confiança de 90% ou mais" clickAction={aprovar} />
      </HStack>
      {msg && <Text role="status" color="secondary">{msg}</Text>}
    </VStack>
  );
}
