/*
 * Validação do XML da NF-e/NFC-e contra o schema XSD oficial (Pacote de
 * Liberação PL_010i v1.02, NT 2025.002), no próprio navegador, com o libxml2
 * compilado para WebAssembly (xmllint-wasm, licença MIT, em vendor/).
 *
 * Pega o que a SEFAZ devolve como rejeição 225 (Falha no Schema XML): campo
 * fora de ordem, campo que falta, tamanho ou formato inválido.
 *
 * O XML pode estar sem assinatura (antes de transmitir): nesse caso uma
 * assinatura fictícia é colocada só para a conferência de estrutura; a
 * assinatura em si não é conferida aqui.
 */
export const PACOTE = 'PL_010i v1.02 (NT 2025.002)';
const ARQUIVOS = ['nfe_v4.00.xsd', 'leiauteNFe_v4.00.xsd', 'tiposBasico_v4.00.xsd', 'DFeTiposBasicos_v1.00.xsd', 'xmldsig-core-schema_v1.01.xsd'];
const NS = 'http://www.portalfiscal.inf.br/nfe';
const ASSINATURA_FICTICIA = '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo><CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/><SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/><Reference URI="#NFe00000000000000000000000000000000000000000000"><Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/></Transforms><DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/><DigestValue>AAAAAAAAAAAAAAAAAAAAAAAAAAA=</DigestValue></Reference></SignedInfo><SignatureValue>AAAA</SignatureValue><KeyInfo><X509Data><X509Certificate>AAAA</X509Certificate></X509Data></KeyInfo></Signature>';

let schemas = null;
async function carregarSchemas(base) {
  if (!schemas) {
    schemas = await Promise.all(ARQUIVOS.map(async (f) => {
      const r = await fetch(new URL(`schemas/nfe/${f}`, base));
      if (!r.ok) throw new Error(`Não foi possível carregar o schema ${f}`);
      return { fileName: f, contents: await r.text() };
    }));
  }
  return schemas;
}

/** Recorta o <NFe> (de um nfeProc, se for o caso) e põe assinatura fictícia se faltar. */
export function prepararXml(texto) {
  let xml = String(texto || '');
  const m = xml.match(/<(?:[\w.-]+:)?NFe[\s>][\s\S]*<\/(?:[\w.-]+:)?NFe>/);
  if (!m) throw new Error('Não encontrei o elemento <NFe> no XML.');
  const offset = (String(texto).slice(0, m.index).match(/\n/g) || []).length;
  xml = m[0];
  if (!/^<(?:[\w.-]+:)?NFe[^>]*xmlns=/.test(xml)) xml = xml.replace(/^<((?:[\w.-]+:)?NFe)/, `<$1 xmlns="${NS}"`);
  const assinada = /<(?:[\w.-]+:)?Signature[\s>]/.test(xml);
  if (!assinada) xml = xml.replace(/<\/((?:[\w.-]+:)?NFe)>$/, `${ASSINATURA_FICTICIA}</$1>`);
  return { xml, assinada, offset };
}

const nome = (s) => String(s || '').replace(/\{[^}]*\}/g, '');
/** Traduz a mensagem do libxml2 para uma frase útil. */
export function traduzir(msg) {
  const linha = Number((/:(\d+):/.exec(msg) || [])[1]) || null;
  const el = nome((/Element '([^']+)'/.exec(msg) || [])[1]);
  const esperado = ((/Expected is (?:one of )?\( ([^)]*) \)/.exec(msg) || [])[1] || '').split(',').map((x) => nome(x.trim())).filter(Boolean);
  let texto;
  if (/This element is not expected/.test(msg)) {
    texto = esperado.length
      ? `O campo ${el} está fora de ordem ou sobrando. Nesse ponto o leiaute espera ${esperado.join(' ou ')}.`
      : `O campo ${el} não é aceito nesse ponto do leiaute.`;
  } else if (/Missing child element/.test(msg)) {
    texto = `Falta campo obrigatório dentro de ${el}: ${esperado.join(' ou ')}.`;
  } else if (/is not a valid value of the atomic type|is not facet-valid|is not accepted by the pattern/.test(msg)) {
    const valor = (/\[facet '[^']+'\] The value '([^']*)'/.exec(msg) || /The value '([^']*)'/.exec(msg) || [])[1];
    texto = `O valor${valor !== undefined ? ` "${valor}"` : ''} do campo ${el} não tem o formato ou o tamanho exigido pelo leiaute.`;
  } else if (/is not a valid value of the local atomic type|is not an element of the set/.test(msg)) {
    texto = `O campo ${el} tem um código que não está na lista permitida pelo leiaute.`;
  } else {
    texto = msg.replace(/^[^:]*:\d+:\s*Schemas validity error\s*:\s*/, '');
  }
  return { linha, campo: el || null, texto, original: msg };
}

/** Valida o XML. base = URL da página (para achar vendor/ e schemas/). */
export async function validarSchema(texto, base = globalThis.location && globalThis.location.href) {
  const { xml, assinada, offset } = prepararXml(texto);
  const { validateXML } = await import(new URL('vendor/xmllint-wasm/index-browser.mjs', base).href);
  const sch = await carregarSchemas(base);
  const r = await validateXML({ xml: [{ fileName: 'nota.xml', contents: xml }], schema: [sch[0]], preload: sch.slice(1) });
  const erros = (r.errors || []).map((e) => traduzir(e.rawMessage || e.message || String(e)))
    .map((e) => ({ ...e, linha: e.linha ? e.linha + offset : null }));
  return { valido: !!r.valid, erros, assinada, pacote: PACOTE };
}
