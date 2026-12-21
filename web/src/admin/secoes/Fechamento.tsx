import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { usePainel } from '../contexto';
import { Nota, Secao } from '../ui';

type ModeloNota = { chave?: string; cStat?: string; ide: { nNF?: string; mod?: string; serie?: string } };
declare global {
  interface Window {
    FiscalCore?: { looksLikeNFeXml(t: string): boolean; modelFromXml(t: string): ModeloNota };
  }
}

// Rastro local das correções feitas no revisor automático (mesma chave do index.html).
function lerRastro(): { chave?: string }[] {
  try {
    const v = JSON.parse(localStorage.getItem('cavok-rastro-correcoes') || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

type Consulta = { entrada?: string; resumo?: { codigos_todos?: string[]; codigos?: string[]; counts?: { ausente?: number; alerta?: number } } };

/* Checklist do mês com base no que a pessoa validou e corrigiu aqui. */
export function Fechamento() {
  const { sb } = usePainel();
  const { carga } = useCarregar(async () => {
    const ini = new Date(); ini.setDate(1); ini.setHours(0, 0, 0, 0);
    const [cons, cors] = await Promise.all([
      ou(sb.from('consultas').select('created_at, entrada, resumo').gte('created_at', ini.toISOString()).limit(1000)),
      sb.from('correcoes').select('chave').gte('created_at', ini.toISOString()).limit(5000),
    ]);
    const corrigidas = new Set(((cors.data ?? []) as { chave?: string }[]).map((r) => r.chave).filter(Boolean));
    lerRastro().forEach((r) => r.chave && corrigidas.add(r.chave));
    const rejeicoes = new Map<string, number>();
    const pendentes = new Map<string, string | undefined>();
    const conferir = new Set<string>();
    const porSerie = new Map<string, Set<number>>();
    const FC = window.FiscalCore;
    ((cons ?? []) as Consulta[]).forEach((c) => {
      const cods = c.resumo?.codigos_todos || c.resumo?.codigos || [];
      cods.forEach((k) => rejeicoes.set(k, (rejeicoes.get(k) || 0) + 1));
      if (!FC || !FC.looksLikeNFeXml(c.entrada || '')) return;
      let m: ModeloNota;
      try { m = FC.modelFromXml(c.entrada!); } catch { return; }
      const k = m.chave;
      const counts = c.resumo?.counts;
      if (k && counts?.ausente && !corrigidas.has(k)) pendentes.set(k, m.ide.nNF);
      if (k && counts?.alerta && ['100', '150'].includes(String(m.cStat || ''))) conferir.add(m.ide.nNF || k);
      const serie = `${m.ide.mod || '55'}-${m.ide.serie || '1'}`;
      if (m.ide.nNF) {
        if (!porSerie.has(serie)) porSerie.set(serie, new Set());
        porSerie.get(serie)!.add(Number(m.ide.nNF));
      }
    });
    const lacunas: string[] = [];
    porSerie.forEach((nums, serie) => {
      const v = [...nums].sort((a, b) => a - b);
      const [mod, ser] = serie.split('-');
      for (let i = 1; i < v.length && lacunas.length < 20; i++) {
        const salto = v[i] - v[i - 1];
        if (salto > 1 && salto <= 50) lacunas.push(`série ${ser} (mod. ${mod}): ${v[i - 1] + 1}${salto > 2 ? ` a ${v[i] - 1}` : ''}`);
      }
    });
    return { pendentes, conferir, lacunas, topRej: [...rejeicoes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5) };
  }, []);

  return (
    <Secao
      titulo="Fechamento do mês"
      intro="Com base no que você validou e corrigiu aqui neste mês. Não substitui a conferência da escrituração."
      carga={carga}
      erro={(m) => `O checklist não carregou: ${m}`}
    >
      {({ pendentes, conferir, lacunas, topRej }) => (
        <VStack gap={3}>
          <VStack gap={3} as="ul" className="admin-lista-limpa">
            <Item ok={!pendentes.size}
              texto={pendentes.size ? `${pendentes.size} nota(s) validadas com pendência e sem correção registrada` : 'nenhuma nota com pendência sem correção registrada'}
              detalhe={pendentes.size ? `Notas ${[...pendentes.values()].slice(0, 15).join(', ')}` : ''} />
            <Item ok={!lacunas.length}
              texto={lacunas.length ? 'números faltando entre as notas validadas: confira se foram emitidos ou se precisam de inutilização' : 'nenhum número faltando entre as notas validadas'}
              detalhe={lacunas.join('; ')} />
            <Item ok={!conferir.size}
              texto={conferir.size ? `${conferir.size} nota(s) autorizadas com ponto de imposto a conferir` : 'nenhuma nota autorizada com imposto a conferir'}
              detalhe={conferir.size ? `Notas ${[...conferir].slice(0, 15).join(', ')}` : ''} />
          </VStack>
          {topRej.length > 0 && (
            <Nota>Rejeições do mês: {topRej.map(([c, n]) => `${c} (${n})`).join(', ')}. As que se repetem merecem correção no cadastro.</Nota>
          )}
        </VStack>
      )}
    </Secao>
  );
}

function Item({ ok, texto, detalhe }: { ok: boolean; texto: string; detalhe: string }) {
  return (
    <HStack as="li" gap={2} align="start">
      <StatusDot variant={ok ? 'success' : 'warning'} label={ok ? 'Em dia' : 'Pendente'} />
      <VStack gap={0.5}>
        <Text><Text weight="semibold">{ok ? 'Em dia' : 'Pendente'}</Text>: {texto}</Text>
        {detalhe && <Text type="supporting" color="secondary">{detalhe}</Text>}
      </VStack>
    </HStack>
  );
}
