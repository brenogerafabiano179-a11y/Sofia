import crypto from 'node:crypto';
import express from 'express';
import { cfg } from './config.js';
import * as db from './db.js';
import * as evo from './evolution.js';
import { acompanhando, ciclo, estadoConexao, pausado, receberWebhook } from './agente.js';
import { etapaAtual, proximaTarefa } from './acompanhamento.js';
import { agora } from './horario.js';

export const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));
app.get('/saude', (_, res) => res.send('ok'));

// O endereço é público, então o webhook leva uma senha derivada da chave da Evolution
export const senhaWebhook = crypto.createHash('sha256').update('webhook:' + cfg.evoKey).digest('hex').slice(0, 32);
app.post('/webhook/:senha', (req, res) => {
  if (req.params.senha !== senhaWebhook) return res.sendStatus(404);
  res.sendStatus(200);
  receberWebhook(req.body);
});

// ---------- acesso: abre uma vez com ?token=..., depois fica no cookie ----------
const igual = (a, b) => { const h = (x) => crypto.createHash('sha256').update(String(x)).digest(); return crypto.timingSafeEqual(h(a), h(b)); };
app.use((req, res, next) => {
  res.set({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
  if (!cfg.adminToken) return res.status(503).send('Falta configurar ADMIN_TOKEN');
  if (typeof req.query.token === 'string' && igual(req.query.token, cfg.adminToken)) {
    res.cookie('painel', cfg.adminToken, { httpOnly: true, secure: cfg.painelUrl.startsWith('https'), sameSite: 'lax', maxAge: 90 * 86400000 });
    return res.redirect(req.path);
  }
  const c = /(?:^|;\s*)painel=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  if (!c || !igual(decodeURIComponent(c), cfg.adminToken)) return res.status(401).send('Abra pelo link do painel que tem o token.');
  next();
});

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const data = (ms) => new Date(ms).toLocaleString('pt-BR', { timeZone: cfg.fuso, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const botao = (acao, texto, cls = '') => `<form method="post" action="${acao}"><button class="${cls}">${texto}</button></form>`;
const pagina = (titulo, corpo, extra = '') => `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title>${extra}
<style>:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0 auto;max-width:920px;padding:20px 16px 60px;background:#07090A;color:#F4F7F6;font:15px/1.5 system-ui,sans-serif}
h1{font-size:22px;margin:0 0 16px}h2{font-size:16px;margin:0 0 10px}a{color:#2DD4BF}.c{background:#111618;border-radius:12px;padding:16px;margin:0 0 14px}
small,.m{color:#8A9693}.ok{color:#10B981}.ruim{color:#f87171}form{display:inline}button,.b{display:inline-block;font:inherit;font-weight:600;border:0;border-radius:8px;padding:9px 14px;margin:4px 6px 4px 0;background:#1f2a2d;color:#F4F7F6;cursor:pointer;text-decoration:none}
button.p,.b.p{background:#10B981;color:#04110c}.tab{overflow-x:auto}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:8px 10px 8px 0;border-top:1px solid #1f2a2d;vertical-align:top}th{color:#8A9693;font-weight:500;border:0}
.msg{max-width:82%;padding:9px 12px;border-radius:12px;margin:6px 0;white-space:pre-wrap;overflow-wrap:anywhere;background:#161D1F}.ia{background:#0c3b2e;margin-left:auto}.humano{background:#143d52;margin-left:auto}
input{font:inherit;padding:9px;border-radius:8px;border:1px solid #2a3739;background:#07090A;color:#F4F7F6}</style><body>${corpo}`;
const STATUS = { ia: 'com a IA', humano: 'com você', optout: 'não quer mensagens' };

app.get('/', async (_, res) => {
  const estado = await estadoConexao(true), ok = Number(db.getEstado('veliora_ok', 0));
  const clinicas = db.todasClinicas().filter((c) => c.status === 'trialing' && Date.parse(c.criada_em) >= cfg.aPartirDe);
  res.send(pagina(`Suporte Veliora`, `<h1>${esc(cfg.nome)} · Suporte e Relacionamento</h1>
<div class="c">WhatsApp: ${estado === 'open' ? '<b class="ok">conectado</b>' : `<b class="ruim">${estado === 'erro' ? 'sem resposta da conexão' : 'desconectado'}</b> · <a href="/conectar">conectar agora</a>`}<br>
Respostas: ${pausado() ? '<b class="ruim">pausadas</b>' : '<b class="ok">ligadas</b>'}<br>
Acompanhamento do teste: ${acompanhando() ? '<b class="ok">ligado</b>' : '<b class="ruim">desligado</b> <small>(não chama ninguém)</small>'}<br>
Dados do Veliora: ${ok ? `lidos em ${data(ok)}` : '<b class="ruim">ainda não lidos</b>'} <small>· agora ${agora().texto}</small><br><br>
${pausado() ? botao('/pausado/0', 'Ligar respostas', 'p') : botao('/pausado/1', 'Pausar tudo')}
${acompanhando() ? botao('/acompanhar/0', 'Desligar acompanhamento') : botao('/acompanhar/1', 'Ligar acompanhamento', 'p')}</div>
<div class="c tab"><h2>Clínicas em teste</h2>${clinicas.length ? `<table><tr><th>Clínica<th>Termina<th>Falta fazer<th>Mensagens enviadas</tr>${clinicas.map((c) => `<tr><td>${esc(c.nome)}<br><small>${esc(c.responsavel)}</small><td>${data(Date.parse(c.teste_ate))}<td>${esc((proximaTarefa(c) || 'tudo pronto').split(':')[0])}<td>${db.passosDe(c.id).map((p) => esc(p.passo)).join(', ') || `<small>nenhuma${etapaAtual(c) ? ` · próxima: ${etapaAtual(c)}` : ''}</small>`}</tr>`).join('')}</table>` : '<small>Nenhuma clínica em teste agora.</small>'}</div>
<div class="c tab"><h2>Conversas</h2>${db.listarConversas().map((c) => `<p><a href="/conversa/${esc(c.numero)}">${esc(db.getClinica(c.clinica_id)?.nome || c.nome || c.numero)}</a> · <span class="${c.status === 'humano' ? 'ruim' : 'm'}">${STATUS[c.status]}</span> <small>· ${data(c.ultima_msg_em)}</small></p>`).join('') || '<small>Nenhuma conversa ainda.</small>'}</div>
<div class="c"><h2>Atividades</h2>${db.ultimasAtividades().map((a) => `<p><small>${data(a.criado_em)}</small> ${esc(a.clinica)}: ${esc(a.detalhe)}</p>`).join('') || '<small>Nada ainda.</small>'}</div>`));
});

app.get('/conversa/:n', (req, res) => {
  const c = db.getContato(req.params.n);
  if (!c) return res.status(404).send(pagina('Conversa', 'Não achei essa conversa. <a href="/">Voltar</a>'));
  res.send(pagina('Conversa', `<p><a href="/">← voltar</a></p><h1>${esc(db.getClinica(c.clinica_id)?.nome || c.nome || c.numero)}</h1>
<p>${STATUS[c.status]} · <a href="https://wa.me/${esc(c.numero)}" target="_blank" rel="noopener">abrir no WhatsApp</a></p>
${c.status === 'ia' ? botao(`/status/${esc(c.numero)}/humano`, 'Assumir a conversa') : botao(`/status/${esc(c.numero)}/ia`, 'Devolver para a IA', 'p')}
${db.historico(c.numero, 200).map((m) => `<div class="msg ${m.papel}"><small>${m.papel === 'ia' ? esc(cfg.nome) : m.papel === 'humano' ? 'Você' : 'Cliente'} · ${data(m.criado_em)}</small><br>${esc(m.texto)}</div>`).join('')}`));
});

// Ações só por POST: abrir um link nunca muda nada
app.post('/status/:n/:s', (req, res) => {
  if (db.getContato(req.params.n) && ['ia', 'humano'].includes(req.params.s))
    db.atualizar(req.params.n, { status: req.params.s, humano_em: Date.now() });
  res.redirect(`/conversa/${encodeURIComponent(req.params.n)}`);
});
app.post('/pausado/:v', (req, res) => { db.setEstado('pausado', req.params.v === '1' ? '1' : '0'); res.redirect('/'); });
app.post('/acompanhar/:v', (req, res) => { db.setEstado('acompanhar', req.params.v === '1' ? '1' : '0'); res.redirect('/'); });

app.get('/conectar', async (_, res) => {
  if ((await estadoConexao(true)) === 'open') return res.redirect('/');
  res.send(pagina('Conectar WhatsApp', `<p><a href="/">← voltar</a></p><h1>Conectar o WhatsApp do suporte</h1><div class="c"><h2>Com código (mais fácil)</h2>
<form method="post" action="/codigo"><input name="numero" inputmode="numeric" placeholder="DDD + número" required> <button class="p">Gerar código</button></form>
<p class="m">Use o número do <b>suporte</b>, não o da Sofia.</p></div><div class="c"><h2>Com QR Code</h2><a class="b" href="/qr">Mostrar QR Code</a></div>`));
});
app.get('/qr', async (_, res) => {
  try {
    if ((await estadoConexao(true)) === 'open') return res.redirect('/');
    const r = await evo.pedirQr();
    res.send(pagina('QR Code', `<p><a href="/conectar">← voltar</a></p><h1>Leia com o celular do suporte</h1><p>WhatsApp → Aparelhos conectados → Conectar um aparelho</p>${r?.base64 ? `<img src="${esc(r.base64)}" alt="QR Code" width="300" style="background:#fff;border-radius:12px">` : '<p>Gerando, aguarde…</p>'}`, '<meta http-equiv="refresh" content="25">'));
  } catch (e) { console.error('[qr]', e.message); res.status(502).send(pagina('Erro', 'A conexão não respondeu. <a href="/qr">Tentar de novo</a>')); }
});
app.post('/codigo', express.urlencoded({ extended: false }), async (req, res) => {
  const numero = db.normalizarTelefone(req.body?.numero);
  if (numero.length < 12) return res.status(400).send(pagina('Número', 'Número incompleto. <a href="/conectar">Voltar</a>'));
  try {
    if ((await estadoConexao(true)) === 'open') return res.redirect('/');
    await evo.reiniciarConexao();
    await new Promise((ok) => setTimeout(ok, 3000));
    const codigo = (await evo.pedirQr(numero))?.pairingCode;
    res.send(pagina('Código', codigo ? `<h1>Digite este código no celular</h1><p style="font-size:40px;letter-spacing:6px;font-weight:700">${esc(codigo)}</p>
<p>WhatsApp → Aparelhos conectados → Conectar um aparelho → <b>Conectar com número de telefone</b></p><p class="m">Vale por pouco tempo.</p><a class="b p" href="/">Já digitei</a> <a class="b" href="/conectar">Gerar outro</a>`
      : 'Não veio código. <a href="/conectar">Tentar de novo</a> ou use o <a href="/qr">QR Code</a>.'));
  } catch (e) { console.error('[codigo]', e.message); res.status(502).send(pagina('Erro', 'A conexão não respondeu. <a href="/conectar">Tentar de novo</a>')); }
});

async function iniciar() {
  console.log(`[suporte] modelo=${cfg.mockIA ? 'simulado' : cfg.modelo} instância=${cfg.instancia} veliora=${cfg.velioraUrl ? 'sim' : 'não'}`);
  const tick = setInterval(ciclo, cfg.tickSeg * 1000);
  tick.unref?.();
  for (let i = 1; ; i++) {
    try { await evo.garantirInstancia(`${cfg.webhookUrl}/${senhaWebhook}`); console.log('[suporte] pronto para conectar o WhatsApp'); break; }
    catch (e) { console.log(`[suporte] Evolution ainda não respondeu (${i}): ${e.message.slice(0, 120)}`); await new Promise((ok) => setTimeout(ok, Math.min(60, 5 * i) * 1000)); }
  }
}
export const servidor = app.listen(cfg.porta, () => { console.log(`[suporte] painel na porta ${cfg.porta}`); iniciar(); });
