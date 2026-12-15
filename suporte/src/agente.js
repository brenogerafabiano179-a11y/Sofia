import { cfg } from './config.js';
import * as db from './db.js';
import * as evo from './evolution.js';
import { gerarResposta, interpretar } from './ia.js';
import { podeDisparar, podeResponder } from './horario.js';
import { etapaAtual, textoDaEtapa } from './acompanhamento.js';
import { sincronizar } from './veliora.js';
import { notificar } from './aviso.js';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN = 60000, HORA = 60 * MIN;
export const pausado = () => db.getEstado('pausado', '0') === '1';
export const acompanhando = () => db.getEstado('acompanhar', '0') === '1'; // começa desligado
const nomeDe = (ct) => db.getClinica(ct.clinica_id)?.nome || ct.nome || 'contato sem cadastro';

let conexao = { estado: 'desconhecido', em: 0 };
export async function estadoConexao(forcar = false) {
  if (forcar || Date.now() - conexao.em > MIN) {
    let estado = 'erro';
    try { estado = await evo.estadoConexao(); } catch (e) { console.error('[conexao]', e.message); }
    conexao = { estado, em: Date.now() };
  }
  return conexao.estado;
}

async function enviar(numero, texto) {
  const id = await evo.enviarTexto(numero, texto, Math.min(6000, 1200 + texto.length * 20));
  db.marcarVisto(id);
  db.addMensagem(numero, 'ia', texto);
}

// ---------- responder ----------
const falhas = new Map(); // numero -> { n, ate }
async function passarParaHumano(ct, motivo) {
  db.atualizar(ct.numero, { status: 'humano', humano_em: Date.now(), aviso_humano_em: Date.now() });
  db.registrar('humano', nomeDe(ct), motivo);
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
  let saida;
  try { saida = await gerarResposta(contato, db.getClinica(contato.clinica_id), db.historico(ct.numero)); }
  catch (e) {
    const n = (f?.n || 0) + 1;
    falhas.set(ct.numero, { n, ate: Date.now() + Math.min(30, 2 ** n) * MIN });
    console.error(`[ia] erro (${n}):`, e.message);
    if (n === 3) await notificar('⚠️ Suporte não está conseguindo responder', 'A IA falhou 3 vezes seguidas. Confira a chave e o saldo da Anthropic.', { prioridade: 'high' });
    return;
  }
  falhas.delete(ct.numero);
  // Chegou mensagem nova ou você assumiu enquanto a IA pensava: descarta
  if (db.ultimoId(ct.numero) !== marca || db.getContato(ct.numero).status !== 'ia') return;

  const { partes, etiquetas } = interpretar(saida);
  if (!partes.length) return passarParaHumano(ct, 'A IA não soube o que responder.');
  for (const [i, p] of partes.entries()) {
    if (i) await esperar(1000 + Math.random() * 1200);
    if (db.getContato(ct.numero).status !== 'ia') return;
    await enviar(ct.numero, p);
  }
  db.registrar('resposta', nomeDe(contato), 'respondeu uma dúvida no WhatsApp');
  if (etiquetas.SUGESTAO) {
    db.registrar('sugestao', nomeDe(contato), etiquetas.SUGESTAO === true ? 'pediu uma função nova' : etiquetas.SUGESTAO);
    await notificar('💡 Sugestão de cliente', `${nomeDe(contato)}: ${etiquetas.SUGESTAO === true ? 'pediu uma função nova' : etiquetas.SUGESTAO}`, { caminho: `/conversa/${ct.numero}` });
  }
  if (etiquetas.OPTOUT) { db.atualizar(ct.numero, { status: 'optout' }); db.registrar('optout', nomeDe(contato), 'pediu para não receber mensagens'); }
  else if (etiquetas.HUMANO) await passarParaHumano(contato, etiquetas.HUMANO === true ? 'Pediu atendimento humano.' : etiquetas.HUMANO);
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
      db.registrar('sem_whatsapp', c.nome, 'o telefone do cadastro não tem WhatsApp');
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
      db.registrar('sem_resposta', c.nome, 'não respondeu a 2 mensagens');
      await notificar('📞 Vale uma ligação sua', `${c.nome} não respondeu a 2 mensagens e o teste está correndo.`, { prioridade: 'high' });
      continue;
    }
    // Marca antes de enviar: se algo falhar no meio, nunca manda em dobro
    if (!db.marcarPasso(c.id, etapa)) continue;
    await enviar(numero, textoDaEtapa(etapa, c));
    db.registrar('acompanhamento', c.nome, `mandou a mensagem "${etapa}"`);
    return true;
  }
  return false;
}

// ---------- vigia da conexão ----------
let foraDesde = null, ultimoAviso = 0, avisou = false;
async function vigiar(estado) {
  if (estado === 'open') {
    db.setEstado('ja_conectou', '1');
    if (avisou) await notificar('✅ Suporte voltou', 'O WhatsApp do suporte reconectou.');
    foraDesde = null; avisou = false;
    return;
  }
  if (db.getEstado('ja_conectou') !== '1') return; // ainda não foi conectado pela primeira vez
  foraDesde ??= Date.now();
  if (Date.now() - foraDesde < 2 * MIN || Date.now() - ultimoAviso < 2 * HORA) return;
  ultimoAviso = Date.now(); avisou = true;
  await notificar('⚠️ Suporte desconectou', 'O WhatsApp do suporte está fora do ar. Abra o painel para reconectar.', { prioridade: 'high' });
}

// ---------- ciclo ----------
let rodando = false;
export async function ciclo() {
  if (rodando) return;
  rodando = true;
  try {
    await sincronizar();
    if (pausado()) return;
    const estado = await estadoConexao();
    await vigiar(estado);
    if (estado !== 'open') return;
    if (podeResponder()) for (const ct of db.pendentes(Date.now() - cfg.debounceSeg * 1000)) {
      try { await responder(ct); } catch (e) { console.error('[resposta]', e.message); }
    }
    if (acompanhando() && podeDisparar() && Date.now() >= Number(db.getEstado('proximo', '0'))) {
      db.setEstado('proximo', Date.now() + (cfg.intervaloMin + Math.random() * cfg.jitterMin) * MIN);
      if (!(await acompanhar())) db.setEstado('proximo', Date.now() + MIN);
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
      if (db.foiVisto(key.id) || db.textoRecenteDaIa(numero, texto)) return;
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
