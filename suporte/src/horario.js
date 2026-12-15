import { cfg } from './config.js';

const DIAS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// Data/hora local de Brasília, independente do fuso do servidor
export function agora() {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: cfg.fuso, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false,
  }).formatToParts(new Date());
  const p = Object.fromEntries(partes.map((x) => [x.type, x.value]));
  return {
    dia: DIAS[p.weekday],
    hora: (Number(p.hour) % 24) + Number(p.minute) / 60,
    data: `${p.year}-${p.month}-${p.day}`,
    texto: `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`,
  };
}

const dentro = (dias, ini, fim) => {
  const a = agora();
  return dias.includes(a.dia) && a.hora >= ini && a.hora < fim;
};

// Sábado tem horário próprio (padrão 8h às 13h)
export const podeDisparar = () =>
  dentro(cfg.dias, cfg.disparoInicio, agora().dia === 6 ? cfg.disparoFimSabado : cfg.disparoFim);
export const podeResponder = () => dentro(cfg.diasResposta, cfg.respostaInicio, cfg.respostaFim);

export function saudacao() {
  const h = agora().hora;
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}
