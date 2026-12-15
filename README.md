# SDR IA — agente de prospecção pelo WhatsApp

Roda sozinho num servidor seu. Não usa a API da Meta (usa a Evolution API, que conecta pelo QR code igual ao WhatsApp Web) e não gasta nada do seu plano do Claude: a IA é a API da Anthropic, paga por uso, centavos por conversa.

## Quem ela é
A **Gerente de Vendas da Growthfy Tech** (nome no `.env`, em `NOME_VENDEDOR`). Vende só o Veliora e conduz cada venda do começo ao fim sozinha: não passa lead pra você e, se pedirem ligação, resolve por mensagem mesmo.
Ela não sai dizendo que é IA, mas se alguém perguntar com sinceridade, ela confirma e continua vendendo.

## O que ela faz (seg a sex, 8h às 18h, sem parar)
- Abre **uma conversa nova a cada 6 a 9 minutos**, até **55 por dia**, só com um cumprimento curto ("Boa tarde! Falo com a Dra. Ana?").
- Antes de mandar, confere se o número tem WhatsApp. Se não tiver, pula sem gastar o intervalo.
- Quando a pessoa responde, espera ela parar de digitar (25s), mostra "digitando..." e responde.
- Áudio/imagem: pede pra pessoa escrever.
- Te manda no seu WhatsApp pessoal: ✅ quando um lead recebe o link/se cadastra, ❓ quando alguém pergunta algo que não está no material (ela segue a conversa; você só completa a pasta `conhecimento` depois).
- **Se você quiser entrar numa conversa:** respondeu pelo celular, ela para naquela conversa na hora.
- Painel no navegador: status, conversas, pausar tudo, devolver conversa pra ela.

## O que ele sabe
Tudo está na pasta `conhecimento/`, em arquivos de texto. Ele relê a cada resposta, então dá pra editar sem reiniciar nada.
- `01-produto-veliora.md` — o produto, planos, o que não prometer
- `02-regras-de-venda.md` — roteiro e suas regras (fechar afirmando, não dar saída etc.)
- `03-objecoes.md` — como responder objeções

Pra vender outra coisa (sites pra pizzaria, por exemplo), é só trocar esses arquivos.

## Instalação (uma vez)
Precisa de uma máquina Linux ligada 24h com Docker (uma VM ou container no Proxmox serve).

```bash
# 1. Docker (se ainda não tiver)
curl -fsSL https://get.docker.com | sh

# 2. Copie esta pasta pro servidor e entre nela
cd sdr-ia
cp .env.example .env
nano .env        # coloque a ANTHROPIC_API_KEY, invente as senhas, seu NUMERO_AVISO

# 3. Suba tudo
docker compose up -d --build
docker compose logs -f bot     # ver o que ele está fazendo (Ctrl+C sai)
```

Chave da API: console.anthropic.com → API Keys. Coloque créditos (US$ 5 já dá pra testar bastante) e defina um limite de gasto lá.

## Conectar o WhatsApp
1. Abra `http://IP-DO-SERVIDOR:3000/qr?token=SEU_ADMIN_TOKEN`
2. No celular do número de prospecção: WhatsApp → Aparelhos conectados → Conectar um aparelho → leia o QR.
3. O painel fica em `http://IP-DO-SERVIDOR:3000/?token=SEU_ADMIN_TOKEN`

## Colocar leads
Edite `dados/leads.csv` (pode abrir no Excel e salvar como CSV):
```
telefone;nome;empresa;cidade;obs
27999991111;Dra. Ana;Sorriso Odonto;Vitória;
```
Depois clique em **Importar leads.csv** no painel. Repetidos são ignorados. A ordem do arquivo é a ordem dos disparos.

## Primeiro teste (recomendado)
1. No `.env`, deixe `RESPONDER_DESCONHECIDOS=1` e coloque **só o seu número pessoal** no leads.csv.
2. Converse com ele como se fosse uma clínica difícil. Veja no painel e nos logs.
3. Ajuste os arquivos de `conhecimento/` até o tom ficar do seu jeito. Só então coloque os leads reais.

## Comandos úteis
```bash
docker compose logs -f bot          # acompanhar
docker compose restart bot          # reiniciar o bot (depois de mudar o .env)
docker compose down                 # desligar tudo (a sessão do WhatsApp fica salva)
```

## Ajustes no .env
| Variável | Padrão | O que é |
|---|---|---|
| INTERVALO_MIN / JITTER_MIN | 6 / 3 | conversa nova a cada 6 + até 3 min aleatórios |
| LIMITE_DIA | 55 | máximo de conversas novas por dia |
| DISPARO_INICIO/FIM | 8 / 18 | horário de abrir conversas |
| RESPOSTA_INICIO/FIM | 8 / 21 | horário de responder |
| MSG_ABERTURA | `{saudacao}! Falo com {nome}?` | primeira mensagem |
| MODELO | claude-haiku-5-5 | troque por outro modelo se quiser respostas mais caprichadas |

## Status dos leads
`novo` → `aguardando` (abertura enviada) → `conversando` → `fechado` / `perdido`
`humano` = você assumiu ou a IA pediu ajuda · `optout` = pediu pra não receber · `invalido` = sem WhatsApp

## Se der problema
- **QR não aparece:** `docker compose logs evolution`. Às vezes a versão do WhatsApp Web muda; atualizar a imagem da Evolution (`image:` no docker-compose) costuma resolver.
- **Bot não responde:** veja se o painel mostra "conectado", se está no horário e se a conversa não está como `humano`.
- **Erro 401 da Anthropic:** chave errada no `.env`.

## Avisos
- A Evolution não é oficial. O ritmo lento e o cumprimento curto reduzem bastante o risco, mas sempre existe chance de bloqueio. Não aumente o ritmo de uma vez.
- O painel usa só um token na URL. Deixe a porta 3000 acessível apenas na sua rede (ou por VPN), não abra pra internet.
