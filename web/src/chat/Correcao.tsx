/**
 * Painel "Corrigir esta nota" (article[data-correcao]) em React + Astryx.
 * @input  Dados e ações de appendCorrecaoPanel no script antigo (CorrecaoCore, FiscalCore, schema-check).
 * @output XML corrigido, estrutura (schema), roteiro, texto da CC-e, nota complementar, devolução e origem.
 * @position Etapa 5 da migração do chat, sétima resposta.
 */
import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Table } from '@astryxdesign/core/Table';
import { TextArea } from '@astryxdesign/core/TextArea';

type Opcao = { value: string; label: string };
type Roteiro = { titulo: string; passos: string[]; alertas: string[] };
type Mudanca = { id: string; campo: string; tag: string; item: string; de: string; para: string; efeito: boolean; conta: string };
type Gerado = {
  mudancas: Mudanca[];
  novos: string[];
  passaria: boolean; regras: number; conferir: number; proxima: string;
  assinaturaInvalida: boolean;
};
type Schema = { valido: boolean; pacote: string; erros: { linha: number | null; texto: string }[]; assinada: boolean };
type Devolucao = { refNFe: string; itens: { id: string; item: string; de: string; para: string }[]; avisos: string };

export type DadosCorrecao = {
  autoCorrige: boolean;
  ehXml: boolean;
  tipos: Opcao[];
  sit0: string; tipo0: string; horas0: number | null;
  complementar: null | { refNFe: string; itens: string[]; avisos: string };
  origens: { nome: string; texto: string }[];
  roteiro: (p: { situacao: string; horas: number | null; tipoErro: string; imposto: string }) => Roteiro;
  cceInicial: () => string;
  infoCce: (t: string) => string;
  copiarCce: (t: string) => void;
  devolucao: () => Devolucao;
  gerar: () => Gerado;
  baixar: () => void;
  schema: () => Promise<Schema>;
  baixarRastro: () => void;
};

const px = (value: number) => ({ type: 'pixel' as const, value });

function XmlCorrigido({ d }: { d: DadosCorrecao }) {
  const [g, setG] = useState<Gerado | null>(null);
  return (
    <section className="correcao-secao" data-sec="xml">
      <h4>XML com os valores corrigidos</h4>
      <p className="laudo-nota">Corrige o que tem valor certo conhecido: valor do item, impostos do item e totais. O que muda em cascata aparece marcado.</p>
      <Button size="sm" label="Gerar XML corrigido" onClick={() => setG(d.gerar())} {...{ 'data-cor-gerar': '' }} />
      <div data-cor-resultado="">
        {g && (g.mudancas.length === 0 ? (
          <p className="laudo-nota">Nada com valor certo conhecido para corrigir automaticamente.</p>
        ) : (
          <>
            <div className="correcao-tabela">
              <Table
                data={g.mudancas}
                columns={[
                  {
                    key: 'campo', header: 'Campo', width: px(260),
                    renderCell: (m: Mudanca) => (
                      <span className={m.efeito ? 'efeito' : undefined}>
                        {m.campo} ({m.tag}){m.efeito && <small> em cascata</small>}
                        {m.conta && <><br /><small className="conta">{m.conta}</small></>}
                      </span>
                    ),
                  },
                  { key: 'item', header: 'Item', width: px(70), renderCell: (m: Mudanca) => m.item },
                  { key: 'de', header: 'Antes', width: px(110), renderCell: (m: Mudanca) => m.de },
                  { key: 'para', header: 'Depois', width: px(110), renderCell: (m: Mudanca) => <b>{m.para}</b> },
                ]}
              />
            </div>
            {g.novos.length > 0 && <p className="roteiro-alerta">Efeito da correção, confira: {g.novos.join(' ')}</p>}
            <p className={`simulacao ${g.passaria ? 'ok' : 'erro'}`} data-simulacao="">
              {g.passaria
                ? `Simulação: passaria nas ${g.regras} regras oficiais conferidas.${g.conferir ? (g.conferir === 1 ? ' Fica 1 ponto para conferir.' : ` Ficam ${g.conferir} pontos para conferir.`) : ''}`
                : `Simulação: a próxima rejeição provável é ${g.proxima}.`}
            </p>
            <p className={g.assinaturaInvalida ? 'roteiro-alerta' : 'laudo-nota'}>
              {g.assinaturaInvalida
                ? 'A assinatura digital deste XML deixa de valer: gere a nota de novo no CAVOK com estes valores, que ele assina e transmite.'
                : 'Use os valores acima no CAVOK; o emissor assina e transmite.'}
            </p>
            <Button size="sm" label="Baixar XML corrigido" onClick={d.baixar} {...{ 'data-cor-baixar': '' }} />
          </>
        ))}
      </div>
    </section>
  );
}

function Estrutura({ d }: { d: DadosCorrecao }) {
  const [estado, setEstado] = useState<{ fase: 'nada' } | { fase: 'carregando' } | { fase: 'ok'; r: Schema } | { fase: 'erro'; msg: string }>({ fase: 'nada' });
  const conferir = () => {
    setEstado({ fase: 'carregando' });
    d.schema().then((r) => setEstado({ fase: 'ok', r })).catch((e: unknown) => setEstado({ fase: 'erro', msg: e instanceof Error ? e.message : String(e) }));
  };
  const MAX = 15;
  return (
    <section className="correcao-secao" data-sec="schema">
      <h4>Estrutura do XML (schema oficial)</h4>
      <p className="laudo-nota">Confere ordem, campos obrigatórios, tamanho e formato contra o leiaute oficial, como a SEFAZ faz antes das regras (rejeição 225).</p>
      <Button size="sm" label="Conferir estrutura" isLoading={estado.fase === 'carregando'} onClick={conferir} {...{ 'data-cor-schema': '' }} />
      <div data-cor-schema-res="" aria-live="polite">
        {estado.fase === 'carregando' && <div className="correcao-carregando"><Spinner size="sm" label="Carregando o schema oficial…" /></div>}
        {estado.fase === 'erro' && <p className="roteiro-alerta">Não deu para conferir a estrutura: {estado.msg}</p>}
        {estado.fase === 'ok' && (estado.r.valido ? (
          <p className="simulacao ok" data-schema-ok="">Estrutura de acordo com o schema {estado.r.pacote}.</p>
        ) : (
          <>
            <p className="simulacao erro" data-schema-erros={estado.r.erros.length}>
              {estado.r.erros.length} {estado.r.erros.length === 1 ? 'problema' : 'problemas'} de estrutura: a SEFAZ rejeitaria com 225 (Falha no Schema XML).
            </p>
            <ol className="roteiro-passos">
              {estado.r.erros.slice(0, MAX).map((e, i) => <li key={i}>{e.linha ? `Linha ${e.linha}: ` : ''}{e.texto}</li>)}
            </ol>
            {estado.r.erros.length > MAX && <p className="laudo-nota">Mostrando {MAX} de {estado.r.erros.length}. Corrija os primeiros: os seguintes costumam ser consequência.</p>}
            <p className="laudo-nota">Schema {estado.r.pacote}.</p>
          </>
        ))}
        {estado.fase === 'ok' && !estado.r.assinada && <p className="laudo-nota">XML sem assinatura: a assinatura não foi conferida, só a estrutura.</p>}
      </div>
    </section>
  );
}

function RoteiroECce({ d }: { d: DadosCorrecao }) {
  // A situação vem da própria nota (protocolo e cStat); não há escolha na tela.
  const sit = d.sit0;
  const [tipo, setTipo] = useState(d.tipo0);
  const [horas, setHoras] = useState<number | null>(d.horas0);
  const [imp, setImp] = useState('a_menor');
  const [cce, setCce] = useState('');
  const r = d.roteiro({ situacao: sit, horas, tipoErro: tipo, imposto: imp });
  const mostraCce = /Carta de Correção/.test(r.titulo);
  const texto = mostraCce && !cce ? d.cceInicial() : cce;
  return (
    <>
      <section className="correcao-secao" data-sec="roteiro">
        <h4>O que fazer agora</h4>
        <div className="correcao-form">
          {sit === 'autorizada' && (
            <NumberInput label="Horas desde a autorização" min={0} step={1} value={horas} onChange={setHoras} {...{ 'data-cor-horas': '' }} />
          )}
          <Selector label="Tipo de erro" options={d.tipos} value={tipo} onChange={(v) => v && setTipo(v)} {...{ 'data-cor-tipo': '' }} />
          {sit === 'autorizada' && tipo === 'valor' && (
            <Selector label="Imposto" value={imp} onChange={(v) => v && setImp(v)}
              options={[{ value: 'a_menor', label: 'Destacado a menor' }, { value: 'a_maior', label: 'Destacado a maior' }]} {...{ 'data-cor-imp': '' }} />
          )}
        </div>
        <div data-cor-roteiro="" aria-live="polite">
          <p className="roteiro-titulo">{r.titulo}</p>
          {r.passos.length > 0 && <ol className="roteiro-passos">{r.passos.map((p, i) => <li key={i}>{p}</li>)}</ol>}
          {r.alertas.map((a, i) => <p key={i} className="roteiro-alerta">{a}</p>)}
        </div>
      </section>
      {mostraCce && (
        <section className="correcao-secao" data-sec="cce">
          <h4>Texto da Carta de Correção</h4>
          <TextArea label="Texto da Carta de Correção" rows={4} maxLength={1000} value={texto} onChange={setCce}
            placeholder='Ex.: Onde se lê endereço do destinatário: "Rua do Porto, 10", leia-se: "Rua do Porto, 100".' {...{ 'data-cor-cce': '' }} />
          <p className="laudo-nota" data-cor-cce-info="">{d.infoCce(texto)}</p>
          <Button size="sm" label="Copiar texto" onClick={() => d.copiarCce(texto)} {...{ 'data-cor-cce-copiar': '' }} />
        </section>
      )}
    </>
  );
}

function DevolucaoSec({ d }: { d: DadosCorrecao }) {
  const [dev, setDev] = useState<Devolucao | null>(null);
  return (
    <section className="correcao-secao" data-sec="devolucao">
      <Collapsible defaultIsOpen={false} className="laudo-recolhivel"
        trigger={<span className="laudo-gatilho">Dados para nota de devolução</span>}
        onOpenChange={(aberto: boolean) => { if (aberto && !dev) setDev(d.devolucao()); }}>
        <div data-cor-dev="">
          {dev && (
            <>
              <p>Finalidade 4, tipo entrada, referenciando a chave {dev.refNFe || 'da nota original'}.</p>
              <Table
                data={dev.itens}
                columns={[
                  { key: 'item', header: 'Item', width: px(70), renderCell: (i: Devolucao['itens'][number]) => i.item },
                  { key: 'de', header: 'CFOP da venda', width: px(150), renderCell: (i: Devolucao['itens'][number]) => i.de },
                  { key: 'para', header: 'CFOP da devolução', width: px(220), renderCell: (i: Devolucao['itens'][number]) => i.para },
                ]}
              />
              <p className="laudo-nota">{dev.avisos}</p>
            </>
          )}
        </div>
      </Collapsible>
    </section>
  );
}

export function Correcao({ d }: { d: DadosCorrecao }) {
  return (
    <div className="bloco">
      <h3 className="correcao-titulo">Corrigir esta nota</h3>
      {d.autoCorrige && <XmlCorrigido d={d} />}
      {d.ehXml && <Estrutura d={d} />}
      <RoteiroECce d={d} />
      {d.complementar && (
        <section className="correcao-secao" data-sec="complementar">
          <h4>Nota complementar</h4>
          <p>Finalidade 2, referenciando a chave {d.complementar.refNFe || 'da nota original'}. Diferença a complementar:</p>
          <ul>{d.complementar.itens.map((t, i) => <li key={i}>{t}</li>)}</ul>
          <p className="laudo-nota">{d.complementar.avisos}</p>
        </section>
      )}
      <DevolucaoSec d={d} />
      {d.origens.length > 0 && (
        <section className="correcao-secao" data-sec="origem">
          <h4>Corrija também na origem</h4>
          <ul>{d.origens.map((o) => <li key={o.nome}><b>{o.nome}</b>: {o.texto}</li>)}</ul>
        </section>
      )}
      <p className="laudo-nota">
        <Button variant="ghost" size="sm" label="Baixar registro das correções (CSV)" onClick={d.baixarRastro} {...{ 'data-cor-rastro': '' }} />
      </p>
    </div>
  );
}
