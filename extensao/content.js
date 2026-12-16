// Sofia no WhatsApp Web: abre a conversa, coloca a mensagem, envia e lê as respostas.
// Só lê conversas que a própria Sofia abriu. Grupos e os outros contatos ficam de fora.
(() => {
  'use strict';
  if (window.__sofiaWa) return;
  window.__sofiaWa = true;

  // ---------- Se o WhatsApp mudar de tela, ajuste só este bloco ----------
  const SEL = {
    logado: '#pane-side',
    cabecalho: '#main header',
    titulo: '[data-testid="conversation-info-header-chat-title"]',
    linha: '#main div[data-id]',
    copia: '.copyable-text[data-pre-plain-text]',
    texto: '[data-testid="selectable-text"], span.selectable-text',
    balao: '[data-testid="msg-container"]',
    caixa: '#main footer [contenteditable="true"]',
    enviar: ['#main footer [data-testid="compose-btn-send"]', '#main footer button[aria-label="Enviar"]', '#main footer button[aria-label="Send"]', '#main footer [data-icon="wds-ic-send-filled"]', '#main footer [data-icon="send"]'],
    aviso: '[data-testid="confirm-popup"], [role="dialog"]',
    conversa: '#pane-side [role="row"], #pane-side [role="listitem"]',
    naoLida: '[data-testid="icon-unread-count"], [aria-label*="não lida"], [aria-label*="unread"]',
  };
  const SEM_WHATS = /inválido|invalido|invalid|não está no whatsapp|isn.t on whatsapp|not on whatsapp/i;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const letras = (s) => String(s || '').replace(/[*\s​-‏﻿]/g, '');
  const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
  const sorteio = (a, b) => a + Math.random() * (b - a);

  // ---------- leitura da tela ----------
  const linhas = () => $$(SEL.linha).filter((el) => el.querySelector(SEL.copia) || el.querySelector(SEL.balao));
  const titulo = () => {
    const c = $(SEL.cabecalho);
    if (!c) return '';
    const t = $(SEL.titulo, c);
    return (t?.getAttribute('title') || t?.textContent || $('span[title]', c)?.getAttribute('title') || $('span[dir="auto"]', c)?.textContent || '').trim();
  };
  function minha(el) {
    const id = el.dataset.id || '';
    if (id.startsWith('true_')) return true;
    if (id.startsWith('false_')) return false;
    if ($('[data-testid="tail-out"]', el)) return true;
    if ($('[data-testid="tail-in"]', el)) return false;
    const nomes = $$('[aria-label]', el).map((n) => n.getAttribute('aria-label').trim());
    if (nomes.some((l) => /^(você|you)\s*:$/i.test(l))) return true;
    if (nomes.some((l) => l.endsWith(':'))) return false;
    const b = ($(SEL.balao, el) || $(SEL.copia, el)).getBoundingClientRect(), a = $('#main').getBoundingClientRect();
    return a.right - b.right < b.left - a.left;
  }
  function midia(el) {
    if ($('[data-icon*="ptt"], [data-icon*="audio"], audio', el)) return 'áudio';
    if ($('[data-icon*="video"], video', el)) return 'vídeo';
    if ($('[data-testid*="sticker"]', el)) return 'figurinha';
    if ($('[data-icon*="document"], [data-testid*="document"]', el)) return 'documento';
    if ($('img[src^="blob:"]', el)) return 'imagem';
    return null;
  }
  function ler(el) {
    const c = $(SEL.copia, el);
    const texto = c ? $$(SEL.texto, c).filter((n) => !n.parentElement.closest(SEL.texto)).map((n) => n.innerText ?? n.textContent).join(' ').trim() : '';
    return { id: el.dataset.id, minha: minha(el), texto, midia: midia(el) };
  }
  const ehGrupo = () => $$(SEL.linha).some((el) => (el.dataset.id || '').includes('@g.us'));
  const caixa = () => $(SEL.caixa);
  const textoCaixa = () => { const c = caixa(); return c ? c.innerText ?? c.textContent : ''; };
  async function limparCaixa() {
    const c = caixa();
    if (!c || !letras(textoCaixa())) return;
    c.focus();
    document.execCommand('selectAll');
    document.execCommand('delete');
    await dorme(200);
  }
  const semWhatsapp = () => $$(SEL.aviso).find((d) => SEM_WHATS.test(d.textContent));

  // ---------- memória (sobrevive quando a página recarrega) ----------
  let S = { ligada: false, revisar: true, tarefa: null, titulos: {}, lidos: [], resultados: [], ativos: [], ultimoNovo: 0 };
  let morta = false;
  const salvar = async (m) => { Object.assign(S, m); await chrome.storage.local.set({ s: S }); };
  const pedir = async (m) => {
    try { return (await chrome.runtime.sendMessage(m)) || {}; }
    catch { morta = !chrome.runtime?.id; return { ok: false }; }
  };

  // ---------- você está usando a aba? ----------
  let mexeu = 0;
  for (const ev of ['keydown', 'mousedown', 'wheel']) document.addEventListener(ev, (e) => { if (e.isTrusted && !e.composedPath().includes(casa)) mexeu = Date.now(); }, true);
  const livre = () => Date.now() - mexeu > 45000 && !letras(textoCaixa());

  // ---------- sinal para o servidor ----------
  let ultimoSinal = 0, painel = { servidor: null, aviso: '', conectada: true };
  async function sinalizar(mensagens = [], pronto = true) {
    ultimoSinal = Date.now();
    const resultados = S.resultados.slice(0, 20);
    const r = await pedir({ tipo: 'sinal', corpo: { pronto, livre: pronto && !S.tarefa && livre(), mensagens, resultados } });
    painel.conectada = !r.semToken;
    if (!r.ok) { painel.aviso = r.semToken ? '' : 'Sem contato com o servidor. Tentando de novo.'; return false; }
    painel.aviso = '';
    painel.servidor = r.dados.estado;
    const mudou = { ativos: r.dados.ativos || S.ativos, resultados: S.resultados.filter((x) => !resultados.includes(x)) };
    if (mensagens.length) mudou.lidos = [...S.lidos, ...mensagens.map((m) => m.id)].slice(-3000);
    const t = r.dados.tarefa;
    if (t && /^\d{12,13}$/.test(t.numero) && t.texto) mudou.tarefa = { ...t, fase: 'abrir', tentativas: 0 };
    await salvar(mudou);
    return true;
  }
  async function concluir(resultado) {
    const t = S.tarefa;
    if (t && resultado.ok) { await dorme(800); abertaAgora = { numero: t.numero, titulo: titulo() }; await lembrarTitulo(t.numero); }
    const m = { tarefa: null };
    if (t && t.id) m.resultados = [...S.resultados, { id: t.id, numero: t.numero, texto: t.texto, ...resultado }];
    if (resultado.ok) { m.lidos = [...S.lidos, resultado.msg_id].slice(-3000); if (t.novo) m.ultimoNovo = Date.now(); }
    await salvar(m);
    await sinalizar();
  }

  // ---------- conversas da Sofia ----------
  async function lembrarTitulo(numero) {
    // O nome pode mudar depois da primeira mensagem, e a lista pode mostrar outro que o topo
    const nomes = new Set([titulo(), $('#pane-side [aria-selected="true"] span[title]')?.getAttribute('title').trim()]);
    const t = { ...S.titulos };
    for (const n of nomes) if (n && t[n] !== numero) t[n] = t[n] ? 'repetido' : numero;
    await salvar({ titulos: t });
  }
  // Contato sem nome aparece como número: com ou sem o nono dígito é a mesma pessoa
  const curto = (s) => { const d = s.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return d.slice(0, 2) + d.slice(-8); };
  function numeroDoTitulo(t) {
    if (!t) return null;
    if (/^[+\d\s()-]{10,}$/.test(t)) return S.ativos.find((n) => curto(n) === curto(t)) || null;
    const n = S.titulos[t];
    return n && n !== 'repetido' && S.ativos.includes(n) ? n : null;
  }
  let abertaAgora = null; // { numero, titulo } quando fui eu que abri
  function numeroDaAberta() {
    const t = titulo();
    if (!t || ehGrupo()) return null;
    if (abertaAgora?.titulo === t) return abertaAgora.numero;
    const n = numeroDoTitulo(t);
    // Confere se há mensagem assinada por ela na tela: nome igual não basta
    const assinada = linhas().some((el) => { const m = ler(el); return m.minha && /^(Sofia|Clara)(\s|$)/.test(m.texto.replace(/\*/g, '')); });
    return n && assinada ? n : null;
  }
  function novidades(numero) {
    const lidos = new Set(S.lidos);
    return linhas().slice(-20).map(ler).filter((m) => m.id && !lidos.has(m.id) && (m.texto || m.midia)).map((m) => ({ ...m, numero, nome: titulo() }));
  }
  const tentei = new Map();
  function naoLidaDaSofia() {
    for (const c of $$(SEL.conversa)) {
      if (!$(SEL.naoLida, c)) continue;
      const n = $$('span[title]', c).slice(0, 1).map((s) => numeroDoTitulo(s.getAttribute('title').trim()))[0];
      if (n && Date.now() - (tentei.get(n) || 0) > 60000) return n;
    }
    return null;
  }

  // ---------- executar uma tarefa ----------
  let preparo = null; // { desde, antes:Set, titulo, quando }
  let cliqueEnviar = false, cliquePular = false;
  async function executar() {
    const t = S.tarefa;
    if (t.fase === 'enviando' && !preparo) return concluir({ ok: false, erro: 'desconhecido' }); // recarregou no meio do envio: nunca repete
    if (t.fase === 'pronta' && !preparo) t.fase = 'abrir';
    if (t.fase === 'abrir') {
      if (t.novo && Date.now() - S.ultimoNovo < 5 * 60000) return concluir({ ok: false, erro: 'nao_entregue' });
      if (t.tentativas >= 2) return concluir({ ok: false, erro: 'nao_enviada' });
      await salvar({ tarefa: { ...t, fase: 'abrindo', tentativas: t.tentativas + 1, em: Date.now() } });
      location.assign(`https://web.whatsapp.com/send?phone=${t.numero}${t.texto ? `&text=${encodeURIComponent(t.texto)}` : ''}`);
      return void (await dorme(8000));
    }
    if (t.fase === 'abrindo') {
      const av = semWhatsapp();
      if (av) { ($('button', av) || av).click(); return concluir({ ok: false, erro: t.texto ? 'sem_whatsapp' : 'nao_enviada' }); }
      const certa = titulo() && caixa() && (!t.texto || letras(textoCaixa()) === letras(t.texto));
      if (!certa) { preparo = null; if (Date.now() - t.em > 75000) { await limparSeMinha(t); await concluir({ ok: false, erro: 'nao_enviada' }); } return; }
      preparo ||= { desde: Date.now() };
      if (Date.now() - preparo.desde < 3000) return; // deixa o histórico aparecer
      if (ehGrupo()) { await limparCaixa(); return concluir({ ok: false, erro: 'nao_enviada' }); }
      if (t.novo && linhas().length) { await limparCaixa(); return concluir({ ok: false, erro: 'ja_tem_conversa' }); }
      abertaAgora = { numero: t.numero, titulo: titulo() };
      await lembrarTitulo(t.numero);
      if (!t.novo) {
        const novas = novidades(t.numero);
        if (novas.length && !(await sinalizar(novas))) return;
        if (!t.texto) { preparo = null; return salvar({ tarefa: null }); } // só fui ler
        if (novas.some((m) => !m.minha)) { await limparCaixa(); preparo = null; return concluir({ ok: false, erro: 'tem_novidade' }); }
      }
      preparo = { titulo: titulo(), antes: new Set(linhas().map((el) => el.dataset.id)), desde: Date.now(), quando: Date.now() + sorteio(2500, 6000) };
      cliqueEnviar = cliquePular = false;
      return salvar({ tarefa: { ...t, fase: 'pronta' } });
    }
    if (t.fase === 'pronta') {
      if (!naConversa(t)) { // você abriu outra conversa: volto quando a aba ficar livre
        if (livre()) { preparo = null; await salvar({ tarefa: { ...t, fase: 'abrir', tentativas: 1 } }); }
        else if (Date.now() - preparo.desde > 15 * 60000) { preparo = null; await concluir({ ok: false, erro: 'nao_entregue' }); }
        return;
      }
      const ja = saiu(); // você mesmo apertou Enter
      if (ja) { preparo = null; return concluir({ ok: true, msg_id: ja.id, texto: ja.texto || t.texto }); }
      if (cliquePular) { await limparCaixa(); preparo = null; return concluir({ ok: false, erro: 'pulou' }); }
      if (Date.now() - preparo.desde > 15 * 60000) { await limparCaixa(); preparo = null; return concluir({ ok: false, erro: 'nao_entregue' }); }
      if (S.revisar ? !cliqueEnviar : Date.now() < preparo.quando) return;
      if (!letras(textoCaixa())) { preparo = null; return concluir({ ok: false, erro: 'nao_enviada' }); }
      const b = SEL.enviar.map((s) => $(s)).find(Boolean);
      if (!b) { cliqueEnviar = false; if (Date.now() - preparo.desde > 60000) { await limparCaixa(); preparo = null; await concluir({ ok: false, erro: 'nao_enviada' }); } return; }
      await salvar({ tarefa: { ...t, fase: 'enviando' } }); // marca antes do clique
      (b.closest('button, [role="button"]') || b).click();
      for (let i = 0; i < 40; i++) {
        await dorme(500);
        const m = saiu();
        if (m) { preparo = null; return concluir({ ok: true, msg_id: m.id, texto: m.texto || t.texto }); }
      }
      const ficou = naConversa(t) && letras(textoCaixa());
      if (ficou) await limparCaixa();
      preparo = null;
      return concluir({ ok: false, erro: ficou ? 'nao_enviada' : 'desconhecido' });
    }
  }
  const naConversa = (t) => titulo() === preparo.titulo || letras(textoCaixa()) === letras(t.texto);
  const saiu = () => linhas().filter((el) => !preparo.antes.has(el.dataset.id)).map(ler).find((m) => m.minha);
  const limparSeMinha = async (t) => { if (t.texto && letras(textoCaixa()) === letras(t.texto)) await limparCaixa(); };

  // ---------- relógio ----------
  let ocupada = false, dona = true;
  async function passo() {
    if (ocupada || morta) return desenhar();
    ocupada = true;
    try {
      dona = (await pedir({ tipo: 'dona' })).dona !== false;
      if (dona && S.ligada && painel.conectada) {
        if (S.tarefa && ($(SEL.logado) || semWhatsapp())) await executar();
        else if (S.tarefa) { if (S.tarefa.em && Date.now() - S.tarefa.em > 150000) await concluir({ ok: false, erro: S.tarefa.fase === 'enviando' ? 'desconhecido' : 'nao_entregue' }); }
        else if ($(SEL.logado)) {
          const n = numeroDaAberta(), novas = n ? novidades(n) : [];
          const naoLida = livre() && naoLidaDaSofia();
          if (novas.length) await sinalizar(novas);
          else if (naoLida) { tentei.set(naoLida, Date.now()); await salvar({ tarefa: { numero: naoLida, texto: '', fase: 'abrir', tentativas: 0 } }); }
          else if (Date.now() - ultimoSinal > 8000) await sinalizar();
        }
      } else if (dona && !S.ligada && painel.conectada && Date.now() - ultimoSinal > 60000) await sinalizar([], false);
    } catch (e) { console.warn('[Sofia]', e); }
    ocupada = false;
    desenhar();
  }

  // ---------- painel ----------
  const h = (tag, a, ...f) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(a || {})) k.startsWith('on') ? el.addEventListener(k.slice(2), v) : v === true ? el.setAttribute(k, '') : v !== false && el.setAttribute(k, v);
    el.append(...f.flat().filter((x) => x != null && x !== false));
    return el;
  };
  const casa = h('div', { id: 'sofia-painel' });
  casa.style.cssText = 'position:fixed;right:18px;top:74px;z-index:2147483646';
  for (const ev of ['keydown', 'keypress', 'keyup', 'paste']) casa.addEventListener(ev, (e) => e.stopPropagation());
  const raiz = casa.attachShadow({ mode: 'open' });
  raiz.append(h('style', {}, `*{box-sizing:border-box;font-family:system-ui,"Segoe UI",Roboto,sans-serif}
    .p{width:272px;background:#fff;color:#14231d;border-radius:12px;padding:14px;box-shadow:0 8px 28px rgba(10,30,22,.28);font-size:14px;line-height:1.4}
    .t{display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:15px}
    .e{margin:6px 0 12px;color:#41544c}.a{color:#9a3412;margin:0 0 10px}
    button{font:600 14px system-ui;border:0;border-radius:8px;padding:10px 12px;min-height:40px;cursor:pointer;background:#e6eeea;color:#14231d}
    button:hover{background:#d6e3dc}button:focus-visible,input:focus-visible{outline:3px solid #60a5fa;outline-offset:1px}
    .v{background:#0f6b4b;color:#fff}.v:hover{background:#0b553b}.l{display:flex;gap:8px}.l button{flex:1}
    .x{background:none;min-height:28px;padding:2px 8px;font-size:13px}
    label{display:flex;gap:8px;align-items:center;margin-top:12px;cursor:pointer}input[type=checkbox]{width:18px;height:18px;accent-color:#0f6b4b}
    input[type=text]{width:100%;padding:10px;font-size:18px;letter-spacing:3px;border:1px solid #9fb3aa;border-radius:8px;margin:8px 0;color:#14231d;background:#fff}`));
  const corpo = h('div', { class: 'p' });
  raiz.append(corpo);
  document.documentElement.append(casa);
  let fechado = false, retrato = '', erroCodigo = '';

  async function ligar(sim) {
    if (!sim && S.tarefa && S.tarefa.fase !== 'enviando') { await limparSeMinha(S.tarefa); preparo = null; const t = S.tarefa; await salvar({ tarefa: null, resultados: t.id ? [...S.resultados, { id: t.id, numero: t.numero, ok: false, erro: 'nao_entregue' }] : S.resultados }); }
    await salvar({ ligada: sim });
    const r = await pedir({ tipo: 'ligar', ligar: sim });
    if (r.ok) painel.servidor = r.dados.estado;
    painel.conectada = !r.semToken;
    mexeu = 0;
    await sinalizar([], sim && !!$(SEL.logado));
    passo();
  }
  async function parear(codigo) {
    const r = await pedir({ tipo: 'parear', codigo });
    erroCodigo = r.ok ? '' : r.status === 403 ? 'Código errado ou vencido. Gere outro no painel.' : 'Não consegui falar com o servidor. Tente de novo.';
    if (r.ok) { painel.conectada = true; await salvar({ ligada: false, tarefa: null, resultados: [] }); await sinalizar([], false); }
    desenhar();
  }
  const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  function frase() {
    const t = S.tarefa, e = painel.servidor;
    if (!dona) return 'Trabalhando em outra aba do WhatsApp.';
    if (!$(SEL.logado)) return 'Esperando o WhatsApp abrir.';
    if (!S.ligada) return 'Pausada. Nada é lido nem enviado.';
    if (t?.fase === 'pronta') return S.revisar ? `Mensagem pronta${t.nome ? ` para ${t.nome}` : ''}. Confira na caixa de texto.` : 'Enviando a mensagem.';
    if (t) return t.texto ? `Abrindo a conversa${t.nome ? ` com ${t.nome}` : ''}.` : 'Lendo uma resposta.';
    if (!livre()) return 'Você está usando o WhatsApp. Continuo quando parar.';
    if (!e) return 'Conectando.';
    if (e.pausada) return 'A Sofia está pausada no painel do servidor.';
    if (!e.horario) return `Fora do horário de abrir conversas (${e.inicio}h às ${e.fim}h). Respostas continuam.`;
    if (e.hoje >= e.limite) return 'Meta de hoje feita. Respostas e follow-ups continuam.';
    return e.proximo > Date.now() ? `Próxima conversa às ${hora(e.proximo)}.` : 'Escolhendo a próxima clínica.';
  }
  function desenhar() {
    const e = painel.servidor, pronta = S.tarefa?.fase === 'pronta' && preparo && naConversa(S.tarefa);
    const chave = JSON.stringify([fechado, morta, painel.conectada, painel.aviso, erroCodigo, S.ligada, S.revisar, pronta, frase(), e?.hoje, e?.limite]);
    if (chave === retrato) return;
    retrato = chave;
    const topo = h('div', { class: 't' }, h('span', {}, `Sofia${e && painel.conectada ? ` · ${e.hoje} de ${e.limite} hoje` : ''}`), h('button', { class: 'x', onclick: () => { fechado = !fechado; desenhar(); } }, fechado ? 'Abrir' : 'Recolher'));
    if (morta) return corpo.replaceChildren(topo, h('p', { class: 'e' }, 'A extensão foi atualizada. Recarregue esta página.'));
    if (fechado && !pronta) return corpo.replaceChildren(topo);
    if (!painel.conectada) {
      const campo = h('input', { type: 'text', inputmode: 'numeric', maxlength: '9', 'aria-label': 'Código de 8 números', autocomplete: 'off' });
      return corpo.replaceChildren(topo, h('form', { onsubmit: (ev) => { ev.preventDefault(); parear(campo.value); } }, h('p', { class: 'e' }, 'Digite o código de 8 números do painel da Sofia.'), campo, erroCodigo && h('p', { class: 'a', role: 'alert' }, erroCodigo), h('button', { class: 'v' }, 'Conectar')));
    }
    const marca = h('input', { type: 'checkbox', checked: S.revisar, onchange: async (ev) => { await salvar({ revisar: ev.target.checked }); desenhar(); } });
    corpo.replaceChildren(topo, h('p', { class: 'e', 'aria-live': 'polite' }, frase()), painel.aviso ? h('p', { class: 'a' }, painel.aviso) : '',
      pronta && S.revisar ? h('div', { class: 'l', style: 'margin-bottom:8px' }, h('button', { class: 'v', onclick: () => { cliqueEnviar = true; passo(); } }, 'Enviar'), h('button', { onclick: () => { cliquePular = true; passo(); } }, 'Pular')) : '',
      h('div', { class: 'l' }, h('button', { class: S.ligada ? '' : 'v', onclick: () => ligar(!S.ligada) }, S.ligada ? 'Pausar' : 'Ligar')),
      h('label', {}, marca, 'Revisar antes de enviar'));
  }

  chrome.runtime.onMessage.addListener((m, _, r) => { r(true); if (m.tipo === 'bate') passo(); });
  chrome.storage.local.get(['s', 'token']).then(async ({ s, token }) => {
    Object.assign(S, s || {});
    painel.conectada = !!token;
    desenhar();
    if (token && !S.ligada) await sinalizar([], false);
    passo();
    setInterval(passo, 1500);
  });
})();
