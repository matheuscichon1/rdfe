import { IcoBusca, IcoChat, IcoHistorico, IcoLivro, IcoLua, IcoPainel, IcoReforma, IcoSol } from './icones';
import type { Modo } from './tema';
import './bancada.css';

/**
 * Barra do topo do Painel. O chat tem a mesma barra escrita no index.html,
 * porque o script antigo procura os botões por id; as duas usam bancada.css.
 * SYNC: ao mudar um item aqui, mude também em web/index.html.
 */
export function Topo({ modo, alternar, conta, sair }: { modo: Modo; alternar: () => void; conta?: string; sair?: () => void }) {
  return (
    <header className="topo barra">
      <a className="marca marca-link" href="./" aria-label="KMM Tecnologia: ir para a tela inicial">
        <img className="marca-logo" src="marca/kmm-sys-icone.svg" alt="" />
        <span className="marca-nome">KMM Tecnologia</span>
      </a>
      <nav className="trilho" aria-label="Ferramentas">
        <a href="./#ir=chat"><IcoChat />Chat</a>
        <a href="./#ir=nts"><IcoLivro />Notas Técnicas</a>
        <a href="./#ir=reforma"><IcoReforma />Reforma</a>
        <a href="./#ir=historico" className="so-celular"><IcoHistorico />Histórico</a>
        <a href="admin.html" aria-current="page"><IcoPainel />Painel</a>
      </nav>
      <div className="topo-acoes">
        <a className="barra-item" href="./#ir=paleta" aria-label="Buscar"><IcoBusca /><span className="rotulo">Buscar</span></a>
        <button type="button" className="barra-item" onClick={alternar} aria-label={modo === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'}>
          {modo === 'dark' ? <IcoSol /> : <IcoLua />}<span className="rotulo">Tema</span>
        </button>
        {conta && <span className="usuario">{conta}</span>}
        {sair && <button type="button" className="barra-item" onClick={sair}>Sair</button>}
      </div>
    </header>
  );
}
