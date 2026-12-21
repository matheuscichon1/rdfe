/**
 * Cartão do retorno da SEFAZ (article[data-retorno]) em React + Astryx.
 * @input  Itens já lidos por FiscalCore no script antigo (cStat, tipo, xMotivo, protocolo).
 * @output Tabela com o significado de cada cStat; o laudo das rejeições segue em runErrorDiagnosis.
 * @position Etapa 5 da migração do chat, quarta resposta.
 */
import { Table } from '@astryxdesign/core/Table';
import { Token } from '@astryxdesign/core/Token';

export type ItemRetorno = { id: string; cStat: string; sobre: string; texto: string; protocolo: string; sucesso: boolean };
export type DadosRetorno = { raiz: string; itens: ItemRetorno[] };

const px = (value: number) => ({ type: 'pixel' as const, value });

export function Retorno({ d }: { d: DadosRetorno }) {
  return (
    <>
      <div className="laudo-cabecalho">
        <div className="campo"><span className="campo-rotulo">Retorno analisado</span><span className="campo-valor">{d.raiz}</span></div>
      </div>
      {d.itens.length === 0 ? (
        <p className="retorno-vazio">O retorno não traz nenhum cStat.</p>
      ) : (
        <div className="retorno-tabela tabela-wrap tabela-cartao">
          <Table
            data={d.itens}
            columns={[
              { key: 'cStat', header: 'cStat', width: px(72), renderCell: (i: ItemRetorno) => <b data-cstat={i.cStat}>{i.cStat}</b> },
              {
                key: 'situacao', header: 'Situação', width: px(110),
                renderCell: (i: ItemRetorno) => <Token label={i.sucesso ? 'OK' : 'Rejeitado'} color={i.sucesso ? 'green' : 'red'} />,
              },
              { key: 'sobre', header: 'Sobre', width: px(140), renderCell: (i: ItemRetorno) => i.sobre },
              {
                key: 'texto', header: 'O que significa', width: px(320),
                renderCell: (i: ItemRetorno) => (
                  <>
                    {i.texto}
                    {!i.sucesso && <small> (diagnóstico abaixo)</small>}
                    {i.protocolo && <><br /><small>Protocolo {i.protocolo}</small></>}
                  </>
                ),
              },
            ]}
          />
        </div>
      )}
    </>
  );
}
