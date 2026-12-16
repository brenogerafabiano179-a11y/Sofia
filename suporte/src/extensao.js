// Rota pela extensão do Chrome: o WhatsApp Web do Breno abre, envia e lê; a Sofia decide o que escrever.
import crypto from 'node:crypto';
import { cfg } from './config.js';
import * as db from './db.js';
import { agora, podeDisparar } from './horario.js';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
export const usaExtensao = () => cfg.rota === 'extensao';
let sinal = { em: 0, pronto: false };
const fila = []; // { id, numero, texto, novo, entregue, em, ok, falha }
export const estadoExtensao = () => (Date.now() - sinal.em < 150000 && sinal.pronto ? 'open' : 'close');
export class NaoEnviou extends Error { constructor(motivo) { super(`extensão: ${motivo}`); this.motivo = motivo; } }

export function enviarPelaExtensao(numero, texto, novo) {
  return new Promise((ok, falha) => fila.push({ id: crypto.randomUUID(), numero, texto, novo: !!novo, entregue: false, em: Date.now(), ok, falha }));
}
function tirar(t) { const i = fila.indexOf(t); if (i >= 0) fila.splice(i, 1); }
setInterval(() => {
  for (const t of [...fila]) {
    const idade = Date.now() - t.em;
    if (!t.entregue && idade > 180000) { tirar(t); t.falha(new NaoEnviou('nao_entregue')); } // Chrome fechado: com certeza não saiu
    else if (idade > 25 * 60000) { tirar(t); t.falha(new NaoEnviou('desconhecido')); }
  }
}, 15000).unref();

export function parearExtensao() {
  const token = crypto.randomBytes(32).toString('hex');
  db.setEstado('ext_hash', sha(token).toString('hex'));
  db.setEstado('prospectar', '0'); db.setEstado('auto_dia', ''); // começa desligada: ele aperta Ligar
  sinal = { em: 0, pronto: false };
  return token;
}
const tiraMidia = { 'áudio': 'audioMessage', imagem: 'imageMessage', 'vídeo': 'videoMessage', documento: 'documentMessage', figurinha: 'stickerMessage' };

export function montarExtensao(app, { aoReceber }) {
  const auth = (req, res, next) => {
    const h = db.getEstado('ext_hash'), a = sha(req.headers['x-extensao-token'] || '');
    if (!h || !crypto.timingSafeEqual(a, Buffer.from(h, 'hex'))) return res.sendStatus(401);
    next();
  };
  const resumo = () => ({
    ligada: db.getEstado('prospectar', '0') === '1', pausada: db.getEstado('pausado', '0') === '1',
    hoje: db.chamadosNoDia(agora().data), limite: cfg.limiteDia, naFila: db.resumoLeads().novo || 0,
    proximo: Number(db.getEstado('proximo', 0)), horario: podeDisparar(), inicio: cfg.disparoInicio, fim: cfg.disparoFim,
  });
  app.post('/ext/sinal', auth, (req, res) => {
    const b = req.body || {};
    sinal = { em: Date.now(), pronto: b.pronto === true };
    for (const r of [].concat(b.resultados || []).slice(0, 20)) {
      const t = fila.find((x) => x.id === r.id);
      if (t) { tirar(t); r.ok ? t.ok({ id: r.msg_id || null, texto: r.texto }) : t.falha(new NaoEnviou(String(r.erro || 'desconhecido'))); }
      else if (r.ok && r.msg_id && !db.foiVisto(r.msg_id) && db.getContato(r.numero) && r.texto) { db.marcarVisto(r.msg_id); db.addMensagem(r.numero, 'ia', String(r.texto).slice(0, 4000), 'sofia'); } // o servidor reiniciou no meio
    }
    for (const m of [].concat(b.mensagens || []).slice(0, 50)) {
      const numero = db.normalizarTelefone(m.numero);
      // Só conversas que a Sofia abriu. O resto do WhatsApp do Breno não interessa aqui.
      if (!m.id || !db.getContato(numero)?.ultima_msg_em) continue;
      aoReceber({ event: 'messages.upsert', instance: cfg.instancia, data: { pushName: String(m.nome || '').slice(0, 80),
        key: { remoteJid: `${numero}@s.whatsapp.net`, fromMe: m.minha === true, id: String(m.id).slice(0, 200) },
        message: m.midia ? { [tiraMidia[m.midia] || 'documentMessage']: { caption: String(m.texto || '') } } : { conversation: String(m.texto || '').slice(0, 4000) } } });
    }
    const t = sinal.pronto && b.livre ? fila.find((x) => !x.entregue) : null;
    if (t) t.entregue = true;
    res.json({ tarefa: t ? { id: t.id, numero: t.numero, texto: t.texto, novo: t.novo, nome: db.getLead(t.numero)?.empresa || '' } : null, ativos: db.numerosAtivos(), estado: resumo() });
  });
  app.post('/ext/ligar', auth, (req, res) => {
    db.setEstado('prospectar', req.body?.ligar === true ? '1' : '0');
    db.setEstado('auto_dia', '');
    res.json({ estado: resumo() });
  });
}
