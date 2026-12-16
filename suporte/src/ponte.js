// Lado do servidor: recebe a ligação do PC de casa e faz os pedidos à Evolution por ela.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { WebSocketServer } from 'ws';
import * as db from './db.js';
import { cfg } from './config.js';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const igual = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
export const usaPonte = () => cfg.rota === 'casa' && !!db.getEstado('ponte_hash');
let atual = null;
export const ponteLigada = () => atual?.readyState === 1;
const esperando = new Map();

export function pedir(metodo, caminho, corpo) {
  if (!ponteLigada()) return Promise.reject(new Error('o computador de casa está fora do ar'));
  const id = crypto.randomUUID();
  return new Promise((ok, falha) => {
    const t = setTimeout(() => { esperando.delete(id); falha(new Error('o computador de casa não respondeu')); }, 32000);
    esperando.set(id, { ok, falha, t, ws: atual });
    atual.send(JSON.stringify({ tipo: 'pedido', id, metodo, caminho, corpo }));
  });
}

// ---------- código de uso único para instalar ----------
let codigo = null; // { hash, ate, tentativas }
export function novoCodigo(tipo = 'pc') {
  const c = String(crypto.randomInt(0, 1e8)).padStart(8, '0');
  codigo = { tipo, hash: sha(c), ate: Date.now() + 30 * 60000, tentativas: 0 };
  return c;
}
export function conferirCodigo(c, tipo) {
  if (!codigo || codigo.tipo !== tipo || Date.now() > codigo.ate || ++codigo.tentativas > 5) { codigo = null; return false; }
  if (!igual(sha(String(c || '')), codigo.hash)) return false;
  codigo = null;
  return true;
}
export function parear(c) {
  if (!conferirCodigo(c, 'pc')) return null;
  const token = crypto.randomBytes(32).toString('hex');
  db.setEstado('ponte_hash', sha(token).toString('hex'));
  atual?.close(); // um computador por vez
  return token;
}

export function montarPonte(app, servidor, { aoReceber, aoLigar }) {
  app.post('/ponte/parear', (req, res) => {
    const t = parear(req.body?.codigo);
    if (!t) return res.sendStatus(403);
    console.log('[ponte] computador de casa autorizado');
    res.type('text/plain').send(t);
  });
  // Arquivos da instalação: públicos, sem nenhum segredo
  const casa = (f) => fs.readFileSync(new URL(`../casa/${f}`, import.meta.url), 'utf8');
  app.get('/i', (req, res) => res.type('text/plain').send(casa('instalar.sh').replace('__SERVIDOR__', process.env.PAINEL_URL || `http://${req.headers.host}`)));
  for (const f of ['compose.yml', 'ponte.mjs']) app.get(`/i/${f}`, (_, res) => res.type('text/plain').send(casa(f)));

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4e6 });
  servidor.on('upgrade', (req, sock, cab) => {
    if (req.url !== '/ponte') return sock.destroy();
    wss.handleUpgrade(req, sock, cab, (ws) => {
      let dentro = false, sinal = Date.now();
      const limite = setTimeout(() => !dentro && ws.close(), 10000);
      const vigia = setInterval(() => Date.now() - sinal > 75000 && ws.terminate(), 15000);
      ws.on('error', () => {});
      ws.on('close', () => {
        clearTimeout(limite); clearInterval(vigia);
        for (const [id, p] of esperando) if (p.ws === ws) { clearTimeout(p.t); esperando.delete(id); p.falha(new Error('a ligação com o computador de casa caiu')); }
        if (atual === ws) { atual = null; console.log('[ponte] computador de casa saiu'); }
      });
      ws.on('message', (dados) => {
        sinal = Date.now();
        let m; try { m = JSON.parse(dados); } catch { return; }
        if (!dentro) {
          const h = db.getEstado('ponte_hash');
          if (m.tipo !== 'entrar' || !h || !igual(sha(m.token || ''), Buffer.from(h, 'hex'))) { ws.send('{"tipo":"recusado"}'); return ws.close(); }
          dentro = true;
          const antiga = atual; atual = ws; antiga?.close();
          ws.send('{"tipo":"bemvindo"}');
          console.log('[ponte] computador de casa ligado');
          return void aoLigar();
        }
        if (m.tipo === 'oi') ws.send('{"tipo":"oi"}');
        else if (m.tipo === 'resposta') { const p = esperando.get(m.id); if (p) { clearTimeout(p.t); esperando.delete(m.id); p.ok({ status: m.status, texto: String(m.texto ?? '') }); } }
        else if (m.tipo === 'webhook') aoReceber(m.corpo);
      });
    });
  });
}
