import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const pedidos = []; let base, ck, db, ag, evo, pt, idx, filho, token;
const evolucao = http.createServer((q, s) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
  pedidos.push({ u: q.url, k: q.headers.apikey, b: b && JSON.parse(b) }); s.setHeader('Content-Type', 'application/json');
  s.end(JSON.stringify(q.url.includes('connectionState') ? { instance: { state: 'open' } } : q.url.includes('sendText') ? { key: { id: 'x1' } } : [])); }); });
const ligarFilho = () => { filho = spawn('node', ['casa/ponte.mjs'], { env: { ...process.env, SERVIDOR: base, PONTE_TOKEN: token, EVOLUTION_API_KEY: 'chave-local', EVOLUTION: `http://localhost:${evolucao.address().port}`, PORTA: '39011' } }); };
before(async () => {
  await new Promise((r) => evolucao.listen(0, r));
  Object.assign(process.env, { PORT: '0', MOCK_IA: '1', EVOLUTION_URL: 'http://localhost:1', ADMIN_TOKEN: 's', PASTA_DADOS: fs.mkdtempSync(path.join(os.tmpdir(), 'pt-')), PASTA_CONHECIMENTO: path.resolve('conhecimento'), TICK_SEG: '99999', DEBOUNCE_SEG: '0' });
  db = await import('../src/db.js'); ag = await import('../src/agente.js'); evo = await import('../src/evolution.js'); pt = await import('../src/ponte.js'); idx = await import('../src/index.js');
  await dormir(200); base = `http://localhost:${idx.servidor.address().port}`;
  ck = (await fetch(base + '/?token=s', { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
});
after(() => { filho?.kill(); evolucao.close(); setTimeout(() => process.exit(), 100); });
const parear = (codigo) => fetch(base + '/ponte/parear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo }) });

test('instalador é público e sem segredo; código exige painel, vale uma vez e trava após 5 erros', async () => {
  const sh = await (await fetch(base + '/i')).text(); assert.ok(sh.startsWith('#!/bin/bash') && !sh.includes('__SERVIDOR__')); assert.match(await (await fetch(base + '/i/compose.yml')).text(), /evolution-api/);
  assert.equal((await fetch(base + '/casa/codigo', { method: 'POST' })).status, 401);
  const c1 = pt.novoCodigo(); for (let i = 0; i < 6; i++) assert.equal((await parear('00000000x')).status, 403); assert.equal((await parear(c1)).status, 403);
  const html = await (await fetch(base + '/casa/codigo', { method: 'POST', headers: { cookie: ck } })).text(); const c = /bash i (\d{8})/.exec(html)[1];
  const r = await parear(c); token = await r.text(); assert.match(token, /^[0-9a-f]{64}$/); assert.equal((await parear(c)).status, 403);
});
test('sem o PC ligado não usa outro caminho', async () => { await assert.rejects(evo.estadoConexao(), /fora do ar/); assert.equal(await ag.estadoConexao(true), 'erro'); });
test('PC liga, recebe pedidos com a chave local e entrega mensagens', async () => {
  ligarFilho(); await dormir(900); assert.ok(pt.ponteLigada()); assert.equal(await evo.estadoConexao(), 'open'); assert.ok(pedidos.every((p) => p.k === 'chave-local'));
  assert.equal(pedidos.find((p) => p.u.includes('webhook/set')).b.webhook.url, 'http://ponte:3001/webhook');
  await fetch('http://localhost:39011/webhook', { method: 'POST', body: JSON.stringify({ event: 'messages.upsert', instance: 'suporte', data: { pushName: 'Zé', message: { conversation: 'oi é ç' }, key: { remoteJid: '5527955554444@s.whatsapp.net', id: 'w1', fromMe: false } } }) });
  await dormir(200); assert.equal(db.historico('5527955554444')[0].texto, 'oi é ç'); await ag.ciclo(); assert.match(pedidos.find((p) => p.u.includes('sendText')).b.text, /^\*Sofia\*/);
});
test('a ponte só aceita os caminhos do WhatsApp', async () => { for (const u of ['/manager', '/instance/delete/suporte', '/message/sendMedia/suporte', '/chat/../x']) assert.equal((await pt.pedir('GET', u)).status, 403, u); });
test('PC volta sozinho depois de cair; token errado é recusado', async () => {
  filho.kill(); await dormir(300); assert.ok(!pt.ponteLigada()); ligarFilho(); await dormir(900); assert.ok(pt.ponteLigada());
  filho.kill(); await dormir(200); const bom = token; token = 'f'.repeat(64); ligarFilho(); await dormir(700); assert.ok(!pt.ponteLigada()); token = bom;
});
