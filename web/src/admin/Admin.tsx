import { useEffect, useState, type ComponentType } from 'react';
import { AppShell } from '@astryxdesign/core/AppShell';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Selector } from '@astryxdesign/core/Selector';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Divider } from '@astryxdesign/core/Divider';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { supabase } from '../compartilhado/config';
import { useSessao } from '../compartilhado/sessao';
import { usePresenca } from '../compartilhado/presenca';
import { TemaApp, useTema } from '../compartilhado/tema';
import { IcoChat, IcoHistorico, IcoLivro, IcoLua, IcoPainel, IcoReforma, IcoSol } from '../compartilhado/icones';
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

export function Admin() {
  const { modo, alternar } = useTema();
  const sb = supabase();
  const estado = useSessao(sb);
  usePresenca(sb, estado.status === 'dentro', 'painel');

  useEffect(() => {
    if (estado.status === 'fora') {
      window.location.replace(`entrar.html?volta=admin.html&motivo=${encodeURIComponent(MOTIVO)}`);
    }
  }, [estado.status]);

  const nav = (
    <SideNav
      header={<SideNavHeading heading="KMM Tecnologia" subheading="Painel da equipe" headingHref="./" icon={<img className="admin-marca" src="marca/kmm-sys-icone.svg" alt="" />} />}
      footer={
        <SideNavItem
          label={modo === 'dark' ? 'Tema claro' : 'Tema escuro'}
          icon={modo === "dark" ? IcoSol : IcoLua}
          onClick={alternar}
        />
      }
    >
      <SideNavSection title="Ferramentas" isHeaderHidden>
        <SideNavItem label="Chat" href="./#ir=chat" icon={IcoChat} />
        <SideNavItem label="Notas Técnicas" href="./#ir=nts" icon={IcoLivro} />
        <SideNavItem label="Reforma" href="./#ir=reforma" icon={IcoReforma} />
        <SideNavItem label="Histórico" href="./#ir=historico" icon={IcoHistorico} />
        <SideNavItem label="Painel" href="admin.html" icon={IcoPainel} isSelected />
      </SideNavSection>
    </SideNav>
  );

  return (
    <TemaApp modo={modo}>
      <AppShell sideNav={nav} contentPadding={6} mobileNav={{ breakpoint: 'md' }}>
        <div className="admin-conteudo">
          {estado.status !== 'dentro' ? (
            <VStack gap={3}><Skeleton height={32} width="40%" /><Skeleton height={120} /></VStack>
          ) : estado.papel === 'leitor' ? (
            <Card padding={6}>
              <VStack gap={3} hAlign="start">
                <Heading level={1}>Sem acesso ao Painel</Heading>
                <Text color="secondary">Sua conta é de leitor. Peça a um admin para mudar o seu papel para revisor ou admin.</Text>
                <Button label="Voltar ao revisor automático" href="./" />
              </VStack>
            </Card>
          ) : (
            <Conteudo ctx={{ sb: sb!, sessao: estado.sessao, email: estado.email, ehAdmin: estado.papel === 'admin', dias: 30 }} papel={estado.papel} />
          )}
        </div>
      </AppShell>
    </TemaApp>
  );
}

function Conteudo({ ctx, papel }: { ctx: Painel; papel: string }) {
  const [aba, setAba] = useState(() => (ctx.ehAdmin && window.location.hash === '#dashboard' ? 'dashboard' : 'painel'));
  const [dias, setDias] = useState(30);
  const [sair, setSair] = useState(false);
  const painel = { ...ctx, dias };

  function trocarAba(v: string) {
    setAba(v);
    history.replaceState(null, '', v === 'dashboard' ? '#dashboard' : window.location.pathname + window.location.search);
  }

  return (
    <PainelCtx.Provider value={painel}>
      <VStack gap={5}>
        <HStack hAlign="between" align="center" wrap="wrap" gap={3}>
          <Heading level={1}>Painel da equipe</Heading>
          <HStack gap={3} align="center" wrap="wrap">
            <Text type="supporting" color="secondary">{ctx.email} ({PAPEIS[papel] ?? papel})</Text>
            <Button label="Voltar ao revisor automático" variant="ghost" href="./" />
            <Button label="Sair" onClick={() => setSair(true)} />
          </HStack>
        </HStack>
        <HStack hAlign="between" align="end" wrap="wrap" gap={3}>
          {ctx.ehAdmin ? (
            <TabList value={aba} onChange={trocarAba} role="tablist">
              <Tab value="painel" label="Painel da equipe" />
              <Tab value="dashboard" label="Dashboard de uso" />
            </TabList>
          ) : <span />}
          <Selector label="Período" value={String(dias)} options={PERIODOS} onChange={(v) => setDias(Number(v) || 30)} width={200} />
        </HStack>
        {aba === 'dashboard' && ctx.ehAdmin ? (
          <Isolar nome="Dashboard"><Dashboard /></Isolar>
        ) : (
          <VStack gap={8}>
            <Text color="secondary">
              Como a equipe está usando o revisor automático: o que mais aparece, o que a base ainda não cobre e quanto do diagnóstico resolve.
              Só revisores e admins veem; Equipe e Correções aparecem só para admin.
            </Text>
            {([
              ['Visão geral', Visao], ['Fila do que a base não sabe', Lacunas], ['Prova de qualidade da IA', Avaliacao],
              ['Qualidade do chat', QualidadeChat], ['Resoluções', Resolucoes], ['Telas sugeridas', Mapeamentos],
              ['Analista tributário', Analista], ['Bases de referência', Referencias], ['Saúde da base', Saude],
              ['Fechamento do mês', Fechamento],
              ...(ctx.ehAdmin ? [['Correções', Correcoes], ['Equipe', Equipe]] : []),
            ] as [string, ComponentType][]).map(([nome, S], i) => (
              <VStack key={nome} gap={8}>
                {i > 0 && <Divider />}
                <Isolar nome={nome}><S /></Isolar>
              </VStack>
            ))}
          </VStack>
        )}
      </VStack>
      <AlertDialog
        isOpen={sair}
        onOpenChange={setSair}
        title="Sair da conta?"
        description="Para voltar ao Painel será preciso entrar de novo."
        actionLabel="Sair"
        cancelLabel="Cancelar"
        onAction={async () => { setSair(false); await ctx.sb.auth.signOut(); }}
      />
    </PainelCtx.Provider>
  );
}
