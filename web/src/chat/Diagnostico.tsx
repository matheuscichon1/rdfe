/**
 * Laudo da rejeição ("data-answer=diagnostico") em React + Astryx.
 * @input  Dados montados por diagnosisCardDados no script antigo (HTML das regras já escapado por ele).
 * @output Desenha dentro de div[data-diagnostico]; referências e soluções seguem anexadas pelo script antigo.
 * @position Etapa 5 da migração do chat, primeira resposta.
 */
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Button } from '@astryxdesign/core/Button';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Token } from '@astryxdesign/core/Token';

export type DadosDiagnostico = {
  pergunta: string;
  titulo: string;
  sinteseHtml: string;
  carimbo: string[];
  pendente: boolean;
  cavok: { certeza: string; certezaHtml: string; corpo: string };
  baseHtml: string;
  buscaDoc?: string | null;
  buscaNome?: string;
};

const html = (h: string) => ({ __html: h });

export function Diagnostico({ d }: { d: DadosDiagnostico }) {
  // Na bancada "Onde corrigir" vem aberto; a base legal fica sempre recolhida.
  const aberto = matchMedia('(min-width: 900px)').matches;
  return (
    <>
      {d.buscaDoc != null && (
        <p className="busca-doc" data-busca-doc={d.buscaDoc}>
          <span>{d.buscaNome ? <>Regras de <b>{d.buscaNome}</b>.</> : 'Regras de todos os documentos.'}</span>
          <Button variant="ghost" size="sm" label="Trocar o documento" {...{ 'data-trocar-doc': '' }} />
        </p>
      )}
      <div className="resposta-topo">
        <div>
          <p className="resposta-pergunta">{d.pergunta}</p>
          <h3 className="resposta-titulo">{d.titulo}</h3>
          {d.sinteseHtml && <p className="resposta-sintese" dangerouslySetInnerHTML={html(d.sinteseHtml)} />}
        </div>
        {d.carimbo.length > 0 && (
          <div className="carimbo-astryx" role="img" aria-label={`Rejeição ${d.carimbo.join(', ')}`}>
            <Token label={`Rejeição ${d.carimbo.join(' · ')}`} color="red" />
          </div>
        )}
      </div>
      <Collapsible
        defaultIsOpen={aberto}
        className="recolhido demonstracao laudo-recolhivel"
        {...{ 'data-cavok-location': d.cavok.certeza }}
        trigger={<span className="laudo-gatilho">Onde corrigir no CAVOK <span dangerouslySetInnerHTML={html(d.cavok.certezaHtml)} /></span>}
      >
        <div dangerouslySetInnerHTML={html(d.cavok.corpo)} />
      </Collapsible>
      {d.pendente && (
        <div className="bloco">
          <div className="aguardando"><Spinner size="sm" label="Consultando a regra oficial e o texto das Notas Técnicas…" /></div>
        </div>
      )}
      {d.baseHtml && (
        <Collapsible
          defaultIsOpen={false}
          className="recolhido demonstracao base-detalhes laudo-recolhivel"
          {...{ 'data-base-legal': '' }}
          trigger={<span className="laudo-gatilho">Ver base legal</span>}
        >
          <div dangerouslySetInnerHTML={html(d.baseHtml)} />
        </Collapsible>
      )}
    </>
  );
}
