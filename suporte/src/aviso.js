// Notificação no celular do Breno pelo app ntfy (o mesmo canal da Sofia).
// O canal não tem senha: nunca mande telefone, e-mail nem texto de cliente por aqui.
import { cfg } from './config.js';

export async function notificar(titulo, mensagem, { prioridade = 'default', caminho = '/' } = {}) {
  if (!cfg.ntfyTopico) return;
  try {
    await fetch(`https://ntfy.sh/${cfg.ntfyTopico}?title=${encodeURIComponent(titulo)}`, {
      method: 'POST',
      headers: { Priority: prioridade, ...(cfg.painelUrl ? { Click: cfg.painelUrl + caminho } : {}) },
      body: mensagem,
    });
  } catch (e) { console.error('[aviso] ntfy falhou:', e.message); }
}
