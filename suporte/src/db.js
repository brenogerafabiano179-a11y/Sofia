import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './config.js';

fs.mkdirSync(cfg.pastaDados, { recursive: true });
const db = new DatabaseSync(path.join(cfg.pastaDados, 'suporte.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS contatos (
  numero TEXT PRIMARY KEY,           -- número real no WhatsApp
  nome TEXT, clinica_id TEXT,
  status TEXT NOT NULL DEFAULT 'ia', -- ia | humano | optout
  humano_em INTEGER, aviso_humano_em INTEGER,
  ultima_msg_em INTEGER, ultimo_papel TEXT, criado_em INTEGER
);
CREATE TABLE IF NOT EXISTS mensagens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  numero TEXT NOT NULL, papel TEXT NOT NULL, texto TEXT NOT NULL, criado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg ON mensagens(numero, id);
CREATE TABLE IF NOT EXISTS vistos (msg_id TEXT PRIMARY KEY, criado_em INTEGER);
CREATE TABLE IF NOT EXISTS clinicas (id TEXT PRIMARY KEY, chave TEXT, dados TEXT NOT NULL, atualizado_em INTEGER);
CREATE TABLE IF NOT EXISTS passos (clinica_id TEXT, passo TEXT, em INTEGER, PRIMARY KEY (clinica_id, passo));
CREATE TABLE IF NOT EXISTS atividades (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tipo TEXT, clinica TEXT, detalhe TEXT, criado_em INTEGER, enviada INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS estado (chave TEXT PRIMARY KEY, valor TEXT);
`);

export function normalizarTelefone(t) {
  let d = String(t || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return d;
}
// DDD + últimos 8 dígitos: casa o mesmo celular com ou sem o 9
export function chaveTelefone(t) {
  const d = normalizarTelefone(t);
  return d.startsWith('55') && d.length >= 12 ? d.slice(2, 4) + d.slice(-8) : d;
}

// ---------- contatos ----------
export const getContato = (numero) => db.prepare('SELECT * FROM contatos WHERE numero = ?').get(numero);
export function garantirContato(numero, nome = '') {
  db.prepare('INSERT OR IGNORE INTO contatos (numero, nome, criado_em) VALUES (?, ?, ?)').run(numero, nome, Date.now());
  const c = getContato(numero);
  const clinica = clinicaPorTelefone(numero);
  if (clinica && c.clinica_id !== clinica.id) { atualizar(numero, { clinica_id: clinica.id }); c.clinica_id = clinica.id; }
  return c;
}
export function atualizar(numero, campos) {
  const k = Object.keys(campos);
  db.prepare(`UPDATE contatos SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE numero = ?`).run(...k.map((x) => campos[x]), numero);
}
export const listarConversas = (n = 60) =>
  db.prepare('SELECT * FROM contatos WHERE ultima_msg_em IS NOT NULL ORDER BY ultima_msg_em DESC LIMIT ?').all(n);

// ---------- mensagens ----------
export function addMensagem(numero, papel, texto) {
  const agora = Date.now();
  db.prepare('INSERT INTO mensagens (numero, papel, texto, criado_em) VALUES (?, ?, ?, ?)').run(numero, papel, texto, agora);
  atualizar(numero, { ultima_msg_em: agora, ultimo_papel: papel });
}
export const historico = (numero, n = 40) =>
  db.prepare('SELECT id, papel, texto, criado_em FROM mensagens WHERE numero = ? ORDER BY id DESC LIMIT ?').all(numero, n).reverse();
export const ultimoId = (numero) => db.prepare('SELECT MAX(id) AS id FROM mensagens WHERE numero = ?').get(numero).id;
export const respostasRecentes = (numero, desde) =>
  db.prepare(`SELECT COUNT(*) AS n FROM mensagens WHERE numero = ? AND papel = 'ia' AND criado_em > ?`).get(numero, desde).n;
export const textoRecenteDaIa = (numero, texto) =>
  !!db.prepare(`SELECT 1 FROM mensagens WHERE numero = ? AND papel = 'ia' AND texto = ? AND criado_em > ?`).get(numero, texto, Date.now() - 120000);
export const pendentes = (antesDe) =>
  db.prepare(`SELECT * FROM contatos WHERE ultimo_papel = 'cliente' AND status = 'ia' AND ultima_msg_em <= ? ORDER BY ultima_msg_em LIMIT 10`).all(antesDe);
export const marcarVisto = (id) =>
  !!id && db.prepare('INSERT OR IGNORE INTO vistos VALUES (?, ?)').run(id, Date.now()).changes > 0;
export const foiVisto = (id) => !!db.prepare('SELECT 1 FROM vistos WHERE msg_id = ?').get(id);

// ---------- clínicas do Veliora (cópia local, só contagens) ----------
export function salvarClinicas(lista) {
  const q = db.prepare(`INSERT INTO clinicas VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET chave = excluded.chave, dados = excluded.dados, atualizado_em = excluded.atualizado_em`);
  for (const c of lista) q.run(c.id, chaveTelefone(c.telefone), JSON.stringify(c), Date.now());
}
const ler = (r) => (r ? JSON.parse(r.dados) : null);
export const getClinica = (id) => (id ? ler(db.prepare('SELECT dados FROM clinicas WHERE id = ?').get(id)) : null);
export const todasClinicas = () => db.prepare('SELECT dados FROM clinicas').all().map(ler);
// Telefone repetido em mais de uma clínica: não dá para saber qual é, então não identifica
export function clinicaPorTelefone(numero) {
  const r = db.prepare('SELECT dados FROM clinicas WHERE chave = ? LIMIT 2').all(chaveTelefone(numero));
  return r.length === 1 ? ler(r[0]) : null;
}

// ---------- passos do acompanhamento ----------
export const passosDe = (id) => db.prepare('SELECT passo, em FROM passos WHERE clinica_id = ? ORDER BY em').all(id);
export const marcarPasso = (id, passo) =>
  db.prepare('INSERT OR IGNORE INTO passos VALUES (?, ?, ?)').run(id, passo, Date.now()).changes > 0;
export const desmarcarPasso = (id, passo) => db.prepare('DELETE FROM passos WHERE clinica_id = ? AND passo = ?').run(id, passo);

// ---------- registro de atividades ----------
export function registrar(tipo, clinica, detalhe) {
  db.prepare('INSERT INTO atividades (tipo, clinica, detalhe, criado_em) VALUES (?, ?, ?, ?)')
    .run(tipo, String(clinica || '').slice(0, 120), String(detalhe || '').slice(0, 300), Date.now());
  console.log(`[${tipo}] ${clinica || '-'}: ${detalhe}`);
}
export const atividadesPendentes = () => db.prepare('SELECT * FROM atividades WHERE enviada = 0 ORDER BY id LIMIT 100').all();
export const atividadeEnviada = (ids) => { for (const id of ids) db.prepare('UPDATE atividades SET enviada = 1 WHERE id = ?').run(id); };
export const ultimasAtividades = (n = 30) => db.prepare('SELECT * FROM atividades ORDER BY id DESC LIMIT ?').all(n);

export const getEstado = (chave, padrao = null) => db.prepare('SELECT valor FROM estado WHERE chave = ?').get(chave)?.valor ?? padrao;
export const setEstado = (chave, valor) =>
  db.prepare('INSERT INTO estado VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor').run(chave, String(valor));
