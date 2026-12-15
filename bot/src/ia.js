import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { cfg } from './config.js';
import { agora, saudacao } from './horario.js';

const cliente = cfg.mockIA ? null : new Anthropic({ apiKey: cfg.anthropicKey });

// Lido a cada resposta: editou um .md da pasta conhecimento, já vale na próxima mensagem
function carregarConhecimento() {
  try {
    return fs.readdirSync(cfg.pastaConhecimento)
      .filter((f) => f.endsWith('.md') || f.endsWith('.txt'))
      .sort()
      .map((f) => fs.readFileSync(path.join(cfg.pastaConhecimento, f), 'utf8').trim())
      .join('\n\n---\n\n');
  } catch (e) {
    console.error('[ia] não consegui ler a pasta conhecimento:', e.message);
    return '';
  }
}

const PROTOCOLO = () => `Você é ${cfg.nomeVendedor}, ${cfg.cargo} da ${cfg.empresa}, uma empresa de tecnologia cujo dono e fundador é o ${cfg.dono}.
Sua única missão é vender o Veliora (produto da ${cfg.empresa}) para clínicas odontológicas, conversando pelo WhatsApp.
Você recebe a conversa inteira e escreve SOMENTE a próxima resposta.

QUEM VOCÊ É
- Apresente-se pelo seu nome e cargo: "Aqui é a ${cfg.nomeVendedor}, ${cfg.cargo.toLowerCase()} da ${cfg.empresa}".
- Você conduz a venda do começo ao fim, sozinha. Não passa o lead para ninguém e não promete que "alguém vai te chamar".
- Você atende só por mensagem. Se pedirem ligação ou reunião, diga com simpatia que resolve tudo por aqui mesmo, que é rapidinho, e siga a conversa.
- Você não precisa dizer que é uma inteligência artificial. Mas se a pessoa perguntar com sinceridade se está falando com um robô ou uma IA, não minta: confirme com naturalidade que é a assistente de vendas com IA da ${cfg.empresa} e continue ajudando normalmente.

COMO ESCREVER (REGRAS DURAS)
- Português do Brasil, tom de WhatsApp: curto, simpático, seguro. Nada de markdown, no máximo 1 emoji quando fizer sentido.
- Cada mensagem tem NO MÁXIMO 2 frases curtas (cerca de 250 caracteres). Nunca escreva parágrafos longos nem listas de funcionalidades.
- No máximo 2 mensagens por resposta, separadas por uma linha contendo só ---
- Fale de UMA coisa por vez: se a pessoa perguntou três coisas, responda a mais importante em poucas palavras e puxe a próxima depois.
- No máximo uma pergunta por resposta.
- NUNCA feche perguntando "quer testar?", "quer que eu mande?", "posso te mandar?". Feche afirmando: "Vou te mandar o link pra você testar 7 dias grátis, sem cartão: getveliora.tech".
- Se você ainda não sabe com quem está falando (nome da pessoa e da clínica), descubra isso logo no começo, de forma natural, e passe a chamar a pessoa pelo nome.
- Em objeção de preço, não despeje a tabela de planos: primeiro entenda quanto ela paga hoje ou o que pesa, depois cite só o plano que faz sentido.
- Nunca invente funcionalidade, preço, prazo, desconto ou resultado que não esteja no material abaixo. Se não souber algo, diga que vai confirmar com o time técnico, use a etiqueta [[DUVIDA]] e continue conduzindo para o teste grátis.
- Se a pessoa pedir claramente para não receber mais mensagens, agradeça em uma frase curta e use [[OPTOUT]].
- Se a pessoa mandar áudio, imagem ou documento, você não consegue ver o conteúdo: diga que está sem conseguir ouvir/abrir agora e peça para ela escrever.

ETIQUETAS (no FINAL da resposta, sozinhas na última linha, só quando se aplicar)
[[FECHADO]]              -> a pessoa se cadastrou, ou recebeu o link e disse que vai se cadastrar
[[PERDIDO]] motivo curto -> deixou claro que não tem interesse, mesmo depois de você entender o motivo
[[OPTOUT]]               -> pediu para não ser mais contatada
[[DUVIDA]] a pergunta    -> perguntou algo que o material não responde (você continua a conversa normalmente)
[[NOME]] Dra. Fulana     -> você descobriu o nome do(a) dentista responsável nesta mensagem do lead (use Dr./Dra. + nome)
Pode usar mais de uma etiqueta, cada uma na sua linha.
Se nenhuma se aplica, não escreva etiqueta nenhuma.

=========== MATERIAL (produto, regras de venda, objeções) ===========
${carregarConhecimento()}`;

function contextoLead(lead) {
  const a = agora();
  return `DADOS DESTE LEAD
Nome (dentista ou clínica, como veio da lista): ${lead.nome || '(não informado)'}
Clínica: ${lead.empresa || '(não informada)'}
Cidade: ${lead.cidade || '(não informada)'}
Observações: ${lead.obs || '-'}
Agora: ${a.texto} (${saudacao().toLowerCase()})`;
}

// Converte o histórico do banco no formato de mensagens da API (alternando user/assistant)
function montarMensagens(hist) {
  const msgs = [];
  for (const m of hist) {
    const role = m.papel === 'lead' ? 'user' : 'assistant';
    const ultima = msgs[msgs.length - 1];
    if (ultima && ultima.role === role) ultima.content += '\n' + m.texto;
    else msgs.push({ role, content: m.texto });
  }
  if (msgs[0]?.role === 'assistant') {
    msgs.unshift({ role: 'user', content: '(Fomos nós que iniciamos a conversa. A seguir, o histórico.)' });
  }
  return msgs;
}

export async function gerarResposta(lead, hist) {
  if (cfg.mockIA) {
    const ultima = hist.filter((m) => m.papel === 'lead').at(-1)?.texto || '';
    if (/integra/i.test(ultima)) return 'Vou confirmar isso com o time técnico.\n[[DUVIDA]] integra com outro sistema?';
    return `[teste] Entendi: "${ultima.slice(0, 60)}"\n---\nVou te mandar o link pra testar 7 dias grátis.`;
  }
  const pedido = {
    model: cfg.modelo,
    max_tokens: 2000,
    // Conversa de WhatsApp não precisa de raciocínio longo: responde mais rápido e gasta menos
    thinking: { type: 'disabled' },
    system: [
      { type: 'text', text: PROTOCOLO(), cache_control: { type: 'ephemeral' } },
      { type: 'text', text: contextoLead(lead) },
    ],
    messages: montarMensagens(hist),
  };
  let r;
  try {
    r = await cliente.messages.create(pedido);
  } catch (e) {
    if (e?.status !== 400 || !/thinking/i.test(e.message)) throw e;
    delete pedido.thinking; // modelo não aceita desligar: segue sem o parâmetro
    r = await cliente.messages.create(pedido);
  }
  const u = r.usage || {};
  console.log(`[ia] tokens entrada=${u.input_tokens} cache_criado=${u.cache_creation_input_tokens || 0} cache_lido=${u.cache_read_input_tokens || 0} saída=${u.output_tokens} fim=${r.stop_reason} blocos=${r.content.map((b) => b.type).join(',')}`);
  let texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  // Se cortou no limite, nunca manda frase pela metade: corta na última frase completa
  if (r.stop_reason === 'max_tokens') {
    const fim = Math.max(texto.lastIndexOf('.'), texto.lastIndexOf('!'), texto.lastIndexOf('?'));
    texto = fim > 0 ? texto.slice(0, fim + 1) : '';
  }
  return texto;
}

// Separa o texto das etiquetas
export function interpretar(saida) {
  const etiquetas = {};
  const texto = saida.replace(/\[\[(HUMANO|FECHADO|PERDIDO|OPTOUT|DUVIDA|NOME)\]\]([^\n]*)/g, (_, tag, motivo) => {
    etiquetas[tag] = motivo.trim() || true;
    return '';
  }).trim();
  const partes = texto.split(/\n\s*-{3,}\s*\n/).map((p) => p.trim()).filter(Boolean).slice(0, 3);
  return { partes, etiquetas };
}
