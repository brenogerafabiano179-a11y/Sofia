import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { cfg } from './config.js';
import * as db from './db.js';
import * as evo from './evolution.js';
import { ciclo, estadoConexao, pausado, pausar, receberWebhook } from './agente.js';
import { agora, podeDisparar, podeResponder } from './horario.js';
import { importarDeUrl } from './importar-maps.js';
import { notificar } from './aviso.js';

const app = express();
app.use(express.json({ limit: '5mb' }));

// ---------- WhatsApp -> bot ----------
app.post('/webhook', (req, res) => {
  res.sendStatus(200);
  receberWebhook(req.body);
});

// ---------- painel (protegido por ?token=ADMIN_TOKEN) ----------
const protegido = (req, res, next) => {
  if (!cfg.adminToken || req.query.token !== cfg.adminToken) return res.status(401).send('Token inválido');
  next();
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

app.get('/', protegido, async (req, res) => {
  const t = encodeURIComponent(req.query.token);
  const estado = await estadoConexao(true);
  const resumo = db.resumo();
  const proximo = Number(db.getEstado('proximo_disparo', '0'));
  const falta = Math.max(0, Math.round((proximo - Date.now()) / 60000));
  const conversas = db.listarConversas(40);
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SDR IA</title>
<style>body{font-family:system-ui;margin:0 auto;max-width:860px;padding:16px;background:#f6f7f9;color:#1d2433}
.card{background:#fff;border-radius:12px;padding:16px;margin:12px 0;box-shadow:0 1px 3px #0001}
.ok{color:#15803d}.ruim{color:#b91c1c}table{width:100%;border-collapse:collapse;font-size:14px}
td,th{padding:6px 4px;border-bottom:1px solid #eee;text-align:left}a.b{display:inline-block;padding:8px 14px;border-radius:8px;background:#1d2433;color:#fff;text-decoration:none;margin-right:6px}
.pill{display:inline-block;padding:2px 8px;border-radius:99px;background:#eef;margin:2px;font-size:13px}</style>
<h1>SDR IA</h1>
<div class="card">
 <b>WhatsApp:</b> <span class="${estado === 'open' ? 'ok' : 'ruim'}">${estado === 'open' ? 'conectado' : esc(estado)}</span>
 ${estado !== 'open' ? ` — <a href="/qr?token=${t}">conectar (QR code)</a>` : ''}<br>
 <b>Agente:</b> ${pausado() ? '<span class="ruim">PAUSADO</span>' : '<span class="ok">rodando</span>'}<br>
 <b>Agora:</b> ${agora().texto} · disparo ${podeDisparar() ? 'liberado' : 'fora do horário'} · respostas ${podeResponder() ? 'liberadas' : 'fora do horário'}<br>
 <b>Hoje:</b> ${db.contatadosNoDia(agora().data)} de ${cfg.limiteDia} conversas novas · próxima em ~${falta} min<br><br>
 ${pausado() ? `<a class="b" href="/retomar?token=${t}">Retomar</a>` : `<a class="b" href="/pausar?token=${t}">Pausar tudo</a>`}
 <a class="b" href="/importar?token=${t}">Importar leads</a>
 <a class="b" href="/exportar?token=${t}">Baixar planilha</a>
</div>
<div class="card"><b>Leads por status</b><br>${Object.entries(resumo).map(([k, v]) => `<span class="pill">${esc(k)}: ${v}</span>`).join('') || 'nenhum lead ainda'}</div>
<div class="card"><b>Últimas conversas</b><table><tr><th>Lead</th><th>Status</th><th>Última msg</th><th></th></tr>
${conversas.map((c) => `<tr><td>${esc(c.nome || c.telefone)}<br><small>${esc(c.empresa)}</small></td><td>${esc(c.status)}</td>
<td>${c.ultimo_papel === 'lead' ? '⏳ dele' : 'nossa'} · ${new Date(c.ultima_msg_em).toLocaleString('pt-BR', { timeZone: cfg.fuso })}</td>
<td><a href="/conversa/${esc(c.telefone)}?token=${t}">ver</a></td></tr>`).join('')}</table></div>`);
});

app.get('/conversa/:tel', protegido, (req, res) => {
  const t = encodeURIComponent(req.query.token);
  const lead = db.getLead(req.params.tel);
  if (!lead) return res.status(404).send('Não achei esse lead');
  const msgs = db.historico(lead.telefone, 200);
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui;max-width:640px;margin:0 auto;padding:16px;background:#efeae2}
.m{max-width:80%;padding:8px 12px;border-radius:10px;margin:6px 0;white-space:pre-wrap}
.lead{background:#fff}.bot{background:#d9fdd3;margin-left:auto}.humano{background:#cfe9ff;margin-left:auto}
small{color:#667}</style>
<p><a href="/?token=${t}">← voltar</a></p><h2>${esc(lead.nome || lead.telefone)}</h2>
<p>${esc(lead.empresa)} · status: <b>${esc(lead.status)}</b> · <a href="https://wa.me/${esc(lead.wa || lead.telefone)}">abrir no WhatsApp</a>
 · ${lead.status === 'humano' ? `<a href="/devolver/${esc(lead.telefone)}?token=${t}">devolver pra IA</a>` : `<a href="/assumir/${esc(lead.telefone)}?token=${t}">assumir (parar IA)</a>`}</p>
${msgs.map((m) => `<div class="m ${m.papel}"><small>${m.papel === 'lead' ? 'lead' : m.papel === 'bot' ? 'IA' : 'você'}</small><br>${esc(m.texto)}</div>`).join('')}`);
});

app.get('/assumir/:tel', protegido, (req, res) => {
  db.atualizar(req.params.tel, { status: 'humano' });
  res.redirect(`/conversa/${req.params.tel}?token=${encodeURIComponent(req.query.token)}`);
});
app.get('/devolver/:tel', protegido, (req, res) => {
  db.atualizar(req.params.tel, { status: 'conversando' });
  res.redirect(`/conversa/${req.params.tel}?token=${encodeURIComponent(req.query.token)}`);
});
app.get('/pausar', protegido, (req, res) => { pausar(true); res.redirect(`/?token=${encodeURIComponent(req.query.token)}`); });
app.get('/retomar', protegido, (req, res) => { pausar(false); res.redirect(`/?token=${encodeURIComponent(req.query.token)}`); });

const PAGINA = (corpo) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:system-ui;text-align:center;padding:24px;max-width:520px;margin:0 auto">${corpo}`;

app.get('/qr', protegido, async (req, res) => {
  const t = encodeURIComponent(req.query.token);
  try {
    if ((await estadoConexao(true)) === 'open') return res.redirect(`/?token=${t}`);
    const r = await evo.pedirQr();
    const img = r?.base64 ? `<img src="${r.base64}" style="width:300px">` : `<p>QR ainda não gerado, aguarde...</p>`;
    res.send(PAGINA(`<meta http-equiv="refresh" content="30"><h2>Conectar WhatsApp</h2>
<p>No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho → leia o QR.</p>${img}
<p><small>A página atualiza sozinha a cada 30s.</small></p><hr>
<h3>QR não funciona? Conecte com código</h3>
<form action="/codigo"><input type="hidden" name="token" value="${esc(req.query.token)}">
<input name="numero" placeholder="5527996082411" style="padding:10px;font-size:16px;width:200px">
<button style="padding:10px 16px;font-size:16px">Gerar código</button></form>
<p><a href="/reconectar?token=${t}">Recomeçar a conexão do zero</a></p>`));
  } catch (e) {
    res.status(500).send('Erro ao pedir QR: ' + esc(e.message));
  }
});

app.get('/codigo', protegido, async (req, res) => {
  const t = encodeURIComponent(req.query.token);
  const numero = db.normalizarTelefone(req.query.numero);
  try {
    await evo.reiniciarConexao();
    await new Promise((ok) => setTimeout(ok, 3000));
    const r = await evo.pedirQr(numero);
    const codigo = r?.pairingCode;
    res.send(PAGINA(codigo
      ? `<h2>Seu código</h2><p style="font-size:44px;letter-spacing:6px;font-weight:bold">${esc(codigo)}</p>
<p>No celular do número <b>${esc(numero)}</b>:<br>WhatsApp → Aparelhos conectados → Conectar um aparelho →<br><b>Conectar com número de telefone</b> → digite o código.</p>
<p>O código vale por pouco tempo. Se expirar, <a href="/codigo?token=${t}&numero=${esc(numero)}">gere outro</a>.</p>
<p><a href="/?token=${t}">Ir para o painel</a></p>`
      : `<p>A Evolution não devolveu código. Resposta: <code>${esc(JSON.stringify(r).slice(0, 300))}</code></p><p><a href="/qr?token=${t}">voltar</a></p>`));
  } catch (e) {
    res.status(500).send(PAGINA('Erro ao gerar código: ' + esc(e.message)));
  }
});

app.get('/reconectar', protegido, async (req, res) => {
  await evo.reiniciarConexao();
  setTimeout(() => res.redirect(`/qr?token=${encodeURIComponent(req.query.token)}`), 4000);
});

// ---------- importar leads ----------
// dados/leads.csv com cabeçalho: telefone;nome;empresa;cidade;obs  (aceita ; ou ,)
function importarCsv(conteudo) {
  if (conteudo === undefined) {
    const arq = path.join(cfg.pastaDados, 'leads.csv');
    if (!fs.existsSync(arq)) return { novos: 0, total: 0 };
    conteudo = fs.readFileSync(arq, 'utf8');
  }
  const linhas = conteudo.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!linhas.length) return { novos: 0 };
  const sep = linhas[0].includes(';') ? ';' : ',';
  const cab = linhas[0].split(sep).map((c) => c.trim().toLowerCase());
  let novos = 0;
  for (const l of linhas.slice(1)) {
    const v = l.split(sep);
    const row = Object.fromEntries(cab.map((c, i) => [c, (v[i] || '').trim()]));
    if (db.inserirLead(row)) novos++;
  }
  return { novos, total: linhas.length - 1 };
}

app.get('/importar', protegido, (req, res) => {
  const t = encodeURIComponent(req.query.token);
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:system-ui;max-width:760px;margin:0 auto;padding:16px">
<p><a href="/?token=${t}">← voltar</a></p><h2>Importar leads</h2>
<p>Cole aqui (do Excel ou de um CSV). A primeira linha é o cabeçalho; só <b>telefone</b> é obrigatório. Repetidos são ignorados.</p>
<form method="post" action="/importar?token=${t}">
<textarea name="csv" rows="14" style="width:100%;font-family:monospace">telefone;nome;empresa;cidade;obs
</textarea><br><br><button style="padding:10px 18px">Importar</button></form>`);
});
app.get('/exportar', protegido, (req, res) => {
  const linhas = db.todosLeads();
  const cel = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const cab = 'ordem;telefone;whatsapp;nome;empresa;cidade;status;contatado_em;endereco';
  const corpo = linhas.map((l) => [l.ordem, l.telefone, l.wa, l.nome, l.empresa, l.cidade, l.status,
    l.contatado_em ? new Date(l.contatado_em).toLocaleString('pt-BR', { timeZone: cfg.fuso }) : '', l.obs].map(cel).join(';'));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="leads-sofia.csv"');
  res.send('﻿' + [cab, ...corpo].join('\r\n'));
});

app.post('/importar', protegido, express.urlencoded({ extended: false, limit: '5mb' }), (req, res) => {
  // Excel cola com TAB: converte para ;
  const r = importarCsv(String(req.body.csv || '').replace(/\t/g, ';'));
  res.send(`<p style="font-family:system-ui">Importados: ${r.novos} novos (de ${r.total ?? 0} linhas). <a href="/?token=${encodeURIComponent(req.query.token)}">voltar</a></p>`);
});

// ---------- partida ----------
async function iniciar() {
  // A Sofia agora atende junto com a Clara (branch suporte, pasta suporte/). Aqui só fica o painel antigo, para consulta.
  if (process.env.ENCERRADA === '1') { console.log('[sdr] serviço encerrado: a Sofia mudou para o Atendimento Veliora'); return; }
  console.log(`[sdr] modelo=${cfg.mockIA ? 'MOCK' : cfg.modelo} instância=${cfg.instancia}`);
  const r = importarCsv();
  if (r.novos) console.log(`[sdr] ${r.novos} leads novos importados do leads.csv`);
  // Lista do Maps por URL (uma vez por URL)
  if (process.env.LEADS_URL && db.getEstado('leads_url') !== process.env.LEADS_URL) {
    try {
      const ri = await importarDeUrl(process.env.LEADS_URL);
      db.setEstado('leads_url', process.env.LEADS_URL);
      console.log(`[sdr] lista do Maps: ${JSON.stringify(ri)}`);
    } catch (e) { console.error('[sdr] falha ao importar LEADS_URL:', e.message); }
  }
  // Listas que vêm junto com o código (pasta leads/ do repositório). Repetidos são ignorados.
  const pastaLeads = process.env.PASTA_LEADS || '/app/leads';
  if (fs.existsSync(pastaLeads)) {
    for (const f of fs.readdirSync(pastaLeads).filter((x) => x.endsWith('.csv')).sort()) {
      const ri = importarCsv(fs.readFileSync(path.join(pastaLeads, f), 'utf8'));
      console.log(`[sdr] ${f}: ${ri.novos} novos de ${ri.total} linhas`);
    }
  }

  for (let i = 1; ; i++) {
    try { await evo.garantirInstancia(); break; }
    catch (e) {
      console.log(`[sdr] Evolution ainda não respondeu (${e.message.slice(0, 80)}), tentando de novo... (${i})`);
      await new Promise((ok) => setTimeout(ok, 5000));
    }
  }
  await notificar('🟢 Sofia ligada', 'A Sofia (re)iniciou no servidor. Se o WhatsApp dela cair, você recebe um aviso aqui.');
  setInterval(ciclo, cfg.tickSeg * 1000);
  ciclo();
}

app.listen(cfg.porta, () => {
  console.log(`[sdr] painel em http://localhost:${cfg.porta}/?token=SEU_ADMIN_TOKEN`);
  iniciar();
});
