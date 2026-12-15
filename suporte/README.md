# Atendimento Veliora: Sofia (comercial) e Clara (suporte e relacionamento)
Um número de WhatsApp, duas agentes. O nome aparece no topo de cada resposta.
- Quem não é cliente fala com a Sofia; clínica cadastrada fala com a Clara. Assunto da outra: passagem na mesma resposta.
- `src/prospeccao.js` e `conhecimento/comercial/`: Sofia
- `src/acompanhamento.js` e `conhecimento/suporte/`: Clara
- `conhecimento/comum/`: o que as duas sabem. Mudou uma tela ou preço no Veliora, mude aqui
- `supabase/`: cópia da Edge Function `agente-suporte` e da tabela `prospeccao.atividades_agentes`
- Testes: `npm install && npm test`
- Railway: serviço `Suporte`, branch `suporte`, Root Directory `/suporte`, volume em `/app/dados`
