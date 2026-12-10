import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { parseFocusMarkdown } from './markdown-parser.ts';
import { extractSefazRejection, getPayloadValueByPath } from '../_shared/sefaz_dilution.ts';

Deno.test('parseFocusMarkdown parses GFM tables and field reference blocks', () => {
  const md = `
| Campo | O que é | Ocorrência | Regras |
|---|---|---|---|
| \`items[0].cfop\` | Código Fiscal de Operações | Obrigatório | 778, 512 |

# natureza_operacao
Tag XML natOp
obrigatório
Descrição da natureza da operação (regra 625).
`;
  const entries = parseFocusMarkdown(md);
  assertEquals(entries.length, 2);
  assertEquals(entries[0].focus_field_path, 'items[0].cfop');
  assertEquals(entries[0].obrigatorio, true);
  assertEquals(entries[0].regras_relacionadas, ['778', '512']);
  assertEquals(entries[1].focus_field_path, 'natureza_operacao');
  assertEquals(entries[1].xml_tag_equivalente, 'natOp');
});

Deno.test('extractSefazRejection & getPayloadValueByPath', () => {
  const ext = extractSefazRejection('Rejeição 778: NCM não compatível com CFOP informado');
  assertEquals(ext.codigo_rejeicao, '778');
  assertEquals(getPayloadValueByPath({ items: [{ cfop: '6102' }] }, 'items[0].cfop'), '6102');
});
