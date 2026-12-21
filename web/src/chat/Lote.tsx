/**
 * Cartão do lote de arquivos ou ZIP (article[data-lote]) em React + Astryx.
 * @input  Linhas já validadas por runLote no script antigo, mais as ações "Ver laudo" e "Baixar CSV".
 * @output Resumo, rejeições mais frequentes, grupos de correção e a tabela por arquivo.
 * @position Etapa 5 da migração do chat, quinta resposta.
 */
import { Button } from '@astryxdesign/core/Button';
import { Table } from '@astryxdesign/core/Table';
import { Token } from '@astryxdesign/core/Token';

type Status = 'ok' | 'alerta' | 'erro' | 'ilegivel';
export type LinhaLote = { id: string; arquivo: string; numero: string; pendencias: string; codigos: string[]; status: Status; temLaudo: boolean };
export type GrupoLote = { notas: string[]; texto: string };
export type DadosLote = {
  linhas: LinhaLote[];
  comErro: number; comAlerta: number; semPendencia: number;
  top: [string, number][];
  nota: string;
  grupos: GrupoLote[];
  verLaudo: (i: number) => void;
  baixarCsv: () => void;
};

const ST: Record<Status, { label: string; color: 'green' | 'yellow' | 'red' }> = {
  ok: { label: 'Sem pendência', color: 'green' },
  alerta: { label: 'Conferir', color: 'yellow' },
  erro: { label: 'Com pendência', color: 'red' },
  ilegivel: { label: 'Não lido', color: 'red' },
};
const px = (value: number) => ({ type: 'pixel' as const, value });

export function Lote({ d }: { d: DadosLote }) {
  const n = d.linhas.length;
  return (
    <>
      <div className="laudo-cabecalho">
        <div className="campo"><span className="campo-rotulo">Lote analisado</span><span className="campo-valor">{n} {n === 1 ? 'arquivo' : 'arquivos'}</span></div>
        <div className="campo"><span className="campo-rotulo">Com pendência</span><span className="campo-valor">{d.comErro}</span></div>
        <div className="campo"><span className="campo-rotulo">Para conferir</span><span className="campo-valor">{d.comAlerta}</span></div>
        <div className="campo"><span className="campo-rotulo">Sem pendência</span><span className="campo-valor">{d.semPendencia}</span></div>
      </div>
      {d.top.length > 0 && (
        <div className="lote-resumo">
          <b>Rejeições mais frequentes:</b>
          {d.top.map(([c, q]) => <Token key={c} label={`${c} em ${q} ${q === 1 ? 'nota' : 'notas'}`} color="red" />)}
        </div>
      )}
      {d.nota && <p className="laudo-nota">{d.nota}</p>}
      {d.grupos.length > 0 && (
        <section className="correcao-secao" data-lote-grupos={d.grupos.length}>
          <h4>Mesma correção em várias notas</h4>
          <ul>{d.grupos.slice(0, 8).map((g, i) => <li key={i}><b>{g.notas.length} notas</b> {g.texto}</li>)}</ul>
        </section>
      )}
      <div className="lote-acoes">
        <Button size="sm" label="Baixar planilha (CSV)" onClick={d.baixarCsv} {...{ 'data-lote-csv': '' }} />
      </div>
      <div className="lote-tabela tabela-wrap tabela-cartao">
        <Table
          data={d.linhas}
          columns={[
            { key: 'arquivo', header: 'Arquivo', width: px(150), renderCell: (l: LinhaLote) => <span data-lote-linha={l.id} className="lote-arquivo">{l.arquivo}</span> },
            { key: 'status', header: 'Situação', width: px(130), renderCell: (l: LinhaLote) => <Token label={ST[l.status].label} color={ST[l.status].color} /> },
            { key: 'numero', header: 'Nº', width: px(60), renderCell: (l: LinhaLote) => l.numero },
            { key: 'pend', header: 'Pendências', width: px(120), renderCell: (l: LinhaLote) => l.pendencias },
            { key: 'cod', header: 'Rejeições', width: px(90), renderCell: (l: LinhaLote) => l.codigos.join(', ') },
            {
              key: 'ver', header: '', width: px(120),
              renderCell: (l: LinhaLote) => l.temLaudo
                ? <Button size="sm" variant="ghost" label="Ver laudo" onClick={() => d.verLaudo(Number(l.id))} {...{ 'data-lote-ver': l.id }} />
                : null,
            },
          ]}
        />
      </div>
    </>
  );
}
