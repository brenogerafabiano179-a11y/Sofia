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
CREATE TABLE IF NOT EXISTS leads (
  telefone TEXT PRIMARY KEY, chave TEXT, nome TEXT, empresa TEXT, cidade TEXT, obs TEXT,
  status TEXT NOT NULL DEFAULT 'novo', -- novo | chamado | conversando | link_enviado | cliente | perdido | optout | invalido
  ordem INTEGER, contatado_em INTEGER, contatado_dia TEXT
);
CREATE INDEX IF NOT EXISTS idx_leads_chave ON leads(chave);
`);
const coluna = (tabela, nome, tipo) => {
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('${tabela}') WHERE name = ?`).get(nome)) db.exec(`ALTER TABLE ${tabela} ADD COLUMN ${nome} ${tipo}`);
};
coluna('contatos', 'area', 'TEXT');      // sofia | clara | NULL (decide pelo cadastro)
coluna('mensagens', 'agente', 'TEXT');
coluna('atividades', 'agente', 'TEXT');
coluna('leads', 'pesquisado_em', 'INTEGER');
coluna('contatos', 'followups', 'INTEGER DEFAULT 0');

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
  // Virou cliente: a conversa passa para a Clara
  if (clinica && c.clinica_id !== clinica.id) { atualizar(numero, { clinica_id: clinica.id, area: null }); c.clinica_id = clinica.id; c.area = null; }
  return c;
}
export function atualizar(numero, campos) {
  const k = Object.keys(campos);
  db.prepare(`UPDATE contatos SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE numero = ?`).run(...k.map((x) => campos[x]), numero);
}
export const listarConversas = (n = 60) =>
  db.prepare('SELECT * FROM contatos WHERE ultima_msg_em IS NOT NULL ORDER BY ultima_msg_em DESC LIMIT ?').all(n);

// ---------- mensagens ----------
export const agenteDe = (c) => c.area || (c.clinica_id ? 'clara' : 'sofia');
export function addMensagem(numero, papel, texto, agente = null) {
  const agora = Date.now();
  db.prepare('INSERT INTO mensagens (numero, papel, texto, criado_em, agente) VALUES (?, ?, ?, ?, ?)').run(numero, papel, texto, agora, agente);
  atualizar(numero, { ultima_msg_em: agora, ultimo_papel: papel, ...(papel === 'cliente' ? { followups: 0 } : {}) });
}
export const historico = (numero, n = 40) =>
  db.prepare('SELECT id, papel, agente, texto, criado_em FROM mensagens WHERE numero = ? ORDER BY id DESC LIMIT ?').all(numero, n).reverse();
export const ultimoId = (numero) => db.prepare('SELECT MAX(id) AS id FROM mensagens WHERE numero = ?').get(numero).id;
export const respostasRecentes = (numero, desde) =>
  db.prepare(`SELECT COUNT(*) AS n FROM mensagens WHERE numero = ? AND papel = 'ia' AND criado_em > ?`).get(numero, desde).n;
export const textoRecenteDaIa = (numero, texto) =>
  !!db.prepare(`SELECT 1 FROM mensagens WHERE numero = ? AND papel = 'ia' AND texto = ? AND criado_em > ?`).get(numero, texto, Date.now() - 120000);
export const pendentes = (antesDe) =>
  db.prepare(`SELECT * FROM contatos WHERE ultimo_papel = 'cliente' AND status = 'ia' AND ultima_msg_em <= ? ORDER BY ultima_msg_em LIMIT 10`).all(antesDe);
export const numerosAtivos = () =>
  db.prepare('SELECT numero FROM contatos WHERE ultima_msg_em > ? ORDER BY ultima_msg_em DESC LIMIT 400').all(Date.now() - 45 * 86400000).map((r) => r.numero);
// Na tela o WhatsApp tira os asteriscos e as quebras de linha: compara só as letras
const letras = (s) => String(s || '').replace(/[*\s\u200b-\u200f\ufeff]/g, '');
export function jaEscritoPelaIa(numero, texto) {
  const t = letras(texto);
  return db.prepare(`SELECT texto FROM mensagens WHERE numero = ? AND papel = 'ia' ORDER BY id DESC LIMIT 15`).all(numero).some((m) => t.endsWith(letras(m.texto)) && t.length - letras(m.texto).length < 30);
}
export const paraFollowup = () => db.prepare(`SELECT c.* FROM contatos c WHERE c.status = 'ia' AND c.clinica_id IS NULL AND COALESCE(c.area, 'sofia') = 'sofia'
  AND c.ultimo_papel IN ('ia', 'espera') AND c.ultima_msg_em < ? ORDER BY c.ultima_msg_em`).all(Date.now() - 86400000);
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

// ---------- leads da Sofia ----------
export function inserirLead(l) {
  const tel = normalizarTelefone(l.telefone), t = (x) => String(x || '').trim().slice(0, 160);
  if (tel.length < 12 || tel.length > 15) return false;
  if (db.prepare('SELECT 1 FROM leads WHERE chave = ?').get(chaveTelefone(tel))) return false;
  return db.prepare(`INSERT OR IGNORE INTO leads (telefone, chave, nome, empresa, cidade, obs, status, ordem, contatado_em)
    VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(ordem), 0) + 1 FROM leads), ?)`)
    .run(tel, chaveTelefone(tel), t(l.nome), t(l.empresa), t(l.cidade), t(l.obs), l.status || 'novo', l.contatado_em || null).changes > 0;
}
export const getLead = (numero) => db.prepare('SELECT * FROM leads WHERE chave = ?').get(chaveTelefone(numero));
export function atualizarLead(numero, campos) {
  const k = Object.keys(campos);
  db.prepare(`UPDATE leads SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE chave = ?`).run(...k.map((x) => campos[x]), chaveTelefone(numero));
}
// Alterna as cidades na fila (uma de cada por vez), mantendo a ordem dentro da cidade. Só mexe em quem ainda não foi chamado.
export function misturarCidades() {
  const novos = db.prepare(`SELECT telefone, cidade, ordem FROM leads WHERE status = 'novo' ORDER BY ordem`).all();
  const porCidade = new Map();
  for (const l of novos) { const c = l.cidade || 'sem cidade'; if (!porCidade.has(c)) porCidade.set(c, []); porCidade.get(c).push(l.telefone); }
  const grupos = [...porCidade.values()], vagas = novos.map((l) => l.ordem), fila = [];
  for (let i = 0; fila.length < novos.length; i++) for (const g of grupos) if (g[i]) fila.push(g[i]);
  const up = db.prepare('UPDATE leads SET ordem = ? WHERE telefone = ?');
  db.exec('BEGIN');
  try { fila.forEach((t, i) => up.run(vagas[i], t)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  return Object.fromEntries([...porCidade].map(([c, g]) => [c, g.length]));
}
export const proximoLead = () => db.prepare(`SELECT * FROM leads WHERE status = 'novo' ORDER BY ordem LIMIT 1`).get();
// Só entre os próximos da fila: não gasta pesquisa com quem vai demorar para ser chamado
export const leadsParaPesquisar = (n) => db.prepare(`SELECT * FROM leads WHERE status = 'novo' ORDER BY ordem LIMIT ?`).all(n).filter((l) => !l.pesquisado_em);
export const chamadosNoDia = (dia) => db.prepare('SELECT COUNT(*) AS n FROM leads WHERE contatado_dia = ?').get(dia).n;
// Clínicas que o Breno já abordou por outro número: a Sofia não chama de novo
export function pularJaChamados(telefones) {
  const q = db.prepare(`UPDATE leads SET status = 'chamado', obs = 'já abordada por outro número' WHERE chave = ? AND status = 'novo'`);
  let n = 0;
  for (const t of telefones) n += Number(q.run(chaveTelefone(t)).changes);
  return n;
}
export const resumoLeads = () => Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM leads GROUP BY status').all().map((r) => [r.status, r.n]));
export const todosLeads = () => db.prepare('SELECT * FROM leads ORDER BY ordem').all();

// ---------- registro de atividades ----------
export function registrar(agente, tipo, clinica, detalhe) {
  db.prepare('INSERT INTO atividades (agente, tipo, clinica, detalhe, criado_em) VALUES (?, ?, ?, ?, ?)')
    .run(agente, tipo, String(clinica || '').slice(0, 120), String(detalhe || '').slice(0, 300), Date.now());
  console.log(`[${agente}:${tipo}] ${clinica || '-'}: ${detalhe}`);
}
export const atividadesPendentes = () => db.prepare('SELECT * FROM atividades WHERE enviada = 0 ORDER BY id LIMIT 100').all();
export const atividadeEnviada = (ids) => { for (const id of ids) db.prepare('UPDATE atividades SET enviada = 1 WHERE id = ?').run(id); };
export const ultimasAtividades = (n = 30) => db.prepare('SELECT * FROM atividades ORDER BY id DESC LIMIT ?').all(n);

export const getEstado = (chave, padrao = null) => db.prepare('SELECT valor FROM estado WHERE chave = ?').get(chave)?.valor ?? padrao;
export const setEstado = (chave, valor) =>
  db.prepare('INSERT INTO estado VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor').run(chave, String(valor));
