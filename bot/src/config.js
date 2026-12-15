const env = process.env;
const num = (v, padrao) => (v === undefined || v === '' ? padrao : Number(v));

export const cfg = {
  porta: num(env.PORT || env.PORTA, 3000),
  evoUrl: env.EVOLUTION_URL || 'http://evolution:8080',
  evoKey: env.EVOLUTION_API_KEY || '',
  instancia: env.INSTANCIA || 'sdr',
  webhookUrl: env.WEBHOOK_URL || 'http://bot:3000/webhook',

  anthropicKey: env.ANTHROPIC_API_KEY || '',
  modelo: env.MODELO || 'claude-haiku-5-5',
  mockIA: env.MOCK_IA === '1',
  nomeVendedor: env.NOME_VENDEDOR || 'Sofia',
  cargo: env.CARGO || 'Gerente de Vendas',
  empresa: env.EMPRESA || 'Growthfy Tech',
  dono: env.DONO || 'Breno',

  adminToken: env.ADMIN_TOKEN || '',
  numeroAviso: (env.NUMERO_AVISO || '').replace(/\D/g, ''),
  responderDesconhecidos: env.RESPONDER_DESCONHECIDOS !== '0',

  fuso: 'America/Sao_Paulo',
  dias: (env.DIAS_UTEIS || '1,2,3,4,5').split(',').map(Number),
  diasResposta: (env.DIAS_RESPOSTA || env.DIAS_UTEIS || '1,2,3,4,5').split(',').map(Number),
  disparoInicio: num(env.DISPARO_INICIO, 8),
  disparoFim: num(env.DISPARO_FIM, 18),
  disparoFimSabado: num(env.DISPARO_FIM_SABADO, 13),
  respostaInicio: num(env.RESPOSTA_INICIO, 8),
  respostaFim: num(env.RESPOSTA_FIM, 18),
  intervaloMin: num(env.INTERVALO_MIN, 6),
  jitterMin: num(env.JITTER_MIN, 3),
  limiteDia: num(env.LIMITE_DIA, 55),
  // DISPAROS=0 desliga as aberturas de conversa (ela continua respondendo quem chamar)
  disparosAtivos: env.DISPAROS !== '0',
  debounceSeg: num(env.DEBOUNCE_SEG, 20),
  tickSeg: num(env.TICK_SEG, 3),

  msgAbertura: env.MSG_ABERTURA || '{saudacao}! Falo com {nome}?',
  msgAberturaSemNome: env.MSG_ABERTURA_SEM_NOME || '{saudacao}! Falo com o responsável pela {empresa}?',

  pastaDados: env.PASTA_DADOS || '/app/dados',
  pastaConhecimento: env.PASTA_CONHECIMENTO || '/app/conhecimento',
};
