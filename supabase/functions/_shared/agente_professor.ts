import { executarConsensoAgentes } from './agentes_consenso.ts';
import { BASE_SINTETIZADA } from './base_sintetizada.ts';
import { TOPICOS_REFORMA } from './reforma_guia.ts';

export interface AvaliacaoAluno {
  topico: string;
  confianca: 'alta' | 'media' | 'baixa';
  houveDivergencia: boolean;
  reforco: string | null;
}

export interface RelatorioProfessor {
  totalAvaliados: number;
  altaConfianca: number;
  precisamReforco: AvaliacaoAluno[];
}

/**
 * Agente Professor (24h):
 * Lê toda a base (Reforma + NF-e/NFS-e), formula testes para os 3 agentes
 * (SEFAZ, CAVOK e Auditor), avalia as respostas e aponta onde reforçar.
 */
export function executarCicloProfessor(): RelatorioProfessor {
  const precisamReforco: AvaliacaoAluno[] = [];
  let altaConfianca = 0;
  let totalAvaliados = 0;

  for (const t of TOPICOS_REFORMA) {
    totalAvaliados++;
    const resposta = executarConsensoAgentes({
      material: {
        pergunta: t.titulo,
        regrasDoCodigo: [],
        regrasPorTermo: [],
        regrasCavok: [],
        trechos: [`${t.resumo} (${t.baseLegal})`],
      },
      campos: [],
    });

    if (resposta.confianca === 'alta' && !resposta.houveDivergencia) {
      altaConfianca++;
    } else {
      precisamReforco.push({
        topico: t.titulo,
        confianca: resposta.confianca,
        houveDivergencia: resposta.houveDivergencia,
        reforco: resposta.ensinoCruzado[0] || 'Mapear campo correspondente no CAVOK.',
      });
    }
  }

  for (const b of BASE_SINTETIZADA) {
    totalAvaliados++;
    const resposta = executarConsensoAgentes({
      material: {
        pergunta: b.resposta.slice(0, 80),
        regrasDoCodigo: [],
        regrasPorTermo: [],
        regrasCavok: (b.passos || []).map((p) => ({
          forte: true,
          correction_suggestion: p,
        })),
        trechos: [b.resposta],
      },
      campos: [],
    });

    if (resposta.confianca === 'alta' && !resposta.houveDivergencia) {
      altaConfianca++;
    } else {
      precisamReforco.push({
        topico: b.resposta.slice(0, 60),
        confianca: resposta.confianca,
        houveDivergencia: resposta.houveDivergencia,
        reforco: resposta.ensinoCruzado[0] || 'Adicionar passo operacional no CAVOK.',
      });
    }
  }

  return { totalAvaliados, altaConfianca, precisamReforco };
}
