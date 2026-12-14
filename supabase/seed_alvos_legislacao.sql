-- Páginas de legislação que o raspador (scrape-normatives) lê toda semana.
-- Rodar uma vez (não duplica): psql ou SQL editor do Supabase.
insert into public.scrape_targets (url, esfera, uf, fonte_tipo, ativo, kind, metadata)
select v.url, v.esfera::esfera_tipo, null, v.fonte_tipo, true, 'page', v.metadata::jsonb
from (values
  ('https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp87.htm', 'Nacional', 'Legislações', '{"titulo":"Lei Complementar nº 87/1996 (Lei Kandir, ICMS)","codigo":"LC 87/1996","orgao":"Presidência da República"}'),
  ('https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm', 'Nacional', 'Legislações', '{"titulo":"Lei Complementar nº 214/2025 (IBS, CBS e Imposto Seletivo)","codigo":"LC 214/2025","orgao":"Presidência da República"}'),
  ('https://www.planalto.gov.br/ccivil_03/constituicao/emendas/emc/emc132.htm', 'Nacional', 'Legislações', '{"titulo":"Emenda Constitucional nº 132/2023 (Reforma Tributária)","codigo":"EC 132/2023","orgao":"Congresso Nacional"}'),
  ('https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp190.htm', 'Nacional', 'Legislações', '{"titulo":"Lei Complementar nº 190/2022 (DIFAL)","codigo":"LC 190/2022","orgao":"Presidência da República"}'),
  ('https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp116.htm', 'Nacional', 'Legislações', '{"titulo":"Lei Complementar nº 116/2003 (ISS)","codigo":"LC 116/2003","orgao":"Presidência da República","doc_types":["nfse"]}'),
  ('https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm', 'Nacional', 'Legislações', '{"titulo":"Lei Complementar nº 123/2006 (Simples Nacional)","codigo":"LC 123/2006","orgao":"Presidência da República"}'),
  ('https://www.planalto.gov.br/ccivil_03/leis/2002/l10637.htm', 'Nacional', 'Legislações', '{"titulo":"Lei nº 10.637/2002 (PIS não cumulativo)","codigo":"Lei 10.637/2002","orgao":"Presidência da República"}'),
  ('https://www.planalto.gov.br/ccivil_03/leis/2003/l10.833.htm', 'Nacional', 'Legislações', '{"titulo":"Lei nº 10.833/2003 (Cofins não cumulativa)","codigo":"Lei 10.833/2003","orgao":"Presidência da República"}'),
  ('https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2010/decreto/d7212.htm', 'Nacional', 'Legislações', '{"titulo":"Decreto nº 7.212/2010 (Regulamento do IPI)","codigo":"Decreto 7.212/2010","orgao":"Presidência da República"}'),
  ('https://www.confaz.fazenda.gov.br/legislacao/convenios/2018/CV142_18', 'Nacional', 'Convênios', '{"titulo":"Convênio ICMS 142/2018 (Substituição tributária)","codigo":"Convênio ICMS 142/2018","orgao":"CONFAZ"}'),
  ('https://www.confaz.fazenda.gov.br/legislacao/convenios/2021/CV236_21', 'Nacional', 'Convênios', '{"titulo":"Convênio ICMS 236/2021 (DIFAL para não contribuinte)","codigo":"Convênio ICMS 236/2021","orgao":"CONFAZ"}'),
  ('https://www.confaz.fazenda.gov.br/legislacao/convenios/1991/CV052_91', 'Nacional', 'Convênios', '{"titulo":"Convênio ICMS 52/1991 (Máquinas e equipamentos)","codigo":"Convênio ICMS 52/1991","orgao":"CONFAZ"}'),
  ('https://www.confaz.fazenda.gov.br/legislacao/ajustes/2005/AJ_007_05', 'Nacional', 'Convênios', '{"titulo":"Ajuste SINIEF 07/2005 (NF-e)","codigo":"Ajuste SINIEF 07/2005","orgao":"CONFAZ","doc_types":["nfe"]}'),
  ('https://www.confaz.fazenda.gov.br/legislacao/ajustes/2016/AJ_019_16', 'Nacional', 'Convênios', '{"titulo":"Ajuste SINIEF 19/2016 (NFC-e)","codigo":"Ajuste SINIEF 19/2016","orgao":"CONFAZ","doc_types":["nfce"]}'),
  ('https://www.confaz.fazenda.gov.br/legislacao/ajustes/2007/AJ_009_07', 'Nacional', 'Convênios', '{"titulo":"Ajuste SINIEF 09/2007 (CT-e)","codigo":"Ajuste SINIEF 09/2007","orgao":"CONFAZ","doc_types":["cte"]}'),
  ('https://www.confaz.fazenda.gov.br/legislacao/ajustes/2010/AJ_021_10', 'Nacional', 'Convênios', '{"titulo":"Ajuste SINIEF 21/2010 (MDF-e)","codigo":"Ajuste SINIEF 21/2010","orgao":"CONFAZ","doc_types":["mdfe"]}')
) as v(url, esfera, fonte_tipo, metadata)
where not exists (select 1 from public.scrape_targets t where t.url = v.url);
