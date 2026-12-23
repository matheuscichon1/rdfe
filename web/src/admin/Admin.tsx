import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { SideNav, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { VStack } from '@astryxdesign/core/Stack';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Selector } from '@astryxdesign/core/Selector';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { supabase } from '../compartilhado/config';
import { useSessao } from '../compartilhado/sessao';
import { usePresenca } from '../compartilhado/presenca';
import { TemaApp, useTema } from '../compartilhado/tema';
import { Topo } from '../compartilhado/Topo';
import { PAPEIS, PainelCtx, type Painel } from './contexto';
import { Isolar } from './ui';
import { Visao } from './secoes/Visao';
import { Lacunas } from './secoes/Lacunas';
import { Avaliacao } from './secoes/Avaliacao';
import { QualidadeChat } from './secoes/QualidadeChat';
import { Resolucoes } from './secoes/Resolucoes';
import { Mapeamentos } from './secoes/Mapeamentos';
import { Analista } from './secoes/Analista';
import { Referencias } from './secoes/Referencias';
import { Saude } from './secoes/Saude';
import { Fechamento } from './secoes/Fechamento';
import { Correcoes } from './secoes/Correcoes';
import { Equipe } from './secoes/Equipe';
import { Dashboard } from './secoes/Dashboard';

const PERIODOS = [
  { value: '7', label: 'Últimos 7 dias' },
  { value: '30', label: 'Últimos 30 dias' },
  { value: '90', label: 'Últimos 90 dias' },
  { value: '365', label: 'Último ano' },
];
const MOTIVO = 'Entre com uma conta de revisor ou admin para abrir o Painel.';


type Pagina = { id: string; nome: string; S: ComponentType; bancada?: boolean; periodo?: boolean; soAdmin?: boolean };
const GRUPOS: { nome: string; paginas: Pagina[] }[] = [
  {
    nome: 'Uso', paginas: [
      { id: 'visao', nome: 'Visão geral', S: Visao, periodo: true },
      { id: 'dashboard', nome: 'Dashboard de uso', S: Dashboard, periodo: true, soAdmin: true },
      { id: 'correcoes', nome: 'Correções de notas', S: Correcoes, soAdmin: true },
    ],
  },
  {
    nome: 'Revisão', paginas: [
      { id: 'resolucoes', nome: 'Resoluções', S: Resolucoes, bancada: true },
      { id: 'telas', nome: 'Telas sugeridas', S: Mapeamentos, bancada: true },
      { id: 'analista', nome: 'Analista tributário', S: Analista, bancada: true },
      { id: 'lacunas', nome: 'Lacunas da base', S: Lacunas },
    ],
  },
  {
    nome: 'Qualidade', paginas: [
      { id: 'prova', nome: 'Prova da IA', S: Avaliacao },
      { id: 'chat', nome: 'Qualidade do chat', S: QualidadeChat },
    ],
  },
  {
    nome: 'Base e equipe', paginas: [
      { id: 'referencias', nome: 'Bases de referência', S: Referencias, periodo: true },
      { id: 'saude', nome: 'Saúde da base', S: Saude },
      { id: 'fechamento', nome: 'Fechamento do mês', S: Fechamento },
      { id: 'equipe', nome: 'Equipe', S: Equipe, soAdmin: true },
    ],
  },
];

export function Admin() {
  const { modo, alternar } = useTema();
  const sb = supabase();
  const estado = useSessao(sb);
  const [sair, setSair] = useState(false);
  usePresenca(sb, estado.status === 'dentro', 'painel');

  useEffect(() => {
    if (estado.status === 'fora') {
      window.location.replace(`entrar.html?volta=admin.html&motivo=${encodeURIComponent(MOTIVO)}`);
    }
  }, [estado.status]);

  const dentro = estado.status === 'dentro';
  return (
    <TemaApp modo={modo}>
      <div className="painel">
        <Topo modo={modo} alternar={alternar}
          conta={dentro ? `${estado.email} (${PAPEIS[estado.papel] ?? estado.papel})` : undefined}
          sair={dentro ? () => setSair(true) : undefined} />
        {!dentro ? (
          <main className="painel-pagina"><VStack gap={3}><Skeleton height={32} width="40%" /><Skeleton height={120} /></VStack></main>
        ) : estado.papel === 'leitor' ? (
          <main className="painel-pagina">
            <Card padding={6}>
              <VStack gap={3} hAlign="start">
                <Heading level={1}>Sem acesso ao Painel</Heading>
                <Text color="secondary">Sua conta é de leitor. Peça a um admin para mudar o seu papel para revisor ou admin.</Text>
                <Button label="Voltar ao revisor automático" href="./" />
              </VStack>
            </Card>
          </main>
        ) : (
          <Conteudo ctx={{ sb: sb!, sessao: estado.sessao, email: estado.email, ehAdmin: estado.papel === 'admin', dias: 30 }} />
        )}
      </div>
      <AlertDialog
        isOpen={sair}
        onOpenChange={setSair}
        title="Sair da conta?"
        description="Para voltar ao Painel será preciso entrar de novo."
        actionLabel="Sair"
        cancelLabel="Cancelar"
        onAction={async () => { setSair(false); await sb?.auth.signOut(); }}
      />
    </TemaApp>
  );
}

const lerHash = () => window.location.hash.slice(1);

function Conteudo({ ctx }: { ctx: Painel }) {
  const hash = useSyncExternalStore(
    (avisar) => { window.addEventListener('hashchange', avisar); return () => window.removeEventListener('hashchange', avisar); },
    lerHash,
  );
  const [dias, setDias] = useState(30);
  const grupos = GRUPOS.map((g) => ({ ...g, paginas: g.paginas.filter((p) => !p.soAdmin || ctx.ehAdmin) }));
  const todas = grupos.flatMap((g) => g.paginas);
  const atual = todas.find((p) => p.id === hash) ?? todas[0];

  return (
    <PainelCtx.Provider value={{ ...ctx, dias }}>
      <div className="painel-corpo">
        <div className="painel-secoes">
          <SideNav>
            {grupos.map((g) => (
              <SideNavSection key={g.nome} title={g.nome}>
                {g.paginas.map((p) => <SideNavItem key={p.id} label={p.nome} href={`#${p.id}`} isSelected={p.id === atual.id} />)}
              </SideNavSection>
            ))}
          </SideNav>
        </div>
        <div className="painel-secoes-celular">
          <Selector label="Seção do Painel" isLabelHidden value={atual.id} width="100%"
            options={grupos.map((g) => ({ type: 'section' as const, title: g.nome, options: g.paginas.map((p) => ({ value: p.id, label: p.nome })) }))}
            onChange={(v) => { window.location.hash = v; }} />
        </div>
        <main className={atual.bancada ? 'painel-principal' : 'painel-principal painel-pagina'} key={atual.id}>
          <Isolar nome={atual.nome}>
            {atual.periodo && (
              <div className="painel-periodo">
                <Selector label="Período" value={String(dias)} options={PERIODOS} onChange={(v) => setDias(Number(v) || 30)} width={200} />
              </div>
            )}
            <atual.S />
          </Isolar>
        </main>
      </div>
    </PainelCtx.Provider>
  );
}
