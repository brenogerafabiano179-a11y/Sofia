const env = process.env;
const num = (v, padrao) => (v === undefined || v === '' ? padrao : Number(v));
const lista = (v, padrao) => (v || padrao).split(',').map(Number);

export const cfg = {
  porta: num(env.PORT, 3000),
  evoUrl: env.EVOLUTION_URL || 'http://evolution:8080',
  evoKey: env.EVOLUTION_API_KEY || '',
  instancia: env.INSTANCIA || 'suporte',
  webhookUrl: env.WEBHOOK_URL || 'http://suporte:3000/webhook',

  anthropicKey: env.ANTHROPIC_API_KEY || '',
  modelo: env.MODELO || 'claude-haiku-5-5',
  mockIA: env.MOCK_IA === '1',
  // Um número só, duas áreas. O nome aparece no topo de cada resposta.
  agentes: { sofia: { nome: env.NOME_COMERCIAL || 'Sofia', area: 'Comercial' }, clara: { nome: env.NOME_SUPORTE || 'Clara', area: 'Suporte' } },
  dono: env.DONO || 'Breno',

  // Porta de leitura do Veliora (Edge Function). Sem ela, o agente só responde.
  velioraUrl: env.VELIORA_URL || '',
  velioraToken: env.VELIORA_TOKEN || '',
  // Só acompanha clínicas cadastradas a partir desta data
  aPartirDe: Date.parse(env.A_PARTIR_DE || '2026-12-15T00:00:00-03:00'),

  adminToken: env.ADMIN_TOKEN || '',
  ntfyTopico: env.NTFY_TOPICO || '',
  painelUrl: env.PAINEL_URL || '',

  fuso: 'America/Sao_Paulo',
  // Responder: todos os dias, 24h (padrão)
  diasResposta: lista(env.DIAS_RESPOSTA, '0,1,2,3,4,5,6'),
  respostaInicio: num(env.RESPOSTA_INICIO, 0),
  respostaFim: num(env.RESPOSTA_FIM, 24),
  // Chamar por conta própria: só em horário comercial
  dias: lista(env.DIAS_UTEIS, '1,2,3,4,5,6'),
  disparoInicio: num(env.DISPARO_INICIO, 8),
  disparoFim: num(env.DISPARO_FIM, 18),
  disparoFimSabado: num(env.DISPARO_FIM_SABADO, 13),
  intervaloMin: num(env.INTERVALO_MIN, 6),
  jitterMin: num(env.JITTER_MIN, 3),
  // Por onde o WhatsApp conecta: 'casa' (PC do Breno), 'railway' ou 'extensao' (Chrome)
  rota: env.ROTA || 'casa',
  // Liga a prospecção sozinha só neste dia (AAAA-MM-DD)
  prospectarDia: env.PROSPECTAR_DIA || '',
  // Prospecção da Sofia: clínicas novas por dia (número recém-conectado começa devagar)
  limiteDia: num(env.LIMITE_DIA, 20),
  // Pesquisador: quantos leads à frente deixa prontos, quando buscar mais e o teto de gasto (US$ 10 a cada mil buscas)
  preparar: num(env.PREPARAR, 20),
  filaMinima: num(env.FILA_MINIMA, 200),
  limiteBuscasMes: num(env.LIMITE_BUSCAS_MES, 300),
  limiteFollowup: num(env.LIMITE_FOLLOWUP, 10),
  importarUrl: env.IMPORTAR_URL || '',
  debounceSeg: num(env.DEBOUNCE_SEG, 12),
  tickSeg: num(env.TICK_SEG, 3),
  maxRespostasHora: num(env.MAX_RESPOSTAS_HORA, 25),
  esperaConexaoMin: num(env.ESPERA_CONEXAO_MIN, 10),
  horasHumano: num(env.HORAS_HUMANO, 12),

  pastaDados: env.PASTA_DADOS || '/app/dados',
  pastaConhecimento: env.PASTA_CONHECIMENTO || '/app/conhecimento',
};
