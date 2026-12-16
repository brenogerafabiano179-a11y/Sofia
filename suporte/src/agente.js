import { cfg } from './config.js';
import * as db from './db.js';
import * as evo from './evolution.js';
import { gerarResposta, interpretar } from './ia.js';
import { agora, podeDisparar, podeResponder } from './horario.js';
import { agenteDaEtapa, etapaAtual, textoDaEtapa } from './acompanhamento.js';
import { textoAbertura } from './prospeccao.js';
import { sincronizar } from './veliora.js';
import { notificar } from './aviso.js';
import { ponteLigada, usaPonte } from './ponte.js';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN = 60000, HORA = 60 * MIN;
export const pausado = () => db.getEstado('pausado', '0') === '1';
export const acompanhando = () => db.getEstado('acompanhar', '0') === '1'; // começa desligado
export const prospectando = () => db.getEstado('prospectar', '0') === '1'; // começa desligado
const nomeDe = (ct) => db.getClinica(ct.clinica_id)?.nome || db.getLead(ct.numero)?.empresa || ct.nome || 'contato sem cadastro';
const texto1 = (v, padrao) => (typeof v === 'string' ? v : padrao);

let conexao = { estado: 'desconhecido', em: 0 };
export async function estadoConexao(forcar = false) {
  if (forcar || Date.now() - conexao.em > MIN) {
    let estado = 'erro';
    try { estado = await evo.estadoConexao(); } catch (e) { console.error('[conexao]', e.message); }
    conexao = { estado, em: Date.now() };
  }
  return conexao.estado;
}

// O nome de quem fala vai no topo da primeira mensagem de cada resposta
async function enviar(numero, texto, agente, comNome = true) {
  const id = await evo.enviarTexto(numero, comNome ? `*${cfg.agentes[agente].nome}*\n${texto}` : texto, Math.min(6000, 1200 + texto.length * 20));
  db.marcarVisto(id);
  db.addMensagem(numero, 'ia', texto, agente);
}

// ---------- responder ----------
const falhas = new Map(); // numero -> { n, ate }
async function passarParaHumano(ct, motivo) {
  db.atualizar(ct.numero, { status: 'humano', humano_em: Date.now(), aviso_humano_em: Date.now() });
  db.registrar(db.agenteDe(ct), 'humano', nomeDe(ct), motivo);
  await notificar(`🙋 ${nomeDe(ct)} precisa de você`, motivo, { prioridade: 'high', caminho: `/conversa/${ct.numero}` });
}

async function responder(ct) {
  const f = falhas.get(ct.numero);
  if (f && Date.now() < f.ate) return;
  // Robô conversando com robô: para antes de virar um laço sem fim
  if (db.respostasRecentes(ct.numero, Date.now() - HORA) >= cfg.maxRespostasHora)
    return passarParaHumano(ct, 'Conversa longa demais em uma hora. Pode ser um robô do outro lado.');

  const marca = db.ultimoId(ct.numero);
  const contato = db.garantirContato(ct.numero);
  const clinica = db.getClinica(contato.clinica_id), lead = db.getLead(ct.numero), hist = db.historico(ct.numero);
  let agente = db.agenteDe(contato), r;
  try {
    r = interpretar(await gerarResposta(agente, contato, clinica, lead, hist));
    // Assunto da colega: ela responde na hora, na mesma rodada. No máximo uma passagem por resposta.
    if (r.etiquetas.VENDAS || r.etiquetas.SUPORTE) {
      const outra = r.etiquetas.VENDAS ? 'sofia' : 'clara';
      if (outra !== agente) {
        agente = outra;
        r = interpretar(await gerarResposta(agente, contato, clinica, lead, hist));
      }
    }
  } catch (e) {
    const n = (f?.n || 0) + 1;
    falhas.set(ct.numero, { n, ate: Date.now() + Math.min(30, 2 ** n) * MIN });
    console.error(`[ia] erro (${n}):`, e.message);
    if (n === 3) await notificar('⚠️ O atendimento não está conseguindo responder', 'A IA falhou 3 vezes seguidas. Confira a chave e o saldo da Anthropic.', { prioridade: 'high' });
    return;
  }
  falhas.delete(ct.numero);
  // Chegou mensagem nova ou você assumiu enquanto a IA pensava: descarta
  if (db.ultimoId(ct.numero) !== marca || db.getContato(ct.numero).status !== 'ia') return;

  const { partes, etiquetas } = r, nomeAg = cfg.agentes[agente].nome;
  if (etiquetas.ESPERAR) return void db.atualizar(ct.numero, { ultimo_papel: 'espera' }); // aguarda uma pessoa responder
  if (!partes.length) return passarParaHumano(contato, `${nomeAg} não soube o que responder.`);
  if (agente !== db.agenteDe(contato)) {
    db.atualizar(ct.numero, { area: agente });
    contato.area = agente;
    db.registrar(agente, 'passagem', nomeDe(contato), `${nomeAg} assumiu a conversa`);
  }
  for (const [i, p] of partes.entries()) {
    if (i) await esperar(1000 + Math.random() * 1200);
    if (db.getContato(ct.numero).status !== 'ia') return;
    await enviar(ct.numero, p, agente, i === 0);
  }
  db.registrar(agente, 'resposta', nomeDe(contato), agente === 'sofia' ? 'respondeu um interessado' : 'respondeu uma dúvida');

  const link = { caminho: `/conversa/${ct.numero}` };
  if (etiquetas.SUGESTAO) {
    db.registrar(agente, 'sugestao', nomeDe(contato), texto1(etiquetas.SUGESTAO, 'pediu uma função nova'));
    await notificar('💡 Sugestão de cliente', `${nomeDe(contato)}: ${texto1(etiquetas.SUGESTAO, 'pediu uma função nova')}`, link);
  }
  if (etiquetas.DUVIDA) await notificar('❓ Pergunta fora do material', `${nomeDe(contato)} perguntou algo que ${nomeAg} não sabe. Veja a conversa.`, link);
  if (etiquetas.NOME && lead && texto1(etiquetas.NOME, '').length < 60) db.atualizarLead(ct.numero, { nome: texto1(etiquetas.NOME, lead.nome) });
  if (etiquetas.FECHADO) {
    if (lead) db.atualizarLead(ct.numero, { status: 'link_enviado' });
    db.registrar(agente, 'link', nomeDe(contato), 'recebeu o link e vai se cadastrar ou assinar');
    await notificar('✅ Venda andando', `${nomeDe(contato)} recebeu o link e disse que vai fazer.`, link);
  }
  if (etiquetas.PERDIDO) {
    if (lead) db.atualizarLead(ct.numero, { status: 'perdido', obs: `perdido: ${texto1(etiquetas.PERDIDO, 'sem interesse')}`.slice(0, 160) });
    db.registrar(agente, 'perdido', nomeDe(contato), texto1(etiquetas.PERDIDO, 'sem interesse'));
  }
  if (etiquetas.OPTOUT) {
    db.atualizar(ct.numero, { status: 'optout' });
    if (lead) db.atualizarLead(ct.numero, { status: 'optout' });
    db.registrar(agente, 'optout', nomeDe(contato), 'pediu para não receber mensagens');
  } else if (etiquetas.HUMANO) await passarParaHumano(contato, texto1(etiquetas.HUMANO, 'Pediu atendimento humano.'));
}

// ---------- acompanhar o teste ----------
async function acompanhar() {
  for (const c of db.todasClinicas()) {
    const etapa = etapaAtual(c);
    if (!etapa) continue;
    const passos = db.passosDe(c.id);
    if (passos.some((p) => p.passo === etapa || p.passo === 'parar')) continue;
    const chamadas = passos.filter((p) => !p.passo.startsWith('aviso'));
    if (chamadas.length && Date.now() - chamadas.at(-1).em < 20 * HORA) continue;

    const tel = db.normalizarTelefone(c.telefone);
    if (tel.length < 12 || !db.clinicaPorTelefone(tel)) {
      db.marcarPasso(c.id, 'parar');
      await notificar('📵 Sem WhatsApp para acompanhar', `${c.nome}: o telefone do cadastro não serve. Fale com a clínica por e-mail.`);
      continue;
    }
    const [r] = await evo.verificarNumeros([tel]);
    if (!r?.exists) {
      db.marcarPasso(c.id, 'parar');
      db.registrar('clara', 'sem_whatsapp', c.nome, 'o telefone do cadastro não tem WhatsApp');
      await notificar('📵 Sem WhatsApp para acompanhar', `${c.nome}: o telefone do cadastro não tem WhatsApp.`);
      continue;
    }
    const numero = String(r.jid || r.number || tel).split('@')[0];
    const ct = db.garantirContato(numero, c.responsavel || '');
    if (ct.status !== 'ia') continue;
    if (ct.ultima_msg_em && Date.now() - ct.ultima_msg_em < 3 * HORA) continue; // já está em conversa

    // Duas chamadas sem nenhuma resposta: para de insistir e passa a bola para você
    const respondeu = db.historico(numero, 200).some((m) => m.papel === 'cliente');
    if (chamadas.length >= 2 && !respondeu) {
      db.marcarPasso(c.id, 'parar');
      db.registrar('clara', 'sem_resposta', c.nome, 'não respondeu a 2 mensagens');
      await notificar('📞 Vale uma ligação sua', `${c.nome} não respondeu a 2 mensagens e o teste está correndo.`, { prioridade: 'high' });
      continue;
    }
    // Marca antes de enviar: se algo falhar no meio, nunca manda em dobro
    if (!db.marcarPasso(c.id, etapa)) continue;
    const agente = agenteDaEtapa(etapa);
    await enviar(numero, textoDaEtapa(etapa, c), agente);
    db.atualizar(numero, { area: agente === 'sofia' ? 'sofia' : null }); // quem chamou continua a conversa
    db.registrar(agente, 'acompanhamento', c.nome, `mandou a mensagem "${etapa}"`);
    return true;
  }
  return false;
}

// ---------- prospectar (Sofia) ----------
async function prospectar() {
  if (db.chamadosNoDia(agora().data) >= cfg.limiteDia) return false;
  // Sem conferir a lista do Veliora há pouco tempo, não arrisca chamar quem já foi abordado
  if (cfg.velioraUrl && Date.now() - Number(db.getEstado('cruzou_em', 0)) > 15 * MIN) return false;
  for (let i = 0; i < 5; i++) { // pula número sem WhatsApp sem gastar o intervalo
    const l = db.proximoLead();
    if (!l) return false;
    if (db.clinicaPorTelefone(l.telefone)) { db.atualizarLead(l.telefone, { status: 'cliente' }); continue; }
    const [r] = await evo.verificarNumeros([l.telefone]);
    if (!r?.exists) { db.atualizarLead(l.telefone, { status: 'invalido' }); continue; }
    const numero = String(r.jid || r.number || l.telefone).split('@')[0];
    const ct = db.garantirContato(numero);
    if (ct.ultima_msg_em || ct.status !== 'ia') { db.atualizarLead(l.telefone, { status: ct.status === 'optout' ? 'optout' : 'conversando' }); continue; }
    db.atualizarLead(l.telefone, { status: 'chamado', contatado_em: Date.now(), contatado_dia: agora().data }); // antes de enviar: nunca em dobro
    await enviar(numero, textoAbertura(l), 'sofia');
    db.registrar('sofia', 'abordagem', l.empresa || l.nome, `chamou uma clínica de ${l.cidade || 'cidade não informada'}`);
    return true;
  }
  return false;
}

// ---------- vigia da conexão ----------
let foraDesde = null, ultimoAviso = 0, avisou = false, conectado = false;
async function vigiar(estado) {
  if (estado === 'open') {
    db.setEstado('ja_conectou', '1');
    // Acabou de conectar: espera 10 minutos antes de chamar alguém (dá tempo de testar)
    if (!conectado) { conectado = true; db.setEstado('proximo', Math.max(Number(db.getEstado('proximo', 0)), Date.now() + cfg.esperaConexaoMin * MIN)); console.log('[conexao] WhatsApp conectado'); }
    if (avisou) await notificar('✅ WhatsApp do Veliora voltou', 'O WhatsApp da Sofia e da Clara reconectou.');
    foraDesde = null; avisou = false;
    return;
  }
  if (db.getEstado('ja_conectou') !== '1') return; // ainda não foi conectado pela primeira vez
  foraDesde ??= Date.now();
  // Caiu durante a prospecção: desliga, para não insistir quando voltar
  if (conectado) { conectado = false; console.log('[conexao] WhatsApp caiu:', estado); if (prospectando()) { db.setEstado('prospectar', '0'); db.registrar('sofia', 'parada', 'Prospecção', 'desligada porque o WhatsApp desconectou'); } }
  if (Date.now() - foraDesde < 2 * MIN || Date.now() - ultimoAviso < 2 * HORA) return;
  ultimoAviso = Date.now(); avisou = true;
  if (usaPonte() && !ponteLigada()) return void notificar('🖥️ O PC de casa está fora do ar', 'Sofia e Clara estão sem WhatsApp. Veja se o computador, a máquina Veliora e a internet estão ligados.', { prioridade: 'high' });
  await notificar('⚠️ WhatsApp do Veliora desconectou', 'Sofia e Clara estão fora do ar. Atenda pelo celular e não insista em reconectar.', { prioridade: 'high' });
}

// ---------- ciclo ----------
let rodando = false;
export async function ciclo() {
  if (rodando) return;
  rodando = true;
  try {
    await sincronizar();
    const dia = db.getEstado('auto_dia'); // prospecção de um dia só: desliga no dia seguinte
    if (dia && dia < agora().data) { db.setEstado('prospectar', '0'); db.setEstado('auto_dia', ''); }
    if (pausado()) return;
    const estado = await estadoConexao();
    await vigiar(estado);
    if (estado !== 'open') return;
    if (podeResponder()) for (const ct of db.pendentes(Date.now() - cfg.debounceSeg * 1000)) {
      try { await responder(ct); } catch (e) { console.error('[resposta]', e.message); }
    }
    // Um relógio só para as duas: no máximo uma conversa nova a cada 6 minutos no número. Cliente vem antes.
    if ((acompanhando() || prospectando()) && podeDisparar() && Date.now() >= Number(db.getEstado('proximo', '0'))) {
      db.setEstado('proximo', Date.now() + (cfg.intervaloMin + Math.random() * cfg.jitterMin) * MIN);
      const chamou = (acompanhando() && (await acompanhar())) || (prospectando() && (await prospectar()));
      if (!chamou) db.setEstado('proximo', Date.now() + MIN);
    }
  } catch (e) { console.error('[ciclo]', e.message); }
  finally { rodando = false; }
}

// ---------- mensagens que chegam ----------
function abrir(m = {}) { return m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m; }
function extrairTexto(m) {
  const x = abrir(m);
  return x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption || x.videoMessage?.caption
    || x.documentWithCaptionMessage?.message?.documentMessage?.caption || x.buttonsResponseMessage?.selectedDisplayText || x.listResponseMessage?.title || '';
}
function tipoMidia(m) {
  const x = abrir(m);
  if (x.audioMessage) return 'um áudio';
  if (x.imageMessage) return 'uma imagem';
  if (x.videoMessage) return 'um vídeo';
  if (x.documentMessage || x.documentWithCaptionMessage) return 'um documento';
  if (x.stickerMessage) return 'uma figurinha';
  return null;
}

export function receberWebhook(corpo) {
  if (String(corpo?.event || '').toLowerCase().replace('_', '.') !== 'messages.upsert') return;
  if (corpo.instance && corpo.instance !== cfg.instancia) return;
  for (const m of [].concat(corpo.data || [])) {
    try { processar(m); } catch (e) { console.error('[webhook]', e.message); }
  }
}

function processar(m) {
  const key = m?.key;
  if (!key?.remoteJid || !key.id) return;
  let jid = key.remoteJid;
  if (jid.endsWith('@lid')) jid = key.remoteJidAlt || key.senderPn || jid;
  if (!jid.endsWith('@s.whatsapp.net')) return; // ignora grupos, status e canais
  const numero = jid.split('@')[0].split(':')[0];
  const texto = extrairTexto(m.message).slice(0, 4000), midia = tipoMidia(m.message);
  if (!texto && !midia) return; // reação, confirmação de leitura etc.

  if (key.fromMe) {
    // Você respondeu pelo celular: a IA sai dessa conversa. Espera o id do envio da própria IA ser gravado.
    setTimeout(() => {
      if (db.foiVisto(key.id) || db.textoRecenteDaIa(numero, texto.replace(/^\*[^*\n]{1,30}\*\n/, ''))) return;
      db.marcarVisto(key.id);
      const ct = db.garantirContato(numero);
      db.addMensagem(numero, 'humano', texto || `[você mandou ${midia}]`);
      if (ct.status !== 'optout') db.atualizar(numero, { status: 'humano', humano_em: Date.now() });
    }, 8000);
    return;
  }
  if (!db.marcarVisto(key.id)) return; // a Evolution às vezes entrega repetido
  const ct = db.garantirContato(numero, m.pushName || '');
  if (!ct.nome && m.pushName) db.atualizar(numero, { nome: m.pushName });
  db.addMensagem(numero, 'cliente', midia && midia !== 'uma figurinha' ? `[a pessoa mandou ${midia}]${texto ? ' ' + texto : ''}` : texto || '[figurinha]');
  const lead = db.getLead(numero);
  if (lead && ['novo', 'chamado', 'perdido', 'optout'].includes(lead.status)) db.atualizarLead(numero, { status: 'conversando' });
  if (ct.status === 'optout') db.atualizar(numero, { status: 'ia' }); // ela voltou a chamar por conta própria
  if (ct.status === 'humano') {
    if (Date.now() - (ct.humano_em || 0) > cfg.horasHumano * HORA) db.atualizar(numero, { status: 'ia' });
    else if (Date.now() - (ct.aviso_humano_em || 0) > 30 * MIN) {
      db.atualizar(numero, { aviso_humano_em: Date.now() });
      notificar(`💬 ${nomeDe(ct)} escreveu de novo`, 'A conversa está com você.', { prioridade: 'high', caminho: `/conversa/${numero}` });
    }
  }
  evo.marcarComoLida(key.remoteJid, key.id);
}
