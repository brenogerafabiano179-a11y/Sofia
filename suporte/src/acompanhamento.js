// Mensagens que o agente manda por conta própria durante o teste de 7 dias.
// Textos fixos (sem IA): previsíveis e sem custo. A IA entra quando o cliente responde.
import { cfg } from './config.js';
import { saudacao } from './horario.js';

const HORA = 3600000, DIA = 24 * HORA;
const primeiroNome = (n) => {
  const p = String(n || '').trim().split(/\s+/).filter((x) => !/^(dra?\.?|doutora?)$/i.test(x))[0] || '';
  return p ? p[0].toUpperCase() + p.slice(1).toLowerCase() : '';
};
const limpa = (s) => String(s || '').replace(/[\r\n*_~`<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

// O que falta para a clínica começar a usar, na ordem em que ajuda mais
export function proximaTarefa(c) {
  if (!c.tratamentos) return 'cadastrar os tratamentos: menu Tratamentos → Novo tratamento, com nome, preço e duração. Comece só pelos 5 que vocês mais fazem';
  if (!c.pacientes) return 'trazer os pacientes: menu Pacientes → Importar pacientes. Aceita planilha do Excel ou CSV, e você confere tudo antes de salvar';
  if (!c.consultas) return 'marcar a primeira consulta: menu Agenda → Nova consulta';
  if (!c.connect) return 'ligar a Veliora Connect, que leva para a agenda a consulta combinada no WhatsApp Web: menu Configurações → aba Veliora Connect';
  return null;
}

// Ajudar a usar é com a Clara; assinar é venda, então é com a Sofia
export const agenteDaEtapa = (e) => (e === 'ultimo_dia' || e === 'pos_teste' ? 'sofia' : 'clara');

// Em que etapa a clínica está agora (ou null). Cada etapa tem sua janela e é enviada uma vez só.
export function etapaAtual(c, agora = Date.now()) {
  const criada = Date.parse(c.criada_em), fim = Date.parse(c.teste_ate);
  if (c.status !== 'trialing' || !(criada >= cfg.aPartirDe) || !fim) return null;
  const idade = agora - criada, resta = fim - agora;
  if (resta <= 0) return -resta >= 18 * HORA && -resta <= 3 * DIA ? 'pos_teste' : null;
  if (resta <= 30 * HORA) return 'ultimo_dia';
  if (idade < 10 * 60000) return null;
  if (idade < 1.5 * DIA) return 'boas_vindas';
  if (idade >= 2 * DIA && idade < 4 * DIA) return 'dia2';
  if (idade >= 4.5 * DIA) return 'dia5';
  return null;
}

export function textoDaEtapa(etapa, c) {
  const nome = primeiroNome(c.responsavel), oi = `${saudacao()}${nome ? ', ' + nome : ''}!`;
  const eu = `Aqui é a ${cfg.agentes[agenteDaEtapa(etapa)].nome}, do ${agenteDaEtapa(etapa) === 'sofia' ? 'comercial' : 'suporte'} do Veliora`;
  const clinica = limpa(c.nome), tarefa = proximaTarefa(c);
  switch (etapa) {
    case 'boas_vindas':
      return `${oi} ${eu}. Vi que você criou a conta da ${clinica} e vou te ajudar a deixar tudo pronto. Como vocês marcam as consultas hoje: caderno, planilha ou outro sistema?`;
    case 'dia2':
      return tarefa ? `${oi} ${eu}. O próximo passo para a ${clinica} é ${tarefa}. Se travar em alguma parte, me escreve aqui que eu te explico.`
        : `${oi} ${eu}. Vi que a ${clinica} já está com tudo configurado. O que está dando mais trabalho na rotina de vocês?`;
    case 'dia5':
      return tarefa ? `${oi} ${eu}. Para aproveitar bem os últimos dias do teste, falta ${tarefa}. Me conta o que está te impedindo que a gente resolve hoje.`
        : `${oi} ${eu}. Seu teste entra nos últimos dias. O que você achou do Veliora até aqui?`;
    case 'ultimo_dia':
      return `${oi} ${eu}. Seu teste grátis está terminando. Para continuar sem parar, clique em "Assinar agora" no aviso no topo do sistema. Tudo que você cadastrou continua guardado.`;
    case 'pos_teste':
      return `${oi} ${eu}. O teste da ${clinica} terminou, e seus dados continuam guardados. É só entrar no sistema e escolher um plano para voltar a usar na hora. O que faltou para o Veliora servir na rotina de vocês?`;
    default: return null;
  }
}
