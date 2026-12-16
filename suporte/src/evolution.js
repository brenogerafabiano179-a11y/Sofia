import { cfg } from './config.js';
import { pedir, usaPonte } from './ponte.js';
import { enviarPelaExtensao, estadoExtensao, usaExtensao } from './extensao.js';

async function direto(metodo, caminho, corpo) {
  const r = await fetch(cfg.evoUrl + caminho, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', apikey: cfg.evoKey },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  return { status: r.status, texto: await r.text() };
}
async function chamar(metodo, caminho, corpo) {
  // Depois que o PC de casa é ligado, o WhatsApp passa só por ele
  const { status, texto } = await (usaPonte() ? pedir : direto)(metodo, caminho, corpo);
  let json; try { json = JSON.parse(texto); } catch { json = texto; }
  if (status < 200 || status > 299) throw new Error(`Evolution ${metodo} ${caminho} -> ${status}: ${texto.slice(0, 300)}`);
  return json;
}

const inst = () => encodeURIComponent(cfg.instancia);

export async function garantirInstancia(webhookUrl) {
  if (usaExtensao()) return;
  const lista = await chamar('GET', `/instance/fetchInstances?instanceName=${inst()}`).catch(() => []);
  const existe = Array.isArray(lista) && lista.some((i) => (i.name || i.instance?.instanceName) === cfg.instancia);
  if (!existe) {
    await chamar('POST', '/instance/create', {
      instanceName: cfg.instancia, integration: 'WHATSAPP-BAILEYS', qrcode: true, groupsIgnore: true,
    });
    console.log(`[evolution] instância "${cfg.instancia}" criada`);
  }
  await chamar('POST', `/webhook/set/${inst()}`, {
    webhook: { enabled: true, url: webhookUrl, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] },
  });
  console.log('[evolution] webhook configurado');
}

export async function estadoConexao() {
  if (usaExtensao()) return estadoExtensao();
  const r = await chamar('GET', `/instance/connectionState/${inst()}`);
  return r?.instance?.state || r?.state || 'desconhecido';
}

// Com número: devolve também um pairingCode (conectar com código no celular)
export const pedirQr = (numero) =>
  chamar('GET', `/instance/connect/${inst()}${numero ? `?number=${encodeURIComponent(numero)}` : ''}`);

// Derruba a tentativa atual para começar uma conexão do zero
export async function reiniciarConexao() {
  await chamar('DELETE', `/instance/logout/${inst()}`).catch(() => {});
  await chamar('POST', `/instance/restart/${inst()}`).catch(() => {});
}

// Retorna [{ exists, jid, number }]
// A extensão só descobre se o número tem WhatsApp quando abre a conversa
export const verificarNumeros = (numeros) => usaExtensao() ? Promise.resolve(numeros.map((n) => ({ exists: true, jid: `${n}@s.whatsapp.net` }))) : chamar('POST', `/chat/whatsappNumbers/${inst()}`, { numbers: numeros });

// delay = milissegundos mostrando "digitando..." antes de enviar
export async function enviarTexto(numero, texto, delay = 2000, novo = false) {
  if (usaExtensao()) return (await enviarPelaExtensao(numero, texto, novo)).id;
  const r = await chamar('POST', `/message/sendText/${inst()}`, { number: numero, text: texto, delay });
  return r?.key?.id || null;
}

export async function marcarComoLida(remoteJid, id) {
  if (usaExtensao()) return;
  await chamar('POST', `/chat/markMessageAsRead/${inst()}`, {
    readMessages: [{ remoteJid, fromMe: false, id }],
  }).catch(() => {});
}
