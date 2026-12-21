/**
 * Cartão da auditoria do cadastro de produtos (article[data-cadastro]) em React + Astryx.
 * @input  Resultado de CadastroCore.auditarCadastro, montado por runCadastro no script antigo.
 * @output Resumo, campos com problema, lista de produtos com pendência e o botão do CSV.
 * @position Etapa 5 da migração do chat, sexta resposta.
 */
import { Button } from '@astryxdesign/core/Button';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Token } from '@astryxdesign/core/Token';

type Achado = { campo: string; mensagem: string; como_corrigir: string; corrigir: boolean };
type Produto = { linha: number; nome: string; detalhe: string; achados: Achado[] };
export type DadosCadastro =
  | { fase: 'carregando' }
  | { fase: 'erro'; mensagem: string }
  | {
      fase: 'ok';
      total: number; corrigir: number; conferir: number; semPendencia: number;
      campos: [string, number][];
      nota: string;
      produtos: Produto[];
      comPendencia: number;
      tabelas: string;
      baixarCsv: () => void;
    };

export function Cadastro({ d }: { d: DadosCadastro }) {
  if (d.fase === 'carregando') {
    return <div className="bloco cadastro-carregando"><Spinner size="sm" label="Carregando as tabelas oficiais de NCM, CEST e cClassTrib…" /></div>;
  }
  if (d.fase === 'erro') {
    return (
      <div className="aviso-erro" role="alert">
        <h3>A tabela NCM não carregou</h3>
        <p>{d.mensagem}. Recarregue a página e tente de novo.</p>
      </div>
    );
  }
  return (
    <>
      <div className="laudo-cabecalho">
        <div className="campo"><span className="campo-rotulo">Produtos analisados</span><span className="campo-valor">{d.total}</span></div>
        <div className="campo"><span className="campo-rotulo">Para corrigir</span><span className="campo-valor">{d.corrigir}</span></div>
        <div className="campo"><span className="campo-rotulo">Para conferir</span><span className="campo-valor">{d.conferir}</span></div>
        <div className="campo"><span className="campo-rotulo">Sem pendência</span><span className="campo-valor">{d.semPendencia}</span></div>
      </div>
      {d.campos.length > 0 && (
        <div className="lote-resumo">
          <b>Onde estão os problemas:</b>
          {d.campos.map(([c, q]) => <Token key={c} label={`${c}: ${q}`} />)}
        </div>
      )}
      {d.nota && <p className="laudo-nota">{d.nota}</p>}
      {d.produtos.length > 0 ? (
        <>
          <div className="lote-acoes">
            <Button size="sm" label="Baixar planilha (CSV)" onClick={d.baixarCsv} {...{ 'data-cadastro-csv': '' }} />
          </div>
          <ol className="cadastro-lista">
            {d.produtos.map((p) => (
              <li key={p.linha} className="cadastro-produto" data-cadastro-linha={p.linha}>
                <p className="cadastro-produto-topo"><b>{p.nome}</b> <span>{p.detalhe}</span></p>
                <ul className="cadastro-achados">
                  {p.achados.map((a, i) => (
                    <li key={i} className={a.corrigir ? 'achado-corrigir' : 'achado-conferir'}>
                      <Token size="sm" label={a.corrigir ? 'Corrigir' : 'Conferir'} color={a.corrigir ? 'red' : 'yellow'} />{' '}
                      <b>{a.campo}:</b> {a.mensagem} <span>{a.como_corrigir}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
          {d.comPendencia > d.produtos.length && (
            <p className="laudo-nota">Mostrando {d.produtos.length} de {d.comPendencia} produtos com pendência. A planilha (CSV) traz todos.</p>
          )}
        </>
      ) : (
        <p className="laudo-nota">Nenhum produto com pendência no que foi possível conferir.</p>
      )}
      <p className="laudo-nota">{d.tabelas}</p>
    </>
  );
}
