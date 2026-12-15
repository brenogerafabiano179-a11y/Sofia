import { cfg } from './config.js';
import * as db from './db.js';
import * as evo from './evolution.js';
import { gerarResposta, interpretar } from './ia.js';
import { agora, podeDisparar, podeResponder, saudacao } from './horario.js';
import { notificar, linkReconectar } from './aviso.js';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const tempoDigitando = (t) => Math.min(6000, 1200 + t.length * 30);
const numeroDoLead = (lead) => lead.wa || lead.telefone;

export const pausado = () => db.getEstado('pausado', '0') === '1';
export const pausar = (sim) => db.setEstado('pausado', sim ? '1' : '0');

// ---------- conexão (cache de 60s) ----------
let conexao = { estado: 'desconhecido', em: 0 };
export async function estadoConexao(forcar = false) {
  if (forcar || Date.now() - conexao.em > 60000) {
    try { conexao = { estado: await evo.estadoConexao(), em: Date.now() }; }
    catch (e) { conexao = { estado: 'erro', em: Date.now() }; console.error('[conexao]', e.message); }
  }
  return conexao.estado;
}

// ---------- envio ----------
async function enviar(lead, texto) {
  const id = await evo.enviarTexto(numeroDoLead(lead), texto, tempoDigitando(texto));
  db.registrarEnviado(id);
  db.addMensagem(lead.telefone, 'bot', texto);
}

async function avisarBreno(texto) {
  await notificar('Sofia', texto);
  if (!cfg.numeroAviso) return;
  try { db.registrarEnviado(await evo.enviarTexto(cfg.numeroAviso, texto, 500)); }
  catch (e) { console.error('[aviso]', e.message); }
}

const PARECE_EMPRESA = /cl[ií]nica|odonto|consult[oó]rio|sorriso|dental|dente|centro|instituto|ltda|me\b|eireli|oral|implant|ortodont/i;

// "Dra. Ana" -> "a Dra. Ana", "Dr. João" -> "o Dr. João", "Ana" -> "Ana"
function comArtigo(nome) {
  if (/^(dra\.?|doutora)\s/i.test(nome)) return 'a ' + nome;
  if (/^(dr\.?|doutor)\s/i.test(nome)) return 'o ' + nome;
  return nome;
}

// A coluna "nome" às vezes vem com o nome da clínica: aí trata como empresa
export function nomeDaPessoa(lead) {
  const n = (lead.nome || '').trim();
  return n && !PARECE_EMPRESA.test(n) ? n : '';
}

function montarAbertura(lead) {
  const pessoa = nomeDaPessoa(lead);
  const empresa = lead.empresa || (lead.nome && !pessoa ? lead.nome : '') || 'clínica';
  const modelo = pessoa ? cfg.msgAbertura : cfg.msgAberturaSemNome;
  return modelo
    .replaceAll('{saudacao}', saudacao())
    .replaceAll('{nome}', comArtigo(pessoa))
    .replaceAll('{empresa}', empresa)
    .replace(/\s+/g, ' ').trim();
}

// ---------- abrir conversa nova (respeita o intervalo) ----------
async function dispararProximo() {
  // Pula números sem WhatsApp sem gastar o intervalo (checar número não abre conversa)
  for (let tentativas = 0; tentativas < 5; tentativas++) {
    const lead = db.proximoLeadNovo();
    if (!lead) return false;
    const [r] = await evo.verificarNumeros([lead.telefone]);
    if (!r?.exists) {
      db.atualizar(lead.telefone, { status: 'invalido' });
      console.log(`[disparo] ${lead.telefone} sem WhatsApp, pulando`);
      continue;
    }
    lead.wa = String(r.jid || r.number || lead.telefone).split('@')[0];
    db.atualizar(lead.telefone, { wa: lead.wa });
    // Se alguém já tinha essa conversa aberta (ex.: chamou antes), não manda abertura
    const outro = db.getLead(lead.wa);
    if (outro && outro.telefone !== lead.telefone) {
      db.atualizar(lead.telefone, { status: 'invalido', obs: `duplicado de ${outro.telefone}` });
      continue;
    }
    const texto = montarAbertura(lead);
    await enviar(lead, texto);
    const a = agora();
    db.atualizar(lead.telefone, { status: 'aguardando', contatado_em: Date.now(), contatado_dia: a.data });
    console.log(`[disparo] abertura enviada para ${lead.nome || lead.telefone}: "${texto}"`);
    return true;
  }
  return false;
}

// ---------- responder ----------
async function responder(lead) {
  const marca = lead.ultima_msg_em;
  const hist = db.historico(lead.telefone, 40);
  const saida = await gerarResposta(lead, hist);

  // Chegou mensagem nova enquanto a IA pensava? Descarta e responde tudo junto no próximo ciclo
  const atual = db.getLead(lead.telefone);
  if (atual.ultima_msg_em !== marca || db.STATUS_SEM_RESPOSTA.includes(atual.status)) return;

  const { partes, etiquetas } = interpretar(saida);
  for (const [i, parte] of partes.entries()) {
    if (i > 0) await esperar(1200 + Math.random() * 1500);
    await enviar(lead, parte);
  }
  if (!partes.length) db.atualizar(lead.telefone, { ultimo_papel: 'bot' });

  const quem = `${lead.nome || ''} ${lead.empresa ? '(' + lead.empresa + ')' : ''} wa.me/${numeroDoLead(lead)}`.trim();
  if (typeof etiquetas.NOME === 'string' && etiquetas.NOME.length < 60) {
    // Descobriu o nome do dentista: guarda (e a clínica vai para "empresa" se ainda não estiver lá)
    const campos = { nome: etiquetas.NOME };
    if (!lead.empresa && lead.nome && !nomeDaPessoa(lead)) campos.empresa = lead.nome;
    db.atualizar(lead.telefone, campos);
    console.log(`[nome] ${lead.telefone}: ${etiquetas.NOME}`);
  }
  if (etiquetas.DUVIDA) {
    // Ela segue vendendo; você só fica sabendo pra completar a pasta conhecimento
    await avisarBreno(`❓ ${cfg.nomeVendedor}: ${quem} perguntou algo que não está no material:\n"${etiquetas.DUVIDA === true ? '-' : etiquetas.DUVIDA}"\nSe quiser, coloque a resposta na pasta conhecimento.`);
  }
  if (etiquetas.HUMANO) {
    db.atualizar(lead.telefone, { status: 'humano' });
  } else if (etiquetas.OPTOUT) {
    db.atualizar(lead.telefone, { status: 'optout' });
  } else if (etiquetas.FECHADO) {
    db.atualizar(lead.telefone, { status: 'fechado' });
    await avisarBreno(`✅ ${cfg.nomeVendedor}: ${quem} recebeu o link do teste / se cadastrou.`);
  } else if (etiquetas.PERDIDO) {
    db.atualizar(lead.telefone, { status: 'perdido', obs: `${lead.obs || ''} | perdido: ${etiquetas.PERDIDO}`.trim() });
  }
  console.log(`[resposta] ${lead.nome || lead.telefone}: ${partes.join(' / ').slice(0, 160)}`);
}

// ---------- vigia da conexão ----------
// Avisa no celular quando o WhatsApp cai (depois de 2 min fora) e repete a cada 30 min; avisa quando volta.
let foraDesde = null, ultimoAvisoQueda = 0, avisouQueda = false;
async function vigiarConexao(estado) {
  const agoraMs = Date.now();
  if (estado === 'open') {
    if (avisouQueda) await notificar('✅ Sofia voltou', 'O WhatsApp da Sofia reconectou e ela voltou a trabalhar.');
    foraDesde = null; avisouQueda = false;
    return;
  }
  foraDesde ??= agoraMs;
  if (agoraMs - foraDesde >= 2 * 60000 && agoraMs - ultimoAvisoQueda >= 30 * 60000) {
    ultimoAvisoQueda = agoraMs; avisouQueda = true;
    const min = Math.round((agoraMs - foraDesde) / 60000);
    console.log(`[conexao] fora do ar há ${min} min (estado: ${estado}) — avisando`);
    await notificar('⚠️ Sofia desconectou', `O WhatsApp da Sofia está fora do ar há ${min} min (estado: ${estado}). Toque aqui para reconectar com o código.`,
      { prioridade: 'high', link: linkReconectar() });
  }
}

// ---------- ciclo principal ----------
let rodando = false;
export async function ciclo() {
  if (rodando || pausado()) return;
  rodando = true;
  try {
    const estado = await estadoConexao();
    await vigiarConexao(estado);
    if (estado !== 'open') return;

    if (podeResponder()) {
      for (const lead of db.pendentesDeResposta(Date.now() - cfg.debounceSeg * 1000)) {
        try { await responder(lead); }
        catch (e) { console.error(`[resposta] erro com ${lead.telefone}:`, e.message); }
      }
    }

    const proximo = Number(db.getEstado('proximo_disparo', '0'));
    if (cfg.disparosAtivos && podeDisparar() && Date.now() >= proximo && db.contatadosNoDia(agora().data) < cfg.limiteDia) {
      const enviou = await dispararProximo();
      if (enviou) {
        const minutos = cfg.intervaloMin + Math.random() * cfg.jitterMin;
        db.setEstado('proximo_disparo', Date.now() + minutos * 60000);
      }
    }
  } catch (e) {
    console.error('[ciclo]', e.message);
  } finally {
    rodando = false;
  }
}

// ---------- mensagens que chegam (webhook) ----------
function extrairTexto(m = {}) {
  const msg = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m;
  return msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption
    || msg.videoMessage?.caption || msg.buttonsResponseMessage?.selectedDisplayText
    || msg.listResponseMessage?.title || '';
}

function tipoMidia(m = {}) {
  if (m.audioMessage) return 'um áudio';
  if (m.imageMessage) return 'uma imagem';
  if (m.videoMessage) return 'um vídeo';
  if (m.documentMessage || m.documentWithCaptionMessage) return 'um documento';
  if (m.stickerMessage) return 'uma figurinha';
  return 'uma mensagem sem texto';
}

export function receberWebhook(corpo) {
  const evento = String(corpo?.event || '').toLowerCase().replace('_', '.');
  if (evento !== 'messages.upsert') return;
  const itens = Array.isArray(corpo.data) ? corpo.data : [corpo.data];
  for (const m of itens) {
    try { processarMensagem(m); } catch (e) { console.error('[webhook]', e.message); }
  }
}

function processarMensagem(m) {
  const key = m?.key;
  if (!key?.remoteJid) return;
  let jid = key.remoteJid;
  if (jid.endsWith('@g.us') || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return;
  if (jid.endsWith('@lid')) jid = key.remoteJidAlt || key.senderPn || jid;
  if (!jid.endsWith('@s.whatsapp.net')) return;
  const numero = jid.split('@')[0];
  if (numero === cfg.numeroAviso) return;

  const texto = extrairTexto(m.message);

  if (key.fromMe) {
    // Espera um pouco: o webhook às vezes chega antes da Evolution devolver o id do envio
    setTimeout(() => {
      if (db.foiEnviadoPeloBot(key.id)) return;
      const lead = db.getLead(numero);
      if (!lead || !texto || db.botEnviouTextoRecente(lead.telefone, texto)) return;
      db.addMensagem(lead.telefone, 'humano', texto);
      if (!db.STATUS_SEM_RESPOSTA.includes(lead.status)) {
        db.atualizar(lead.telefone, { status: 'humano' });
        console.log(`[manual] você respondeu ${lead.nome || numero} pelo celular — IA parou nessa conversa`);
      }
    }, 6000);
    return;
  }

  let lead = db.getLead(numero);
  if (!lead) {
    if (!cfg.responderDesconhecidos) return;
    db.inserirLead({ telefone: numero, nome: m.pushName || '' }, 'conversando');
    db.atualizar(numero, { wa: numero });
    lead = db.getLead(numero);
    console.log(`[novo] ${m.pushName || numero} chamou o número`);
  }
  db.addMensagem(lead.telefone, 'lead', texto || `[a pessoa mandou ${tipoMidia(m.message)}]`);
  console.log(`[chegou] ${lead.nome || numero}: ${(texto || tipoMidia(m.message)).slice(0, 80)}`);
  if (['novo', 'aguardando', 'perdido'].includes(lead.status)) db.atualizar(lead.telefone, { status: 'conversando' });
  evo.marcarComoLida(key.remoteJid, key.id);
}
