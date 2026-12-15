// Notificação no celular via ntfy.sh (app grátis "ntfy" na Play Store / App Store).
// Funciona mesmo com o WhatsApp da Sofia fora do ar.
import { cfg } from './config.js';

const TOPICO = process.env.NTFY_TOPICO || '';
const PAINEL = process.env.PAINEL_URL || '';

export async function notificar(titulo, mensagem, { prioridade = 'default', link } = {}) {
  if (!TOPICO) return;
  try {
    // Título pela URL para aceitar acentos e emoji
    await fetch(`https://ntfy.sh/${TOPICO}?title=${encodeURIComponent(titulo)}`, {
      method: 'POST',
      headers: { Priority: prioridade, ...(link ? { Click: link } : {}) },
      body: mensagem,
    });
  } catch (e) {
    console.error('[aviso] ntfy falhou:', e.message);
  }
}

export const linkReconectar = () =>
  PAINEL ? `${PAINEL}/codigo?token=${encodeURIComponent(cfg.adminToken)}&numero=${process.env.NUMERO_SOFIA || ''}` : '';
