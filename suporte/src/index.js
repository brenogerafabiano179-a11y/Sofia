import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { cfg } from './config.js';
import * as db from './db.js';
import * as evo from './evolution.js';
import { acompanhando, ciclo, estadoConexao, pausado, prospectando, receberWebhook } from './agente.js';
import { etapaAtual, proximaTarefa } from './acompanhamento.js';
import { agora } from './horario.js';
import { conferirCodigo, montarPonte, novoCodigo, ponteLigada, usaPonte } from './ponte.js';
import { estadoExtensao, montarExtensao, parearExtensao, usaExtensao } from './extensao.js';
import { lerCsv } from './prospeccao.js';
import { buscasNoMes, pesquisando, pesquisar, trabalhando } from './pesquisador.js';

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

// ---------- PC de casa ----------
export const servidor = http.createServer(app);
montarPonte(app, servidor, { aoReceber: receberWebhook, aoLigar: async () => { await prepararEvolution(); await estadoConexao(true); } });

// ---------- extensão do Chrome ----------
montarExtensao(app, { aoReceber: receberWebhook });
app.post('/ext/parear', (req, res) => {
  if (!conferirCodigo(String(req.body?.codigo || '').replace(/\D/g, ''), 'ext')) return res.sendStatus(403);
  console.log('[extensao] autorizada');
  res.json({ token: parearExtensao() });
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
textarea{width:100%;font:13px/1.5 ui-monospace,monospace;padding:10px;border-radius:8px;border:1px solid #2a3739;background:#07090A;color:#F4F7F6}.duas{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px}
input{font:inherit;padding:9px;border-radius:8px;border:1px solid #2a3739;background:#07090A;color:#F4F7F6}</style><body>${corpo}`;
const STATUS = { ia: 'com a IA', humano: 'com você', optout: 'não quer mensagens' };

app.get('/', async (_, res) => {
  const estado = await estadoConexao(true), ok = Number(db.getEstado('veliora_ok', 0));
  const clinicas = db.todasClinicas().filter((c) => c.status === 'trialing' && Date.parse(c.criada_em) >= cfg.aPartirDe);
  res.send(pagina(`Atendimento Veliora`, `<h1>Atendimento Veliora</h1>
<div class="c">WhatsApp: ${estado === 'open' ? '<b class="ok">conectado</b>' : `<b class="ruim">${estado === 'erro' ? 'sem resposta da conexão' : 'desconectado'}</b> · <a href="/conectar">conectar agora</a>`}<br>
${usaExtensao() ? 'Conexão pela <a href="/extensao">extensão do Chrome</a>' : `Computador de casa: ${ponteLigada() ? '<b class="ok">ligado</b>' : usaPonte() ? '<b class="ruim">fora do ar</b>' : '<b class="ruim">não instalado</b>'} · <a href="/casa">${usaPonte() ? 'ver' : 'instalar'}</a>`}<br>
Respostas: ${pausado() ? '<b class="ruim">pausadas</b>' : '<b class="ok">ligadas</b>'}<br>
Dados do Veliora: ${ok ? `lidos em ${data(ok)}` : '<b class="ruim">ainda não lidos</b>'} <small>· agora ${agora().texto}</small><br><br>
${pausado() ? botao('/pausado/0', 'Ligar respostas', 'p') : botao('/pausado/1', 'Pausar tudo')}
</div>
<div class="duas"><div class="c"><h2>${esc(cfg.agentes.sofia.nome)} <small>· Comercial</small></h2>Responde interessados. ${prospectando() ? '<b class="ok">Prospecção ligada</b>' : '<b class="ruim">Prospecção desligada</b>'}<br>
<small>Hoje: ${db.chamadosNoDia(agora().data)} de ${cfg.limiteDia} clínicas · na fila: ${db.resumoLeads().novo || 0}</small><br><br>
${prospectando() ? botao('/prospectar/0', 'Desligar prospecção') : botao('/prospectar/1', 'Ligar prospecção')} <a class="b" href="/leads">Leads</a></div>
<div class="c"><h2>${esc(cfg.agentes.clara.nome)} <small>· Suporte e relacionamento</small></h2>Responde clientes. ${acompanhando() ? '<b class="ok">Acompanhamento ligado</b>' : '<b class="ruim">Acompanhamento desligado</b>'}<br>
<small>Chama as clínicas durante os 7 dias de teste</small><br><br>
${acompanhando() ? botao('/acompanhar/0', 'Desligar acompanhamento') : botao('/acompanhar/1', 'Ligar acompanhamento', 'p')}</div>
<div class="c"><h2>Pesquisador <small>· Leads</small></h2>Prepara a fila da ${esc(cfg.agentes.sofia.nome)}. ${trabalhando() ? '<b class="ok">Pesquisando agora</b>' : pesquisando() ? '<b class="ok">Ligado</b>' : '<b class="ruim">Desligado</b>'}<br>
<small>Todo dia às 7h · ${buscasNoMes()} de ${cfg.limiteBuscasMes} buscas no mês</small><br><br>
${pesquisando() ? botao('/pesquisar/0', 'Desligar') : botao('/pesquisar/1', 'Ligar', 'p')} ${trabalhando() ? '' : botao('/pesquisar/agora', 'Pesquisar agora')}</div></div>
<div class="c tab"><h2>Clínicas em teste</h2>${clinicas.length ? `<table><tr><th>Clínica<th>Termina<th>Falta fazer<th>Mensagens enviadas</tr>${clinicas.map((c) => `<tr><td>${esc(c.nome)}<br><small>${esc(c.responsavel)}</small><td>${data(Date.parse(c.teste_ate))}<td>${esc((proximaTarefa(c) || 'tudo pronto').split(':')[0])}<td>${db.passosDe(c.id).map((p) => esc(p.passo)).join(', ') || `<small>nenhuma${etapaAtual(c) ? ` · próxima: ${etapaAtual(c)}` : ''}</small>`}</tr>`).join('')}</table>` : '<small>Nenhuma clínica em teste agora.</small>'}</div>
<div class="c tab"><h2>Conversas</h2>${db.listarConversas().map((c) => `<p><a href="/conversa/${esc(c.numero)}">${esc(db.getClinica(c.clinica_id)?.nome || db.getLead(c.numero)?.empresa || c.nome || c.numero)}</a> · ${esc(cfg.agentes[db.agenteDe(c)].nome)} · <span class="${c.status === 'humano' ? 'ruim' : 'm'}">${STATUS[c.status]}</span> <small>· ${data(c.ultima_msg_em)}</small></p>`).join('') || '<small>Nenhuma conversa ainda.</small>'}</div>
<div class="c"><h2>Atividades</h2>${db.ultimasAtividades().map((a) => `<p><small>${data(a.criado_em)}</small> <b>${esc(a.agente === 'pesquisador' ? 'Pesquisador' : cfg.agentes[a.agente]?.nome || '')}</b> ${esc(a.clinica)}: ${esc(a.detalhe)}</p>`).join('') || '<small>Nada ainda.</small>'}</div>`));
});

app.get('/conversa/:n', (req, res) => {
  const c = db.getContato(req.params.n);
  if (!c) return res.status(404).send(pagina('Conversa', 'Não achei essa conversa. <a href="/">Voltar</a>'));
  res.send(pagina('Conversa', `<p><a href="/">← voltar</a></p><h1>${esc(db.getClinica(c.clinica_id)?.nome || db.getLead(c.numero)?.empresa || c.nome || c.numero)}</h1>
<p>${esc(cfg.agentes[db.agenteDe(c)].nome)} · ${STATUS[c.status]} · <a href="https://wa.me/${esc(c.numero)}" target="_blank" rel="noopener">abrir no WhatsApp</a></p>
${db.agenteDe(c) === 'clara' ? botao(`/area/${esc(c.numero)}/sofia`, 'Passar para a Sofia') : botao(`/area/${esc(c.numero)}/clara`, 'Passar para a Clara')}
${c.status === 'ia' ? botao(`/status/${esc(c.numero)}/humano`, 'Assumir a conversa') : botao(`/status/${esc(c.numero)}/ia`, 'Devolver para a IA', 'p')}
${db.historico(c.numero, 200).map((m) => `<div class="msg ${m.papel}"><small>${m.papel === 'ia' ? esc(cfg.agentes[m.agente || 'clara'].nome) : m.papel === 'humano' ? 'Você' : 'Cliente'} · ${data(m.criado_em)}</small><br>${esc(m.texto)}</div>`).join('')}`));
});

// Ações só por POST: abrir um link nunca muda nada
app.post('/status/:n/:s', (req, res) => {
  if (db.getContato(req.params.n) && ['ia', 'humano'].includes(req.params.s))
    db.atualizar(req.params.n, { status: req.params.s, humano_em: Date.now() });
  res.redirect(`/conversa/${encodeURIComponent(req.params.n)}`);
});
app.post('/area/:n/:a', (req, res) => {
  if (db.getContato(req.params.n) && cfg.agentes[req.params.a]) db.atualizar(req.params.n, { area: req.params.a });
  res.redirect(`/conversa/${encodeURIComponent(req.params.n)}`);
});
app.post('/prospectar/:v', (req, res) => { db.setEstado('prospectar', req.params.v === '1' ? '1' : '0'); res.redirect('/'); });
app.post('/pesquisar/:v', (req, res) => {
  if (req.params.v === 'agora') pesquisar({ forcar: true }); // roda em segundo plano
  else db.setEstado('pesquisar', req.params.v === '1' ? '1' : '0');
  res.redirect('/');
});
app.post('/pausado/:v', (req, res) => { db.setEstado('pausado', req.params.v === '1' ? '1' : '0'); res.redirect('/'); });
app.post('/acompanhar/:v', (req, res) => { db.setEstado('acompanhar', req.params.v === '1' ? '1' : '0'); res.redirect('/'); });

// ---------- leads da Sofia ----------
const NOME_STATUS = { novo: 'na fila', chamado: 'chamados', conversando: 'conversando', link_enviado: 'receberam o link', cliente: 'clientes', perdido: 'perdidos', optout: 'não querem mensagens', invalido: 'sem WhatsApp' };
app.get('/leads', (_, res) => res.send(pagina('Leads', `<p><a href="/">← voltar</a></p><h1>Leads da ${esc(cfg.agentes.sofia.nome)}</h1>
<div class="c">${Object.entries(db.resumoLeads()).map(([k, v]) => `<b>${v}</b> ${esc(NOME_STATUS[k] || k)}`).join(' · ') || 'Nenhum lead ainda.'}<br><br><a class="b" href="/leads.csv">Baixar planilha</a></div>
<div class="c"><h2>Adicionar leads</h2><p class="m">Cole do Excel com o cabeçalho. Só o telefone é obrigatório. Repetidos são ignorados.</p>
<form method="post" action="/leads"><textarea name="csv" rows="10" aria-label="Leads">telefone;nome;empresa;cidade\n</textarea><br><button class="p">Adicionar</button></form></div>`)));
app.post('/leads', express.urlencoded({ extended: false, limit: '5mb' }), (req, res) => {
  const l = lerCsv(req.body?.csv).map(({ telefone, nome, empresa, cidade, obs }) => ({ telefone, nome, empresa, cidade, obs }));
  const n = l.filter((x) => db.inserirLead(x)).length;
  res.send(pagina('Leads', `<h1>${n} leads novos</h1><p class="m">${l.length} linhas lidas.</p><a class="b" href="/leads">Voltar</a>`));
});
app.get('/leads.csv', (_, res) => {
  // Aspas e apóstrofo: o Excel não executa célula que começa com = + - @
  const cel = (v) => `"${String(v ?? '').replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="leads-veliora.csv"' });
  res.send('\uFEFF' + [['telefone', 'nome', 'empresa', 'cidade', 'status', 'chamado em', 'obs'].join(';'),
    ...db.todosLeads().map((l) => [l.telefone, l.nome, l.empresa, l.cidade, l.status, l.contatado_em ? data(l.contatado_em) : '', l.obs].map(cel).join(';'))].join('\r\n'));
});

app.get('/casa', (_, res) => {
  res.send(pagina('Computador de casa', `<p><a href="/">← voltar</a></p><h1>Computador de casa</h1>
<div class="c">${ponteLigada() ? '<b class="ok">Ligado</b>' : usaPonte() ? '<b class="ruim">Instalado, mas fora do ar</b>' : 'Ainda não instalado.'}</div>
<div class="c"><h2>${usaPonte() ? 'Instalar de novo' : 'Instalar'}</h2><p class="m">Um computador por vez. Gerar e usar um código novo desliga o anterior.</p>${botao('/casa/codigo', 'Gerar código', 'p')}</div>`));
});
app.post('/casa/codigo', (req, res) => {
  const c = novoCodigo(), base = cfg.painelUrl || `http://${req.headers.host}`;
  res.send(pagina('Código', `<p><a href="/casa">← voltar</a></p><h1>Digite no Ubuntu</h1><div class="c"><p class="m">1. Baixa o instalador</p><p style="font:600 17px ui-monospace,monospace;overflow-wrap:anywhere">curl -o i ${esc(base)}/i</p>
<p class="m">2. Instala. Ele pede a senha do Ubuntu.</p><p style="font:600 17px ui-monospace,monospace">sudo bash i ${c}</p></div><p class="m">O código vale 30 minutos e só funciona uma vez.</p>`));
});

app.get('/extensao', (_, res) => res.send(pagina('Extensão do Chrome', `<p><a href="/">← voltar</a></p><h1>Extensão do Chrome</h1>
<div class="c">${estadoExtensao() === 'open' ? '<b class="ok">Ligada</b> no seu WhatsApp Web' : '<b class="ruim">Sem sinal.</b> Abra o WhatsApp Web no Chrome com a extensão instalada.'}</div>
<div class="c"><p class="m">Gerar e usar um código novo desliga a extensão anterior.</p>${botao('/extensao/codigo', 'Gerar código', 'p')}</div>`)));
app.post('/extensao/codigo', (_, res) => res.send(pagina('Código', `<p><a href="/extensao">← voltar</a></p><h1>Digite no painel da extensão</h1><p style="font-size:40px;letter-spacing:6px;font-weight:700">${novoCodigo('ext')}</p><p class="m">Vale 30 minutos e só funciona uma vez.</p>`)));

app.get('/conectar', async (_, res) => {
  if (usaExtensao()) return res.redirect('/extensao');
  if ((await estadoConexao(true)) === 'open') return res.redirect('/');
  if (cfg.rota === 'casa' && !ponteLigada()) return res.send(pagina('Conectar WhatsApp', `<p><a href="/">← voltar</a></p><h1>Ligue primeiro o computador de casa</h1><p>Assim o WhatsApp conecta pela sua internet, e não pelo servidor dos Estados Unidos.</p><a class="b p" href="/casa">Computador de casa</a>`));
  res.send(pagina('Conectar WhatsApp', `<p><a href="/">← voltar</a></p><h1>Conectar o WhatsApp do Veliora</h1><p>Só conecte quando o celular voltar a aceitar aparelhos. Tentar várias vezes pode prolongar a restrição.</p><div class="c"><h2>Com código (mais fácil)</h2>
<form method="post" action="/codigo"><input name="numero" inputmode="numeric" placeholder="DDD + número" required> <button class="p">Gerar código</button></form>
<p class="m">A Sofia e a Clara usam o mesmo número.</p></div><div class="c"><h2>Com QR Code</h2><a class="b" href="/qr">Mostrar QR Code</a></div>`));
});
app.get('/qr', async (_, res) => {
  try {
    if ((await estadoConexao(true)) === 'open') return res.redirect('/');
    const r = await evo.pedirQr();
    res.send(pagina('QR Code', `<p><a href="/conectar">← voltar</a></p><h1>Leia com o celular do Veliora</h1><p>WhatsApp → Aparelhos conectados → Conectar um aparelho</p>${r?.base64 ? `<img src="${esc(r.base64)}" alt="QR Code" width="300" style="background:#fff;border-radius:12px">` : '<p>Gerando, aguarde…</p>'}`, '<meta http-equiv="refresh" content="25">'));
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

// Traz uma vez só a lista que estava no serviço antigo da Sofia
async function importarListaAntiga() {
  if (!cfg.importarUrl || db.getEstado('importou')) return;
  const DE_PARA = { novo: 'novo', aguardando: 'chamado', conversando: 'conversando', fechado: 'link_enviado', perdido: 'perdido', humano: 'conversando', optout: 'optout', invalido: 'invalido' };
  try {
    const r = await fetch(cfg.importarUrl, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`resposta ${r.status}`);
    const linhas = lerCsv(await r.text());
    if (!linhas.length) throw new Error('lista vazia');
    const n = linhas.filter((l) => db.inserirLead({ telefone: l.telefone, nome: l.nome, empresa: l.empresa, cidade: l.cidade, obs: l.endereco,
      status: DE_PARA[l.status] || 'conversando', contatado_em: l.contatado_em ? Date.now() : null })).length;
    db.setEstado('importou', Date.now());
    console.log(`[leads] ${n} importados de ${linhas.length}: ${JSON.stringify(db.resumoLeads())}`);
  } catch (e) { console.error('[leads] importação falhou:', e.message); }
}

async function prepararEvolution() {
  for (let i = 1; ; i++) {
    try { await evo.garantirInstancia(usaPonte() ? 'http://ponte:3001/webhook' : `${cfg.webhookUrl}/${senhaWebhook}`); console.log('[veliora] pronto para conectar o WhatsApp'); return; }
    catch (e) {
      if (usaPonte() && !ponteLigada()) return; // quando o PC voltar, tenta de novo
      console.log(`[veliora] Evolution ainda não respondeu (${i}): ${e.message.slice(0, 120)}`);
      await new Promise((ok) => setTimeout(ok, Math.min(60, 5 * i) * 1000));
    }
  }
}

async function iniciar() {
  await importarListaAntiga();
  // Correção única: este nome veio da página de outra clínica (15/12/2026)
  if (!db.getEstado('correcao_brdents')) {
    for (const l of db.todosLeads()) if (l.empresa === 'BRDents' && l.nome === 'Dr. Tiago Pinto') { db.atualizarLead(l.telefone, { nome: '' }); console.log('[leads] nome da BRDents removido'); }
    db.setEstado('correcao_brdents', '1');
  }
  if (cfg.prospectarDia && cfg.prospectarDia === agora().data && db.getEstado('auto_dia') !== cfg.prospectarDia) {
    db.setEstado('auto_dia', cfg.prospectarDia); db.setEstado('prospectar', '1');
    console.log('[veliora] prospecção ligada só para hoje');
  }
  if (!db.getEstado('cidades_misturadas') && db.resumoLeads().novo) {
    console.log(`[leads] fila alternando cidades: ${JSON.stringify(db.misturarCidades())}`);
    db.setEstado('cidades_misturadas', String(Date.now()));
  }
  pesquisar();
  setInterval(() => pesquisar(), 5 * 60000).unref?.();
  console.log(`[veliora] modelo=${cfg.mockIA ? 'simulado' : cfg.modelo} instância=${cfg.instancia} veliora=${cfg.velioraUrl ? 'sim' : 'não'}`);
  const tick = setInterval(ciclo, cfg.tickSeg * 1000);
  tick.unref?.();
  await prepararEvolution();
}
servidor.listen(cfg.porta, () => { console.log(`[veliora] painel na porta ${cfg.porta}`); iniciar(); });
