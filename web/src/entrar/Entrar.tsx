import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Theme } from '@astryxdesign/core/theme';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import { Link } from '@astryxdesign/core/Link';
import { Icon } from '@astryxdesign/core/Icon';
import { useToast } from '@astryxdesign/core/Toast';
import { themes, defaultThemeSlug } from '../astryx-themes';
import { CONFIG, supabase } from '../compartilhado/config';
import { TemaApp, useTema } from '../compartilhado/tema';
import {
  REGRA_SENHA, codigo, destinoVolta, emailOk, senhaForte, traduzir, type ErroAuth,
} from './regras';

type Etapa = 'entrar' | 'recuperar' | 'novaSenha' | 'jaEntrou';
type Modo = 'entrar' | 'criar';
type Aviso = { titulo: string; texto: string; codigo: string } | null;

const params = new URLSearchParams(window.location.search);
const volta = destinoVolta(params.get('volta'));
const motivo = params.get('motivo')?.slice(0, 160) ?? '';
const LOGO_CLARO = CONFIG.logoUrlClaro || 'marca/kmm-sys-logo.svg';
const LOGO_ESCURO = CONFIG.logoUrlEscuro || 'marca/kmm-sys-logo-escuro.svg';

export function Entrar() {
  const { modo: tema, alternar } = useTema();
  return (
    <TemaApp modo={tema}>
      <div className="lg">
        <PainelMarca />
        <main className="lg-form-col">
          <header className="lg-topo">
            <img
              className="lg-logo-mobile"
              src={tema === 'dark' ? LOGO_ESCURO : LOGO_CLARO}
              alt="KMM Tecnologia"
            />
            <Switch label="Tema escuro" value={tema === 'dark'} onChange={alternar} size="sm" labelPosition="start" />
          </header>
          <section className="lg-corpo">
            <Formularios />
          </section>
        </main>
      </div>
    </TemaApp>
  );
}

/* O painel da marca é sempre escuro, em qualquer tema. */
function PainelMarca() {
  const vantagens = [
    { titulo: 'Rejeição explicada', texto: 'Código, campo e como corrigir no CAVOK.' },
    { titulo: 'Consultor de legislação', texto: 'Respostas apoiadas em NTs e legislações.' },
    { titulo: 'Histórico só seu', texto: 'Suas consultas salvas e privadas.' },
  ];
  return (
    <Theme theme={themes[defaultThemeSlug]} mode="dark">
      <aside className="lg-marca" aria-label="Sobre o KMM Tecnologia">
        <a href="./" aria-label="KMM Tecnologia: ir para a tela inicial">
          <img className="lg-marca-logo" src={LOGO_ESCURO} alt="KMM Tecnologia" />
        </a>
        <VStack gap={6}>
          <Heading level={2} type="display-2" textWrap="balance">
            Revisão de DF‑e sem retrabalho.
          </Heading>
          <Text type="large" color="secondary" display="block">
            Valide retornos da SEFAZ, XML e JSON, e pergunte às normas com fonte citada.
          </Text>
          <VStack gap={4} as="ul" className="lg-lista">
            {vantagens.map((v) => (
              <HStack key={v.titulo} gap={3} as="li" align="start">
                <Icon icon="success" color="success" />
                <VStack gap={0.5}>
                  <Text weight="semibold">{v.titulo}</Text>
                  <Text color="secondary" type="supporting">{v.texto}</Text>
                </VStack>
              </HStack>
            ))}
          </VStack>
        </VStack>
        <Text type="supporting" color="secondary">
          © {new Date().getFullYear()} KMM Tecnologia
        </Text>
      </aside>
    </Theme>
  );
}

function Formularios() {
  const showToast = useToast();
  const sb = supabase();
  const [etapa, setEtapa] = useState<Etapa>('entrar');
  const [modo, setModo] = useState<Modo>(params.get('modo') === 'criar' ? 'criar' : 'entrar');
  const [aviso, setAviso] = useState<Aviso>(
    sb ? null : { titulo: 'Login indisponível', texto: 'O servidor de login não está disponível agora. Tente de novo em instantes.', codigo: 'AUTH_503_INDISPONIVEL' },
  );
  const [criada, setCriada] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [jaEmail, setJaEmail] = useState('');

  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [aceite, setAceite] = useState(false);
  const [emailRec, setEmailRec] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [erros, setErros] = useState<{ email?: string; senha?: string; aceite?: string }>({});

  const ir = (e: Etapa) => { setEtapa(e); setAviso(null); };

  useEffect(() => {
    if (params.get('saiu')) showToast({ body: 'Você saiu da conta.' });
  }, [showToast]);

  // Sincroniza com a sessão do Supabase (sistema externo).
  useEffect(() => {
    if (!sb) return;
    let recuperando = false;
    const { data: sub } = sb.auth.onAuthStateChange((evento) => {
      if (evento === 'PASSWORD_RECOVERY') { recuperando = true; setEtapa('novaSenha'); }
    });
    sb.auth.getSession().then(({ data }) => {
      if (recuperando || !data.session) return;
      setJaEmail(data.session.user.email ?? '');
      setEtapa('jaEntrou');
    });
    return () => sub.subscription.unsubscribe();
  }, [sb]);

  const falhar = (err: ErroAuth, titulo: string) =>
    setAviso({ titulo, texto: traduzir(err), codigo: codigo(err) });

  async function enviarEntrar(e: FormEvent) {
    e.preventDefault();
    if (!sb) return;
    const novos: typeof erros = {};
    if (!emailOk(email)) novos.email = email ? 'Confira o formato do e-mail.' : 'Digite o e-mail.';
    if (!senha) novos.senha = 'Digite a senha.';
    else if (modo === 'criar' && !senhaForte(senha)) novos.senha = REGRA_SENHA;
    if (modo === 'criar' && !aceite) novos.aceite = 'Aceite os termos para criar a conta.';
    setErros(novos);
    const n = Object.keys(novos).length;
    if (n) {
      setAviso({
        titulo: 'Revise os campos destacados',
        texto: n === 1 ? 'Um campo precisa de ajuste antes de continuar.' : `${n} campos precisam de ajuste antes de continuar.`,
        codigo: 'AUTH_400_VALIDACAO',
      });
      return;
    }
    setAviso(null);
    setOcupado(true);
    try {
      if (modo === 'entrar') {
        const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: senha });
        if (error) throw error;
        window.location.replace(volta);
        return;
      }
      const { data, error } = await sb.auth.signUp({
        email: email.trim(),
        password: senha,
        options: { emailRedirectTo: new URL('entrar.html', window.location.href).href },
      });
      if (error) throw error;
      if (data.session) { window.location.replace(volta); return; }
      setCriada(email.trim());
      setModo('entrar');
    } catch (err) {
      falhar(err as ErroAuth, modo === 'criar' ? 'Não foi possível criar a conta' : 'Não foi possível entrar');
    }
    setOcupado(false);
  }

  async function enviarRecuperar(e: FormEvent) {
    e.preventDefault();
    if (!sb) return;
    if (!emailOk(emailRec)) {
      setAviso({ titulo: 'Revise o e-mail', texto: 'Digite um e-mail válido.', codigo: 'AUTH_400_VALIDACAO' });
      return;
    }
    setOcupado(true);
    const { error } = await sb.auth.resetPasswordForEmail(emailRec.trim(), {
      redirectTo: new URL('entrar.html', window.location.href).href,
    });
    setOcupado(false);
    if (error) return falhar(error, 'Não foi possível enviar o link');
    showToast({ body: 'Link enviado. Confira a caixa de entrada e o spam.' });
    ir('entrar');
  }

  async function enviarNovaSenha(e: FormEvent) {
    e.preventDefault();
    if (!sb) return;
    if (!senhaForte(novaSenha)) {
      setAviso({ titulo: 'Senha fraca', texto: REGRA_SENHA, codigo: 'AUTH_400_VALIDACAO' });
      return;
    }
    setOcupado(true);
    const { error } = await sb.auth.updateUser({ password: novaSenha });
    setOcupado(false);
    if (error) return falhar(error, 'Não foi possível salvar');
    showToast({ body: 'Senha alterada.' });
    setTimeout(() => window.location.replace(volta), 900);
  }

  async function sair() {
    if (sb) await sb.auth.signOut();
    showToast({ body: 'Você saiu da conta.' });
    ir('entrar');
  }

  const criar = modo === 'criar';

  return (
    <VStack gap={6} width="100%" maxWidth={400}>
      {aviso && (
        <Banner status="error" title={aviso.titulo} description={`${aviso.texto} (código ${aviso.codigo})`} />
      )}

      {etapa === 'entrar' && (
        <form noValidate onSubmit={enviarEntrar}>
          <VStack gap={5}>
            <SegmentedControl
              label="Acesso"
              value={modo}
              layout="fill"
              onChange={(v) => { setModo(v as Modo); setErros({}); setAviso(null); }}
            >
              <SegmentedControlItem value="entrar" label="Entrar" />
              <SegmentedControlItem value="criar" label="Criar conta" />
            </SegmentedControl>
            <VStack gap={1}>
              <Heading level={1}>{criar ? 'Criar sua conta' : 'Bem-vindo de volta'}</Heading>
              <Text color="secondary">
                {criar ? 'Mandamos um link de confirmação para o seu e-mail.' : 'Use o e-mail da sua conta para continuar.'}
              </Text>
            </VStack>
            {motivo && <Banner status="info" title={motivo} />}
            {criada && (
              <Banner
                status="success"
                title="Conta criada"
                description={`Mandamos um link de confirmação para ${criada}. Confirme e depois entre aqui.`}
              />
            )}
            <TextInput
              label="E-mail"
              type="email"
              value={email}
              onChange={(v) => { setEmail(v); if (emailOk(v)) setErros((x) => ({ ...x, email: undefined })); }}
              onBlur={() => setErros((x) => ({ ...x, email: email && !emailOk(email) ? 'Confira o formato do e-mail.' : undefined }))}
              placeholder="voce@empresa.com.br"
              autoComplete="email"
              inputMode="email"
              isRequired
              hasAutoFocus
              size="lg"
              status={erros.email ? { type: 'error', message: erros.email } : undefined}
            />
            <CampoSenha
              label="Senha"
              value={senha}
              onChange={(v) => { setSenha(v); if (v) setErros((x) => ({ ...x, senha: undefined })); }}
              novo={criar}
              erro={erros.senha}
              descricao={criar ? REGRA_SENHA : undefined}
              extra={!criar && (
                <Button
                  label="Esqueci a senha"
                  variant="ghost"
                  size="sm"
                  onClick={() => { setEmailRec(email); ir('recuperar'); }}
                />
              )}
            />
            {criar && (
              <CheckboxInput
                label="Li e aceito os Termos de uso e a Política de cookies e privacidade"
                value={aceite}
                onChange={(v) => { setAceite(v); if (v) setErros((x) => ({ ...x, aceite: undefined })); }}
                isRequired
                status={erros.aceite ? { type: 'error', message: erros.aceite } : undefined}
              />
            )}
            <Button
              type="submit"
              variant="primary"
              size="lg"
              width="100%"
              label={criar ? 'Criar conta' : 'Entrar'}
              isLoading={ocupado}
              isDisabled={!sb}
            />
          </VStack>
        </form>
      )}

      {etapa === 'recuperar' && (
        <form noValidate onSubmit={enviarRecuperar}>
          <VStack gap={5}>
            <VStack gap={1}>
              <Heading level={1}>Recuperar a senha</Heading>
              <Text color="secondary">
                Mandamos um link para o seu e-mail. Abra o link neste navegador para criar a nova senha.
              </Text>
            </VStack>
            <TextInput label="E-mail" type="email" value={emailRec} onChange={setEmailRec} autoComplete="email" isRequired hasAutoFocus size="lg" />
            <Button type="submit" variant="primary" size="lg" width="100%" label="Enviar o link" isLoading={ocupado} />
            <Button variant="ghost" label="Voltar para entrar" onClick={() => ir('entrar')} />
          </VStack>
        </form>
      )}

      {etapa === 'novaSenha' && (
        <form noValidate onSubmit={enviarNovaSenha}>
          <VStack gap={5}>
            <VStack gap={1}>
              <Heading level={1}>Criar nova senha</Heading>
              <Text color="secondary">{REGRA_SENHA}</Text>
            </VStack>
            <CampoSenha label="Nova senha" value={novaSenha} onChange={setNovaSenha} novo />
            <Button type="submit" variant="primary" size="lg" width="100%" label="Salvar a senha" isLoading={ocupado} />
          </VStack>
        </form>
      )}

      {etapa === 'jaEntrou' && (
        <VStack gap={5}>
          <VStack gap={1}>
            <Heading level={1}>Você já entrou</Heading>
            <Text color="secondary">
              Conectado como <Text type="code">{jaEmail}</Text>.
            </Text>
          </VStack>
          <Button variant="primary" size="lg" width="100%" label="Continuar" href={volta} />
          <Button size="lg" width="100%" label="Sair desta conta" clickAction={sair} />
        </VStack>
      )}

      <Text type="supporting" color="secondary" justify="center" display="block">
        <Link href="termos.html">Termos de uso</Link> · <Link href="cookies.html">Cookies e privacidade</Link> ·{' '}
        <Link onClick={() => window.KMM?.cookies?.abrir()}>Preferências de cookies</Link>
      </Text>
    </VStack>
  );
}

/* Campo de senha com mostrar/esconder e aviso de Caps Lock. */
function CampoSenha(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  novo?: boolean;
  erro?: string;
  descricao?: string;
  extra?: ReactNode;
}) {
  const [ver, setVer] = useState(false);
  const [caps, setCaps] = useState(false);
  const status = props.erro
    ? { type: 'error' as const, message: props.erro }
    : caps
      ? { type: 'warning' as const, message: 'Caps Lock ativo' }
      : undefined;
  return (
    <VStack gap={2}>
      <TextInput
        label={props.label}
        type={ver ? 'text' : 'password'}
        value={props.value}
        onChange={props.onChange}
        onKeyDown={(e) => setCaps(e.getModifierState('CapsLock'))}
        onBlur={() => setCaps(false)}
        autoComplete={props.novo ? 'new-password' : 'current-password'}
        description={props.descricao}
        isRequired
        size="lg"
        status={status}
      />
      <HStack hAlign="between" align="center">
        <CheckboxInput label="Mostrar a senha" size="sm" value={ver} onChange={setVer} />
        {props.extra}
      </HStack>
    </VStack>
  );
}
