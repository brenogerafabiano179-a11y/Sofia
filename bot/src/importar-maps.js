// Importa leads de uma exportação JSON de buscas no Maps (Firecrawl).
// Procura, em qualquer nível do JSON, objetos com name + phone_e164.
import * as db from './db.js';

const ODONTO = /dent|odont|ortodon|implant|sorriso|endodon|periodon|bucomaxil|pr[oó]tese/i;

function coletarLugares(no, saida) {
  if (Array.isArray(no)) { for (const x of no) coletarLugares(x, saida); return; }
  if (!no || typeof no !== 'object') return;
  if (typeof no.name === 'string' && ('phone_e164' in no || 'phone' in no)) { saida.push(no); return; }
  for (const v of Object.values(no)) coletarLugares(v, saida);
}

// "Dra Grasiela Motta Consultório Vitória, ES" -> "Dra. Grasiela Motta"
function extrairDentista(nome) {
  const m = nome.match(/^(dra\.?|dr\.?|doutora|doutor)\s+([A-Za-zÀ-ÿ']+)(\s+[A-Za-zÀ-ÿ']+)?/i);
  if (!m) return '';
  const titulo = /^(dra|doutora)/i.test(m[1]) ? 'Dra.' : 'Dr.';
  let resto = (m[2] + (m[3] || '')).trim();
  resto = resto.replace(/\s+(consult[oó]rio|odontologia|cl[ií]nica|dentista|implantes?|ortodontia|est[eé]tica)$/i, '');
  return `${titulo} ${resto}`;
}

// "Vitalle Odontologia e Estética | Dentista em Vitória" -> "Vitalle Odontologia e Estética"
function limparEmpresa(nome) {
  return nome.split(/\s[|–—-]\s|\s\|/)[0].replace(/,\s*[^,]*\bES\b.*$/i, '').trim().slice(0, 80);
}

// "R. X, 10 - Centro, Nova Venécia - ES, 29830-000" -> "Nova Venécia"
function cidadeDe(endereco = '') {
  const m = endereco.match(/(?:^|,)\s*([^,]+?)\s*-\s*ES\b/);
  return m ? m[1].replace(/^.*\s-\s/, '').trim() : '';
}

export function importarJsonMaps(json) {
  const lugares = [];
  coletarLugares(json, lugares);
  const vistos = new Set();
  const celulares = [], fixos = [];
  let descartados = 0;
  for (const p of lugares) {
    const tel = String(p.phone_e164 || '').replace(/\D/g, '');
    const cats = (p.categories || []).join(' ');
    const okOdonto = ODONTO.test(cats) || ODONTO.test(p.name);
    const okES = /\bES\b/.test(p.address || '');
    const okStatus = !p.business_status || p.business_status === 'operational';
    if (!tel.startsWith('55') || !okOdonto || !okES || !okStatus || vistos.has(tel)) { descartados++; continue; }
    vistos.add(tel);
    const dentista = extrairDentista(p.name);
    const lead = {
      telefone: tel,
      nome: dentista,
      empresa: limparEmpresa(p.name),
      cidade: cidadeDe(p.address),
      obs: (p.address || '').slice(0, 120),
    };
    // Celular (55 + DDD + 9xxxxxxxx) tem muito mais chance de ter WhatsApp: vai primeiro
    (tel.length === 13 && tel[4] === '9' ? celulares : fixos).push(lead);
  }
  let novos = 0;
  for (const l of [...celulares, ...fixos]) if (db.inserirLead(l)) novos++;
  return { encontrados: lugares.length, celulares: celulares.length, fixos: fixos.length, descartados, novos };
}

export async function importarDeUrl(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`download ${r.status}`);
  return importarJsonMaps(await r.json());
}
