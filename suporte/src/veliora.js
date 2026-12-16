// Conversa com o Veliora: lê as clínicas (só contagens de uso) e envia o registro de atividades.
import { cfg } from './config.js';
import * as db from './db.js';
import { notificar } from './aviso.js';

async function chamar(metodo, corpo) {
  const r = await fetch(cfg.velioraUrl, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'x-agente-token': cfg.velioraToken },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Veliora ${metodo} -> ${r.status}`);
  return r.json();
}

let ultimaLeitura = 0, ocupado = false;
export async function sincronizar() {
  if (!cfg.velioraUrl || ocupado || Date.now() - ultimaLeitura < 5 * 60000) return;
  ocupado = true;
  ultimaLeitura = Date.now();
  try {
    const { clinicas, ja_chamados: jaChamados } = await chamar('GET');
    const pulados = db.pularJaChamados(jaChamados || []);
    if (pulados) console.log(`[leads] ${pulados} já abordados por outro número saíram da fila`);
    db.setEstado('cruzou_em', Date.now());
    for (const c of clinicas) {
      const antes = db.getClinica(c.id);
      const nova = Date.parse(c.criada_em) >= cfg.aPartirDe;
      if (!antes && nova) {
        const lead = db.getLead(c.telefone);
        if (lead) db.atualizarLead(c.telefone, { status: 'cliente' });
        db.registrar('sofia', 'cadastro', c.nome, `começou o teste grátis (${c.plano})${lead ? ', veio da lista da Sofia' : ''}`);
        await notificar('🎉 Nova clínica no Veliora', `${c.nome} (${c.responsavel || 'sem nome'}) começou o teste grátis no plano ${c.plano}.`, { prioridade: 'high' });
      }
      if (antes && antes.status !== 'active' && c.status === 'active') {
        db.registrar('sofia', 'assinatura', c.nome, `assinou o plano ${c.plano}`);
        await notificar('💰 Nova assinatura', `${c.nome} assinou o plano ${c.plano}!`, { prioridade: 'high' });
      }
    }
    db.salvarClinicas(clinicas);
    db.setEstado('veliora_ok', Date.now());

    const ats = db.atividadesPendentes();
    if (ats.length) {
      await chamar('POST', { atividades: ats.map((a) => ({
        origem_id: a.id, agente: a.agente || 'clara', tipo: a.tipo, clinica: a.clinica, detalhe: a.detalhe, criado_em: new Date(a.criado_em).toISOString() })) });
      db.atividadeEnviada(ats.map((a) => a.id));
    }
  } catch (e) { console.error('[veliora]', e.message); }
  finally { ocupado = false; }
}
