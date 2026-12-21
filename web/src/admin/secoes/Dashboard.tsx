import { useEffect } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Grid } from '@astryxdesign/core/Grid';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Button } from '@astryxdesign/core/Button';
import { quandoBr } from '../../compartilhado/formato';
import { ou, useCarregar } from '../../compartilhado/useCarregar';
import { PAPEIS, usePainel } from '../contexto';
import { Nota, Numeros, Secao, Subtitulo, Tabela } from '../ui';

type Online = { email?: string; papel?: string; pagina?: string; visto_em?: string };
type Top = { email?: string; papel?: string; consultas?: number; validacoes?: number; perguntas?: number; ultima_atividade?: string };
type Erro = { cod: string; mensagem?: string; tem_regra?: boolean; ocorrencias?: number; usuarios?: number; resolvidas?: number; pendentes?: number; nao_ajudou?: number; ultima_pendente?: string };
type Uso = {
  dias?: number; gerado_em?: string;
  resumo?: { online?: number; usuarios_ativos?: number; usuarios_total?: number; consultas?: number; erros?: number; erros_pendentes?: number };
  online?: Online[]; top_usuarios?: Top[]; erros_comuns?: Erro[]; erros_pendentes?: Erro[];
};

const PAGINAS: Record<string, string> = { revisor: 'Revisor automático', painel: 'Painel' };
const papel = (p?: string) => PAPEIS[p ?? ''] ?? p ?? 'Leitor';

function CelulaErro({ e }: { e: Erro }) {
  const msg = e.mensagem || (e.tem_regra ? '' : 'Sem regra na base');
  return (
    <VStack gap={0.5}>
      <Text weight="semibold">{e.cod}</Text>
      {msg && <Text type="supporting" color="secondary">{msg}</Text>}
    </VStack>
  );
}

/* Só admin vê esta aba; quem barra de fato é dashboard_uso(), que exige is_admin(). */
export function Dashboard() {
  const { sb, dias } = usePainel();
  const { carga, recarregar } = useCarregar(async () => {
    const d = await ou(sb.rpc('dashboard_uso', { p_dias: dias }));
    return (d ?? {}) as Uso;
  }, [dias]);

  // "Online" muda sozinho: atualiza a cada 30 s com a aba visível.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') recarregar(); }, 30000);
    return () => clearInterval(t);
  }, [recarregar]);

  const hora = carga.dado?.gerado_em ? new Date(carga.dado.gerado_em) : new Date();
  return (
    <Secao
      titulo="Dashboard de uso"
      intro="Quem mais usa o KMM Tecnologia, os erros que mais aparecem, os que ainda não foram resolvidos e quem está online agora."
      carga={carga}
      erro={(m) => `O dashboard não carregou: ${m}. Ele depende da migration 024 em produção.`}
      acoes={
        <HStack gap={3} align="center">
          {carga.dado && (
            <Text type="supporting" color="secondary">
              Atualizado {hora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}; o online se atualiza a cada 30 s.
            </Text>
          )}
          <Button label="Atualizar" size="sm" onClick={recarregar} isLoading={carga.status === 'carregando' && !!carga.dado} />
        </HStack>
      }
    >
      {(d) => {
        const r = d.resumo ?? {};
        const top = d.top_usuarios ?? [];
        const maxU = Math.max(1, ...top.map((u) => u.consultas ?? 0));
        return (
          <VStack gap={6}>
            <Numeros className="dash-numeros" itens={[
              { rotulo: 'Online agora', valor: r.online ?? 0, detalhe: 'últimos 5 minutos' },
              { rotulo: 'Pessoas que usaram', valor: r.usuarios_ativos ?? 0, detalhe: `de ${r.usuarios_total ?? 0} com conta` },
              { rotulo: 'Consultas', valor: r.consultas ?? 0, detalhe: `${r.erros ?? 0} erros nas validações` },
              { rotulo: 'Erros pendentes', valor: r.erros_pendentes ?? 0, detalhe: 'sem "resolveu" de quem consultou' },
            ]} />
            <VStack gap={2}>
              <Subtitulo>Usuários online</Subtitulo>
              <Tabela
                dados={(d.online ?? []).map((u, i) => ({ ...u, _i: i }))}
                id="_i"
                vazio="Ninguém online nos últimos 5 minutos."
                colunas={[
                  { key: 'email', header: 'Pessoa', renderCell: (u) => (
                    <HStack gap={2} align="center"><StatusDot variant="success" label="Online" /><Text>{u.email}</Text></HStack>
                  ) },
                  { key: 'papel', header: 'Papel', renderCell: (u) => papel(u.papel) },
                  { key: 'pagina', header: 'Onde', renderCell: (u) => PAGINAS[u.pagina ?? ''] ?? u.pagina ?? 'Consulta' },
                  { key: 'visto_em', header: 'Visto', renderCell: (u) => quandoBr(u.visto_em) },
                ]}
              />
            </VStack>
            <VStack gap={2}>
              <Subtitulo>Quem mais usa</Subtitulo>
              <Tabela
                dados={top.map((u, i) => ({ ...u, _i: i }))}
                id="_i"
                vazio="Ninguém com login consultou no período."
                colunas={[
                  { key: 'email', header: 'Pessoa' },
                  { key: 'papel', header: 'Papel', renderCell: (u) => papel(u.papel) },
                  { key: 'consultas', header: 'Consultas', renderCell: (u) => (
                    <HStack gap={2} align="center">
                      <span className="admin-barra" style={{ inlineSize: `${Math.round((4 * (u.consultas ?? 0)) / maxU)}rem` }} aria-hidden="true" />
                      <Text hasTabularNumbers>{u.consultas ?? 0}</Text>
                    </HStack>
                  ) },
                  { key: 'validacoes', header: 'Validações', align: 'end' },
                  { key: 'perguntas', header: 'Perguntas', align: 'end' },
                  { key: 'ultima_atividade', header: 'Última atividade', renderCell: (u) => quandoBr(u.ultima_atividade) },
                ]}
              />
            </VStack>
            <Grid columns={{ minWidth: 360, repeat: 'fit' }} gap={6}>
              <VStack gap={2}>
                <Subtitulo>Erros mais comuns</Subtitulo>
                <Tabela
                  dados={d.erros_comuns ?? []}
                  id="cod"
                  vazio="Nenhuma rejeição validada no período."
                  colunas={[
                    { key: 'cod', header: 'Rejeição', renderCell: (e) => <CelulaErro e={e} /> },
                    { key: 'ocorrencias', header: 'Vezes', align: 'end' },
                    { key: 'usuarios', header: 'Pessoas', align: 'end' },
                    { key: 'resolvidas', header: 'Resolvidos', renderCell: (e) => `${e.resolvidas ?? 0} de ${e.ocorrencias ?? 0}` },
                  ]}
                />
              </VStack>
              <VStack gap={2}>
                <Subtitulo>Erros pendentes</Subtitulo>
                <Tabela
                  dados={d.erros_pendentes ?? []}
                  id="cod"
                  vazio="Nenhum erro pendente: tudo que foi validado no período foi marcado como resolvido."
                  colunas={[
                    { key: 'cod', header: 'Rejeição', renderCell: (e) => <CelulaErro e={e} /> },
                    { key: 'pendentes', header: 'Pendentes', renderCell: (e) => (
                      <VStack gap={0.5}>
                        <Text hasTabularNumbers>{e.pendentes ?? 0}</Text>
                        {!!e.nao_ajudou && <Text type="supporting" color="secondary">{e.nao_ajudou} não ajudou</Text>}
                      </VStack>
                    ) },
                    { key: 'usuarios', header: 'Pessoas', align: 'end' },
                    { key: 'ultima_pendente', header: 'Última', renderCell: (e) => quandoBr(e.ultima_pendente) },
                  ]}
                />
              </VStack>
            </Grid>
            <Nota>
              Período: últimos {d.dias ?? dias} dias. Um erro fica pendente até quem o consultou marcar "Isso resolveu?" como sim para o mesmo código. Contam só as consultas feitas com login.
            </Nota>
          </VStack>
        );
      }}
    </Secao>
  );
}
