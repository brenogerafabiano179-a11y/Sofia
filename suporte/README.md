# Agente de Suporte e Relacionamento (Veliora)
Responde clientes no WhatsApp 24h e acompanha as clínicas nos 7 dias de teste. Mesma base da Sofia.
- `src/acompanhamento.js`: quando e o que ele manda por conta própria
- `conhecimento/`: o que ele sabe. Mudou uma tela ou preço no Veliora, mude aqui
- `supabase/`: cópia da Edge Function `agente-suporte` e da tabela `prospeccao.atividades_agentes`
- Testes: `npm install && npm test`
- Railway: serviço `Suporte`, branch `suporte`, Root Directory `/suporte`, volume em `/app/dados`
