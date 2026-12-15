import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './config.js';

fs.mkdirSync(cfg.pastaDados, { recursive: true });
const db = new DatabaseSync(path.join(cfg.pastaDados, 'sdr.db'));

db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS leads (
  telefone TEXT PRIMARY KEY,      -- como veio da lista (55 + DDD + número)
  wa TEXT,                        -- número real no WhatsApp (às vezes sem o 9)
  nome TEXT, empresa TEXT, cidade TEXT, obs TEXT,
  status TEXT NOT NULL DEFAULT 'novo',
  ordem INTEGER,
  criado_em INTEGER,
  contatado_em INTEGER, contatado_dia TEXT,
  ultima_msg_em INTEGER, ultimo_papel TEXT
);
CREATE INDEX IF NOT EXISTS idx_leads_wa ON leads(wa);
CREATE TABLE IF NOT EXISTS mensagens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telefone TEXT NOT NULL, papel TEXT NOT NULL, texto TEXT NOT NULL, criado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_tel ON mensagens(telefone, id);
CREATE TABLE IF NOT EXISTS enviados (msg_id TEXT PRIMARY KEY, criado_em INTEGER);
CREATE TABLE IF NOT EXISTS estado (chave TEXT PRIMARY KEY, valor TEXT);
`);

// Status possíveis:
// novo -> aguardando (abertura enviada) -> conversando -> fechado | perdido
// humano (você assumiu ou a IA pediu ajuda), optout (pediu pra não receber), invalido (sem WhatsApp)
export const STATUS_SEM_RESPOSTA = ['humano', 'optout', 'invalido'];

export function normalizarTelefone(t) {
  let d = String(t || '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return d;
}

export function getLead(numero) {
  return db.prepare('SELECT * FROM leads WHERE telefone = ? OR wa = ? LIMIT 1').get(numero, numero);
}

export function inserirLead({ telefone, nome = '', empresa = '', cidade = '', obs = '' }, status = 'novo') {
  const tel = normalizarTelefone(telefone);
  if (tel.length < 12) return false;
  const r = db.prepare(`INSERT OR IGNORE INTO leads (telefone, nome, empresa, cidade, obs, status, ordem, criado_em)
    VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(ordem), 0) + 1 FROM leads), ?)`)
    .run(tel, nome.trim(), empresa.trim(), cidade.trim(), obs.trim(), status, Date.now());
  return r.changes > 0;
}

export function atualizar(telefone, campos) {
  const chaves = Object.keys(campos);
  if (!chaves.length) return;
  const sql = `UPDATE leads SET ${chaves.map((k) => `${k} = ?`).join(', ')} WHERE telefone = ?`;
  db.prepare(sql).run(...chaves.map((k) => campos[k]), telefone);
}

export function addMensagem(telefone, papel, texto) {
  const agora = Date.now();
  db.prepare('INSERT INTO mensagens (telefone, papel, texto, criado_em) VALUES (?, ?, ?, ?)').run(telefone, papel, texto, agora);
  atualizar(telefone, { ultima_msg_em: agora, ultimo_papel: papel });
  return agora;
}

export function historico(telefone, limite = 40) {
  return db.prepare('SELECT papel, texto, criado_em FROM mensagens WHERE telefone = ? ORDER BY id DESC LIMIT ?')
    .all(telefone, limite).reverse();
}

export function botEnviouTextoRecente(telefone, texto, msJanela = 120000) {
  return !!db.prepare(`SELECT 1 FROM mensagens WHERE telefone = ? AND papel = 'bot' AND texto = ? AND criado_em > ?`)
    .get(telefone, texto, Date.now() - msJanela);
}

export const registrarEnviado = (id) => id && db.prepare('INSERT OR IGNORE INTO enviados VALUES (?, ?)').run(id, Date.now());
export const foiEnviadoPeloBot = (id) => !!db.prepare('SELECT 1 FROM enviados WHERE msg_id = ?').get(id);

export function proximoLeadNovo() {
  return db.prepare(`SELECT * FROM leads WHERE status = 'novo' ORDER BY ordem LIMIT 1`).get();
}

export function contatadosNoDia(dia) {
  return db.prepare('SELECT COUNT(*) AS n FROM leads WHERE contatado_dia = ?').get(dia).n;
}

// Conversas em que a última mensagem é do lead e ele parou de digitar
export function pendentesDeResposta(antesDe) {
  return db.prepare(`SELECT * FROM leads WHERE ultimo_papel = 'lead'
    AND status NOT IN (${STATUS_SEM_RESPOSTA.map(() => '?').join(',')}) AND ultima_msg_em <= ?
    ORDER BY ultima_msg_em LIMIT 10`).all(...STATUS_SEM_RESPOSTA, antesDe);
}

export function getEstado(chave, padrao = null) {
  const r = db.prepare('SELECT valor FROM estado WHERE chave = ?').get(chave);
  return r ? r.valor : padrao;
}
export const setEstado = (chave, valor) =>
  db.prepare('INSERT INTO estado VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor').run(chave, String(valor));

export function resumo() {
  const porStatus = Object.fromEntries(
    db.prepare('SELECT status, COUNT(*) AS n FROM leads GROUP BY status').all().map((r) => [r.status, r.n]));
  return porStatus;
}

export const todosLeads = () => db.prepare('SELECT * FROM leads ORDER BY ordem').all();

export function listarConversas(limite = 50) {
  return db.prepare(`SELECT telefone, nome, empresa, status, ultima_msg_em, ultimo_papel FROM leads
    WHERE ultima_msg_em IS NOT NULL ORDER BY ultima_msg_em DESC LIMIT ?`).all(limite);
}
