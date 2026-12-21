/**
 * Seção "Na web" da resposta de Perguntar ([data-web-slot]) em React + Astryx.
 * @input  Estado publicado pelo script antigo (convite, buscando, resultado ou erro).
 * @output Os botões levam data-web-search / data-web-login; a delegação antiga trata o clique.
 * @position Etapa 5 da migração do chat, terceira resposta.
 */
import { Button } from '@astryxdesign/core/Button';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Spinner } from '@astryxdesign/core/Spinner';

export type EstadoWeb =
  | { fase: 'convite'; logado: boolean }
  | { fase: 'buscando' }
  | { fase: 'ok'; paginas: number; html: string }
  | { fase: 'erro'; mensagem: string; podeTentar: boolean; logado: boolean | null };

function Convite({ logado }: { logado: boolean }) {
  return logado ? (
    <div className="web-acao">
      <p>Quer completar com o que há na internet? A resposta vem com as páginas consultadas.</p>
      <Button size="sm" label="Buscar na web" {...{ 'data-web-search': '' }} />
    </div>
  ) : (
    <div className="web-acao">
      <p>Quer completar com o que há na internet? Entre na sua conta para buscar na web.</p>
      <Button size="sm" label="Entrar" {...{ 'data-web-login': '' }} />
    </div>
  );
}

export function Web({ e }: { e: EstadoWeb }) {
  if (e.fase === 'convite') return <Convite logado={e.logado} />;
  if (e.fase === 'buscando') return <div className="web-buscando"><Spinner size="sm" label="Buscando na web, lendo as páginas e montando a resposta…" /></div>;
  if (e.fase === 'ok') {
    return (
      <Collapsible
        defaultIsOpen
        className="laudo-recolhivel web-resultado"
        trigger={<span className="laudo-gatilho">Complemento da web <small>{e.paginas} {e.paginas === 1 ? 'página consultada' : 'páginas consultadas'}</small></span>}
      >
        <div dangerouslySetInnerHTML={{ __html: e.html }} />
      </Collapsible>
    );
  }
  return (
    <>
      <div className="web-acao">
        <p>A busca na web não deu certo: {e.mensagem}</p>
        {e.podeTentar && <Button size="sm" label="Tentar de novo" {...{ 'data-web-search': '' }} />}
      </div>
      {e.logado === false && <Convite logado={false} />}
    </>
  );
}
