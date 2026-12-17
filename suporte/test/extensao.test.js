import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const dormir = (ms) => new Promise((r) => setTimeout(r, ms)); const DIA = 86400000;
let db, ag, idx, base, token, fu, pt;
before(async () => {
  Object.assign(process.env, { PORT: '0', MOCK_IA: '1', ROTA: 'extensao', ADMIN_TOKEN: 's', PASTA_DADOS: fs.mkdtempSync(path.join(os.tmpdir(), 'ex-')), PASTA_CONHECIMENTO: path.resolve('conhecimento'), TICK_SEG: '99999', DEBOUNCE_SEG: '0', ESPERA_CONEXAO_MIN: '0', DIAS_UTEIS: '0,1,2,3,4,5,6', DISPARO_INICIO: '0', DISPARO_FIM: '24', DISPARO_FIM_SABADO: '24' });
  db = await import('../src/db.js'); ag = await import('../src/agente.js'); fu = await import('../src/followup.js'); pt = await import('../src/ponte.js'); idx = await import('../src/index.js');
  await dormir(150); base = `http://localhost:${idx.servidor.address().port}`;
});
after(() => setTimeout(() => process.exit(), 50));
const post = (u, b, t = token) => fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-extensao-token': t || '' }, body: JSON.stringify(b) });
const sinal = async (b = {}) => (await post('/ext/sinal', { pronto: true, livre: true, ...b })).json();
const rodar = async (fn) => { db.setEstado('proximo', '0'); const c = ag.ciclo(); await dormir(60); const s = await sinal(); if (s.tarefa && fn) await sinal({ livre: false, resultados: [{ id: s.tarefa.id, numero: s.tarefa.numero, texto: s.tarefa.texto, ...fn(s.tarefa) }] }); await c; return s.tarefa; };

test('código do PC não serve para a extensão, e sem token nada passa', async () => {
  assert.equal((await post('/ext/sinal', {}, '')).status, 401); assert.equal((await post('/ext/parear', { codigo: pt.novoCodigo() })).status, 403);
  const r = await post('/ext/parear', { codigo: pt.novoCodigo('ext') }); token = (await r.json()).token; assert.equal(token.length, 64);
});
test('abre conversa, recebe resposta e a Sofia continua; ignora conversa que não é dela', async () => {
  for (const [t, n] of [['27911110001', 'Dra. Bia'], ['27911110002', ''], ['27911110003', ''], ['27911110004', '']]) db.inserirLead({ telefone: t, nome: n, empresa: 'Cl ' + t.slice(-1), cidade: 'Serra' });
  await sinal(); await post('/ext/ligar', { ligar: true });
  const t = await rodar(() => ({ ok: true, msg_id: 'A1' })); assert.ok(t.novo); assert.match(t.texto, /^\*Sofia\*\n.*Falo com a Dra\. Bia\?/); assert.equal(db.getLead('27911110001').status, 'chamado');
  await sinal({ mensagens: [{ numero: '5527911110001', id: 'B1', texto: 'sou eu' }, { numero: '5527900009999', id: 'B2', texto: 'mãe' }, { numero: '5527911110001', id: 'A1', minha: true, texto: 'Sofia Boa tarde' }] });
  assert.ok(!db.getContato('5527900009999')); assert.equal(db.getLead('27911110001').status, 'conversando');
  db.setEstado('prospectar', '0'); const r = await rodar(() => ({ ok: true, msg_id: 'A2' })); assert.ok(!r.novo); assert.match(r.texto, /getveliora/);
  await dormir(8200); assert.equal(db.getContato('5527911110001').status, 'ia');
});
test('sem WhatsApp, conversa antiga, falha e pular: cada um no seu lugar, sem repetir', async () => {
  db.setEstado('prospectar', '1');
  await rodar(() => ({ ok: false, erro: 'sem_whatsapp' })); assert.equal(db.getLead('27911110002').status, 'invalido');
  await rodar(() => ({ ok: false, erro: 'nao_enviada' })); assert.equal(db.getLead('27911110003').status, 'novo');
  await rodar(() => ({ ok: false, erro: 'ja_tem_conversa' })); assert.equal(db.getLead('27911110003').status, 'chamado');
  await rodar(() => ({ ok: false, erro: 'pulou' })); assert.equal(db.getLead('27911110004').status, 'perdido'); assert.equal((await sinal()).estado.hoje, 1);
});
test('follow-up: dois por silêncio, textos certos, para quando respondem ou dizem não', async () => {
  const c = (x) => ({ ultimo_papel: 'ia', followups: 0, ultima_msg_em: 0, ...x }), L = (status) => ({ status, nome: 'Dra. Bia', empresa: 'Cl 1' });
  assert.equal(fu.followupDevido(c(), L('chamado'), 1.9 * DIA), null); assert.deepEqual(fu.followupDevido(c(), L('chamado'), 2.1 * DIA), { s: 'chamado', n: 0 });
  assert.deepEqual(fu.followupDevido(c({ ultimo_papel: 'espera' }), L('conversando'), 2.1 * DIA), { s: 'chamado', n: 0 }); assert.equal(fu.followupDevido(c({ followups: 2 }), L('conversando'), 5 * DIA), 'encerrar');
  for (const s of ['perdido', 'optout', 'cliente']) assert.equal(fu.followupDevido(c(), L(s), 30 * DIA), null); assert.equal(fu.followupDevido(c({ ultimo_papel: 'cliente' }), L('conversando'), 30 * DIA), null);
  for (const s of ['chamado', 'conversando', 'link_enviado']) for (const n of [0, 1]) { const t = fu.textoFollowup({ s, n }, L(s)); assert.ok(t.includes(', Dra. Bia!') && t.length < 400, t); }
  db.atualizar('5527911110001', { ultima_msg_em: Date.now() - 2 * DIA }); const t = await rodar(() => ({ ok: true, msg_id: 'F1' })); assert.match(t.texto, /Ficou alguma dúvida/); assert.equal(db.getContato('5527911110001').followups, 1);
  await sinal({ mensagens: [{ numero: '5527911110001', id: 'B9', texto: 'oi' }] }); assert.equal(db.getContato('5527911110001').followups, 0);
});
test('mensagem nova na hora de responder: não manda a resposta velha', async () => {
  db.setEstado('prospectar', '0'); const t = await rodar(() => ({ ok: false, erro: 'tem_novidade' })); assert.ok(t); const n = db.historico('5527911110001').length;
  const u = await rodar(() => ({ ok: true })); assert.equal(u, null); assert.equal(db.historico('5527911110001').length, n);
});
test('fila alterna as cidades sem perder nem mexer em quem já foi chamado', () => {
  const antes = db.todosLeads().filter((l) => l.status !== 'novo').map((l) => [l.telefone, l.ordem, l.status]);
  for (const [i, c] of ['Vitória', 'Vitória', 'Vitória', 'Colatina', 'Colatina', 'Linhares'].entries()) db.inserirLead({ telefone: '2792222000' + i, empresa: 'X' + i, cidade: c });
  const t = db.todosLeads().length; db.misturarCidades();
  assert.equal(db.todosLeads().length, t);
  assert.deepEqual(db.todosLeads().filter((l) => l.telefone.includes('92222000')).map((l) => l.cidade), ['Vitória', 'Colatina', 'Linhares', 'Vitória', 'Colatina', 'Vitória']);
  assert.deepEqual(db.todosLeads().filter((l) => l.status !== 'novo').map((l) => [l.telefone, l.ordem, l.status]), antes);
});
