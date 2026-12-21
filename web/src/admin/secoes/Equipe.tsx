import { useState, type FormEvent } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Text } from '@astryxdesign/core/Text';
import { apiFetch } from '../../compartilhado/api';
import { dataBr } from '../../compartilhado/formato';
import { useCarregar } from '../../compartilhado/useCarregar';
import { PAPEIS, usePainel } from '../contexto';
import { Secao, Tabela } from '../ui';

type Pessoa = { id: string; email?: string; papel: string; confirmado: boolean; ultimo_acesso?: string };
const OPCOES = Object.entries(PAPEIS).map(([value, label]) => ({ value, label }));

export function Equipe() {
  const { sessao, email: eu } = usePainel();
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const { carga, recarregar } = useCarregar(
    async () => (await apiFetch<{ pessoas?: Pessoa[] }>(sessao, '/admin/equipe')).pessoas ?? [],
    [],
  );

  async function mudarPapel(p: Pessoa, papel: string) {
    try {
      await apiFetch(sessao, '/admin/equipe/papel', { method: 'POST', body: JSON.stringify({ id: p.id, papel }) });
      setAviso({ ok: true, texto: `Papel de ${p.email} alterado para ${PAPEIS[papel]}.` });
      recarregar();
    } catch (e) {
      setAviso({ ok: false, texto: (e as Error).message });
    }
  }

  return (
    <Secao
      titulo="Equipe"
      intro="Convide quem vai usar o revisor automático. Leitor consulta e registra histórico; revisor também aprova regras, refaz respostas e vê este Painel; admin gerencia a equipe."
      carga={carga}
      erro={(m) => `A lista não carregou: ${m}`}
    >
      {(pessoas) => (
        <VStack gap={4}>
          <Convite aoConvidar={(texto) => { setAviso({ ok: true, texto }); recarregar(); }} aoFalhar={(texto) => setAviso({ ok: false, texto })} />
          {aviso && <Banner status={aviso.ok ? 'success' : 'error'} title={aviso.texto} isDismissable onDismiss={() => setAviso(null)} />}
          <Tabela
            dados={pessoas}
            id="id"
            vazio="Ninguém na equipe ainda."
            colunas={[
              { key: 'email', header: 'Pessoa' },
              {
                key: 'papel', header: 'Papel', renderCell: (p) => (
                  <Selector
                    label={`Papel de ${p.email ?? ''}`}
                    isLabelHidden
                    size="sm"
                    value={p.papel}
                    options={OPCOES}
                    isDisabled={p.email === eu}
                    disabledMessage="Você não pode mudar o próprio papel"
                    changeAction={(v) => (v ? mudarPapel(p, v) : undefined)}
                  />
                ),
              },
              {
                key: 'confirmado', header: 'Situação', renderCell: (p) => (
                  <HStack gap={2} align="center">
                    <StatusDot variant={p.confirmado ? 'success' : 'neutral'} label={p.confirmado ? 'Ativo' : 'Convite enviado'} />
                    <Text>{p.confirmado ? 'Ativo' : 'Convite enviado'}</Text>
                  </HStack>
                ),
              },
              { key: 'ultimo_acesso', header: 'Último acesso', renderCell: (p) => (p.ultimo_acesso ? dataBr(p.ultimo_acesso) : '–') },
            ]}
          />
        </VStack>
      )}
    </Secao>
  );
}

function Convite({ aoConvidar, aoFalhar }: { aoConvidar: (t: string) => void; aoFalhar: (t: string) => void }) {
  const { sessao } = usePainel();
  const [email, setEmail] = useState('');
  const [papel, setPapel] = useState('leitor');
  const [enviando, setEnviando] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    const alvo = email.trim();
    if (!alvo) return;
    setEnviando(true);
    try {
      const res = await apiFetch<{ ja_existia?: boolean; papel?: string }>(sessao, '/admin/equipe/convite', {
        method: 'POST',
        body: JSON.stringify({ email: alvo, papel, redirect_to: new URL('./', window.location.href).href }),
      });
      setEmail('');
      aoConvidar(res?.ja_existia
        ? `${alvo} já tinha conta: o papel foi atualizado para ${PAPEIS[res.papel ?? papel] ?? res.papel}.`
        : `Convite enviado para ${alvo}. A pessoa recebe um e-mail para criar a senha.`);
    } catch (err) {
      aoFalhar((err as Error).message);
    }
    setEnviando(false);
  }
  return (
    <form onSubmit={enviar}>
      <HStack gap={3} align="end" wrap="wrap">
        <TextInput label="E-mail" type="email" value={email} onChange={setEmail} placeholder="pessoa@empresa.com.br" autoComplete="off" isRequired width={280} />
        <Selector label="Papel" value={papel} onChange={(v) => setPapel(v ?? 'leitor')} options={OPCOES} width={160} />
        <Button type="submit" variant="primary" label="Enviar convite" isLoading={enviando} />
      </HStack>
    </form>
  );
}
