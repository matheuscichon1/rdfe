/**
 * Resposta de "Perguntar às normas" (data-answer=perguntar) em React + Astryx.
 * @input  Dados montados por askCardDados no script antigo (HTML do corpo já escapado por ele).
 * @output Desenha dentro de div[data-perguntar]. Os cliques (voto, refazer, telas, web) seguem
 *         na delegação do script antigo, que também reescreve o conteúdo de [data-web-slot].
 * @position Etapa 5 da migração do chat, segunda resposta.
 */
import { Button } from '@astryxdesign/core/Button';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Token } from '@astryxdesign/core/Token';

export type DadosPerguntar = {
  pergunta: string;
  titulo: string;
  carimbo: string[];
  corpoHtml: string;
  webHtml: string;
  ajudou: boolean;
  revisor: boolean;
  pendente: boolean;
};

const html = (h: string) => ({ __html: h });

export function Perguntar({ d }: { d: DadosPerguntar }) {
  return (
    <>
      <div className="resposta-topo">
        <div>
          <p className="resposta-pergunta">{d.pergunta}</p>
          <h3 className="resposta-titulo">{d.titulo}</h3>
        </div>
        {d.carimbo.length > 0 && (
          <div className="carimbo-astryx" role="img" aria-label={`Rejeição ${d.carimbo.join(', ')}`}>
            <Token label={`Rejeição ${d.carimbo.join(' · ')}`} color="red" />
          </div>
        )}
      </div>
      {d.pendente && (
        <div className="bloco">
          <div className="aguardando"><Spinner size="sm" label="Procurando nas Notas Técnicas e normas…" /></div>
        </div>
      )}
      {d.corpoHtml && <div className="perguntar-corpo" dangerouslySetInnerHTML={html(d.corpoHtml)} />}
      {!d.pendente && <section className="bloco-web" data-web-slot="" aria-live="polite" dangerouslySetInnerHTML={html(d.webHtml)} />}
      {d.ajudou && (
        <div className="ajudou" data-ajudou="" role="group" aria-label="Avaliar a resposta">
          <span>Isso ajudou?</span>
          <Button variant="secondary" size="sm" label="Sim" {...{ 'data-ajudou-voto': 'sim', 'aria-pressed': 'false' }} />
          <Button variant="secondary" size="sm" label="Não" {...{ 'data-ajudou-voto': 'nao', 'aria-pressed': 'false' }} />
          <span data-ajudou-status="" aria-live="polite" />
          {d.revisor && (
            <Button variant="ghost" size="sm" label="Refazer resposta" className="ajudou-refazer"
              {...{ 'data-refazer': '', title: 'Apaga a resposta guardada e pede uma nova à IA' }} />
          )}
        </div>
      )}
    </>
  );
}
