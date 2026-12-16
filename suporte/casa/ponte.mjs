// Ponte do PC de casa: abre a ligação com o servidor, repassa os pedidos para a Evolution
// e devolve as mensagens que chegam. Só conexões de saída; sem dependências.
import http from 'node:http';

const { SERVIDOR, PONTE_TOKEN, EVOLUTION_API_KEY, EVOLUTION = 'http://evolution:8080', PORTA = '3001' } = process.env;
const PERMITIDOS = /^\/(instance\/(create|connect|connectionState|fetchInstances|logout|restart)|webhook\/set|chat\/(whatsappNumbers|markMessageAsRead)|message\/sendText)(\/|\?|$)/;
let ws = null, dentro = false, espera = 1000, ultimoSinal = 0;
const fila = [];

const enviar = (o) => ws?.readyState === 1 && ws.send(JSON.stringify(o));

async function atender({ id, metodo, caminho, corpo }) {
  let status = 502, texto = '';
  try {
    if (!['GET', 'POST', 'DELETE'].includes(metodo) || !PERMITIDOS.test(caminho) || caminho.includes('..')) { status = 403; texto = 'pedido não permitido'; }
    else {
      const r = await fetch(EVOLUTION + caminho, { method: metodo, headers: { 'Content-Type': 'application/json', apikey: EVOLUTION_API_KEY },
        body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(28000) });
      status = r.status; texto = await r.text();
    }
  } catch (e) { texto = `Evolution não respondeu: ${e.message}`; }
  enviar({ tipo: 'resposta', id, status, texto });
}

function ligar() {
  dentro = false; ultimoSinal = Date.now();
  const eu = (ws = new WebSocket(SERVIDOR.replace(/^http/, 'ws') + '/ponte'));
  eu.onopen = () => eu.send(JSON.stringify({ tipo: 'entrar', token: PONTE_TOKEN }));
  eu.onmessage = (ev) => {
    ultimoSinal = Date.now();
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.tipo === 'bemvindo') { dentro = true; espera = 1000; console.log('ligado ao servidor'); while (dentro && fila.length) enviar({ tipo: 'webhook', corpo: fila.shift() }); }
    else if (m.tipo === 'recusado') { espera = 60000; console.log('servidor recusou: gere um código novo no painel e rode o instalador de novo'); }
    else if (m.tipo === 'pedido' && dentro) atender(m);
  };
  eu.onerror = () => {};
  eu.onclose = () => { if (ws !== eu) return; if (dentro) console.log('ligação caiu, tentando de novo'); dentro = false; setTimeout(ligar, espera); espera = Math.min(60000, espera * 2); };
}
setInterval(() => { if (Date.now() - ultimoSinal > 75000) { ultimoSinal = Date.now(); ws?.close(); } else enviar({ tipo: 'oi' }); }, 25000);

// A Evolution entrega aqui as mensagens que chegam. Sem internet, guarda e manda quando voltar.
http.createServer((req, res) => {
  const partes = []; let n = 0;
  req.on('data', (d) => { n += d.length; if (n > 2e6) req.destroy(); else partes.push(d); });
  req.on('end', () => {
    res.end('ok');
    let corpo; try { corpo = JSON.parse(Buffer.concat(partes)); } catch { return; }
    if (dentro) enviar({ tipo: 'webhook', corpo }); else { fila.push(corpo); if (fila.length > 500) fila.shift(); }
  });
}).listen(Number(PORTA));
ligar();
