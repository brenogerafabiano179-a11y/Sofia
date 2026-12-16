// Fala com o servidor da Sofia. O endereço é fixo: a página do WhatsApp nunca escolhe para onde vai nada.
const SERVIDOR = 'https://suporte-production-064fb398.up.railway.app';

async function chamar(caminho, corpo) {
  const { token } = await chrome.storage.local.get('token');
  if (!token && caminho !== '/ext/parear') return { ok: false, semToken: true };
  try {
    const r = await fetch(SERVIDOR + caminho, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-extensao-token': token || '' },
      body: JSON.stringify(corpo || {}), signal: AbortSignal.timeout(20000),
    });
    if (r.status === 401) { await chrome.storage.local.remove('token'); return { ok: false, semToken: true }; }
    if (!r.ok) return { ok: false, status: r.status };
    return { ok: true, dados: await r.json() };
  } catch { return { ok: false, semRede: true }; }
}

// Só uma aba do WhatsApp trabalha por vez
async function abaDona(id) {
  const { aba } = await chrome.storage.session.get('aba');
  if (aba && aba !== id && (await chrome.tabs.get(aba).then(() => chrome.tabs.sendMessage(aba, { tipo: 'vivo' })).then(() => true, () => false))) return false;
  if (aba !== id) { await chrome.storage.session.set({ aba: id }); chrome.tabs.update(id, { autoDiscardable: false }).catch(() => {}); }
  return true;
}

async function tratar(m, aba) {
  if (m.tipo === 'dona') return { dona: await abaDona(aba) };
  if (m.tipo === 'parear') {
    const r = await chamar('/ext/parear', { codigo: m.codigo });
    if (r.ok) await chrome.storage.local.set({ token: r.dados.token });
    return { ok: r.ok, status: r.status, semRede: r.semRede };
  }
  if (m.tipo === 'sinal') return chamar('/ext/sinal', m.corpo);
  if (m.tipo === 'ligar') return chamar('/ext/ligar', { ligar: m.ligar === true });
  return { ok: false };
}
chrome.runtime.onMessage.addListener((m, de, responder) => {
  if (de.id !== chrome.runtime.id || !de.tab) return;
  tratar(m, de.tab.id).then(responder, () => responder({ ok: false }));
  return true;
});

// Aba em segundo plano dorme: o alarme cutuca a cada 30 segundos
chrome.alarms.create('bate', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(async () => {
  const { aba } = await chrome.storage.session.get('aba');
  if (aba) chrome.tabs.sendMessage(aba, { tipo: 'bate' }).catch(() => {});
});
