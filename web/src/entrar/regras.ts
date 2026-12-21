// Regras do login, separadas da tela para poderem ser testadas sozinhas.

export const emailOk = (v: string) => /^\S+@\S+\.\S+$/.test(v.trim());

export const senhaForte = (p: string) =>
  p.length >= 10 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);

export const REGRA_SENHA = 'Pelo menos 10 caracteres, com letra maiúscula, minúscula e número.';

// Só volta para páginas do próprio site (evita redirecionar para fora).
const PAGINAS: Record<string, string> = { './': './', 'index.html': './', 'admin.html': 'admin.html' };
export const destinoVolta = (param: string | null) => PAGINAS[param || './'] || './';

// Códigos curtos para o suporte achar o caso no log.
const CODIGOS: Record<string, string> = {
  'Invalid login credentials': 'AUTH_401_CREDENCIAIS',
  'Email not confirmed': 'AUTH_403_EMAIL_NAO_CONFIRMADO',
  'User already registered': 'AUTH_409_JA_CADASTRADO',
};
const MENSAGENS: Record<string, string> = {
  'Invalid login credentials': 'E-mail ou senha incorretos, ou o e-mail ainda não foi confirmado.',
  'Email not confirmed': 'Confirme o e-mail pelo link que mandamos antes de entrar.',
  'User already registered': 'Já existe uma conta com esse e-mail. Use a aba Entrar.',
};

export type ErroAuth = { message?: string; status?: number } | null | undefined;

export const traduzir = (err: ErroAuth) =>
  (err?.message && MENSAGENS[err.message]) || err?.message || 'Não deu certo. Tente de novo.';

export const codigo = (err: ErroAuth) =>
  (err?.message && CODIGOS[err.message]) || `AUTH_${err?.status ?? 500}`;
