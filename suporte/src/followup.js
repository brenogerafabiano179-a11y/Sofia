// Follow-up da Sofia: textos fixos, sem IA, no máximo 2 por silêncio. Quando a pessoa responde, a IA assume.
import { saudacao } from './horario.js';
import { nomeDaPessoa } from './prospeccao.js';

const DIA = 86400000;
export const LINK = 'https://www.getveliora.tech/pt-BR/cadastro';
const limpo = (s) => String(s || '').replace(/[\r\n*_~`]/g, ' ').trim().slice(0, 60);

// Espera antes de cada follow-up, conforme a situação
const ESPERA = { chamado: [2 * DIA, 3 * DIA], conversando: [1 * DIA, 3 * DIA], link_enviado: [1 * DIA, 3 * DIA] };

// Só o robô da clínica respondeu: para nós, ninguém respondeu ainda
export const situacao = (contato, lead) => (contato.ultimo_papel === 'espera' ? 'chamado' : lead.status);

export function followupDevido(contato, lead, agora = Date.now()) {
  const s = situacao(contato, lead), n = contato.followups || 0;
  if (!ESPERA[s] || !['ia', 'espera'].includes(contato.ultimo_papel)) return null;
  const parado = agora - contato.ultima_msg_em;
  if (n >= 2) return parado >= 4 * DIA ? 'encerrar' : null;
  return parado >= ESPERA[s][n] ? { s, n } : null;
}

export function textoFollowup({ s, n }, lead) {
  const p = limpo(nomeDaPessoa(lead)), oi = `${saudacao()}${p ? ', ' + p : ''}!`, clinica = limpo(lead.empresa);
  if (n === 1) return s === 'link_enviado'
    ? `${oi} Seu teste de 7 dias do Veliora continua disponível: ${LINK}\nO que está faltando para vocês começarem?`
    : `${oi} Vou te mandar o link para vocês testarem o Veliora 7 dias grátis, sem cartão: ${LINK}\nQual sistema vocês usam hoje para a agenda?`;
  if (s === 'chamado') return `${oi} Aqui é do comercial do Veliora, sistema para clínicas odontológicas. Quando a recepção combina uma consulta no WhatsApp, ela entra na agenda com um clique, sem digitar de novo. Quem cuida da agenda ${clinica ? 'na ' + clinica : 'aí na clínica'}?`;
  if (s === 'link_enviado') return `${oi} Conseguiu criar sua conta no Veliora? Leva uns 2 minutos: ${LINK}\nSe travar em algum passo, me escreve aqui.`;
  return `${oi} Ficou alguma dúvida sobre o Veliora? Me conta como vocês marcam as consultas hoje que eu te mostro por onde começar.`;
}
