import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { legalIdentifiers, parseWebResponse } from './web_answer.ts';

Deno.test('legalIdentifiers: normaliza número e ano', () => {
  assertEquals(legalIdentifiers('LC 87/96, art. 13').includes('87/96'), true);
  assertEquals(legalIdentifiers('Lei Complementar nº 87/1996').includes('87/96'), true);
  assertEquals(legalIdentifiers('Lei 10.833/2003').includes('10833/03'), true);
  assertEquals(legalIdentifiers('STF, RE 574.706 (Tema 69)').sort(), ['#574706', '#69']);
  assertEquals(legalIdentifiers('NT 2025.002 v1.61').includes('nt2025.002'), true);
});

const cite = (url: string, cited_text: string) => ({ type: 'web_search_result_location', url, title: `Página ${url}`, cited_text });

Deno.test('parseWebResponse: mantém só a base legal apoiada por trecho citado', () => {
  const ans = parseWebResponse([
    { type: 'server_tool_use' },
    { type: 'web_search_tool_result', content: [] },
    {
      type: 'text',
      text: 'A base do ICMS é o valor da operação.',
      citations: [cite('https://www.planalto.gov.br/lcp87', 'Art. 13. A base de cálculo do imposto é: I - ... (LC nº 87/1996)')],
    },
    { type: 'text', text: '\n\nBASE LEGAL:\n- LC 87/1996, art. 13, I\n- Convênio ICMS 142/2018\n' },
  ]);
  assertEquals(ans.texto, 'A base do ICMS é o valor da operação.');
  assertEquals(ans.base_legal, [{ texto: 'LC 87/1996, art. 13, I', fonte_url: 'https://www.planalto.gov.br/lcp87' }]);
  assertEquals(ans.base_legal_descartada, 1);
  assertEquals(ans.sem_base_legal, false);
  assertEquals(ans.buscas, 1);
  assertEquals(ans.fontes.length, 1);
});

Deno.test('parseWebResponse: sem norma nas fontes', () => {
  const ans = parseWebResponse([
    { type: 'text', text: 'Depende da UF.', citations: [cite('https://blog.exemplo', 'cada estado define')] },
    { type: 'text', text: '\n**BASE LEGAL:**\n- nenhuma identificada nas fontes' },
  ]);
  assertEquals(ans.base_legal, []);
  assertEquals(ans.base_legal_descartada, 0);
  assertEquals(ans.sem_base_legal, true);
  assertEquals(ans.texto, 'Depende da UF.');
});
