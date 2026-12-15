// Primeira mensagem da Sofia para uma clínica da lista (texto fixo, sem IA)
import { saudacao } from './horario.js';

const PARECE_EMPRESA = /cl[ií]nica|odonto|consult[oó]rio|sorriso|dental|dente|centro|instituto|ltda|\bme\b|eireli|\boral|implant|ortodont/i;
export const nomeDaPessoa = (l) => { const n = (l.nome || '').trim(); return n && !PARECE_EMPRESA.test(n) ? n : ''; };
const comArtigo = (n) => (/^(dra\.?|doutora)\s/i.test(n) ? 'a ' + n : /^(dr\.?|doutor)\s/i.test(n) ? 'o ' + n : n);

export function textoAbertura(l) {
  const p = nomeDaPessoa(l);
  return p ? `${saudacao()}! Falo com ${comArtigo(p)}?` : `${saudacao()}! Falo com o responsável pela ${l.empresa || l.nome || 'clínica'}?`;
}

// CSV colado do Excel (tab) ou exportado (; ou ,), com ou sem aspas
export function lerCsv(conteudo) {
  const txt = String(conteudo || '').replace(/^﻿/, '');
  const cab0 = txt.split(/\r?\n/, 1)[0], sep = ['\t', ';', ','].find((s) => cab0.includes(s)) || ';';
  const linhas = []; let campo = '', linha = [], aspas = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (aspas) { if (c === '"' && txt[i + 1] === '"') { campo += '"'; i++; } else if (c === '"') aspas = false; else campo += c; }
    else if (c === '"' && !campo) aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n') { linha.push(campo.replace(/\r$/, '')); linhas.push(linha); linha = []; campo = ''; }
    else campo += c;
  }
  linha.push(campo); linhas.push(linha);
  const cab = (linhas.shift() || []).map((x) => x.trim().toLowerCase());
  return linhas.filter((l) => l.some((x) => x.trim())).map((l) => Object.fromEntries(cab.map((c, i) => [c, (l[i] || '').trim()])));
}
