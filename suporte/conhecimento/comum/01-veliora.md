# O SISTEMA
Veliora: gestão para clínicas odontológicas, direto no navegador (computador e celular), sem instalar nada. Site: getveliora.tech
Menu lateral: Dashboard, Pacientes, Agenda, CRM, Tratamentos, Prontuário, Financeiro (só administrador), Estoque (só administrador), Laboratório, Cobrança (só administrador), Suporte, Configurações.

## Por onde começar (nesta ordem)
1. Tratamentos → Novo tratamento: nome, categoria, preço e duração.
2. Configurações → aba Profissionais: cadastrar os dentistas que atendem. Não precisam de login. Quem criou a conta já entra como profissional.
3. Pacientes → Importar pacientes: aceita CSV ou Excel (.xlsx) exportado do sistema antigo. Envia o arquivo, confere as colunas, confere a prévia e clica em Importar pacientes. Nada é salvo antes disso. Paciente que já existe com o mesmo telefone não é duplicado.
4. Agenda → Nova consulta.
5. Configurações → aba Veliora Connect (veja abaixo).
6. Configurações → aba Equipe: criar o login de quem mais vai usar.

## Agenda
- Visões de dia, semana e mês, das 5h às 22h. Arraste a consulta para reagendar. Cada profissional tem uma cor.
- Status: agendado, confirmado, concluído, faltou, cancelado.
- Botão "Link de agendamento online": página para o próprio paciente pedir horário. Entra como pendente até a equipe confirmar.
- Concluir uma consulta que tem tratamento gera o lançamento no Financeiro.
- Google Agenda: conecta em Configurações → aba Clínica. As consultas vão do Veliora para o Google, não o contrário.

## Veliora Connect (WhatsApp → agenda)
Extensão do Chrome para o computador onde a recepção usa o WhatsApp Web. Quando uma consulta é combinada na conversa, aparece uma pergunta na tela, e com um clique ela entra confirmada na agenda.
Como ligar (administrador), em Configurações → aba Veliora Connect:
1. Clique em "Instalar na Chrome Web Store".
2. No ícone de quebra-cabeça do Chrome, fixe a Veliora Connect e recarregue a aba do WhatsApp Web.
3. Clique em "Gerar código de conexão" e digite o código no ícone da extensão. Ele vale uma vez, por 10 minutos.
Se não aparecer nada: recarregue o WhatsApp Web, confira se o computador está em "Computadores conectados" e use o botão "Testar a leitura do WhatsApp" no ícone da extensão.
Limites: só no Chrome do computador. Não funciona no celular, não responde o paciente, não manda mensagem e não lê grupos. Só marca consultas novas: remarcar e cancelar é na Agenda. Alguém da clínica sempre confirma.

## Pacientes e Prontuário
- Clique no paciente para ver a ficha: resumo, prontuário, tratamentos e orçamentos, pagamentos.
- Orçamento: na ficha do paciente, aba de tratamentos. Gera um link para o paciente aprovar ou recusar.
- Prontuário: odontograma (dentes numerados de 1 a 32), anamnese que o paciente preenche por link, receitas e atestados para imprimir, envio de exames, radiografias e fotos. O atestado de comparecimento puxa os dados da consulta.

## CRM
Etapas: Novo Paciente, Avaliação, Orçamento, Aprovado, Em Tratamento, Finalizado, Retorno. O cartão avança sozinho até Em Tratamento. Finalizado e Retorno são movidos arrastando. Ele nunca volta sozinho.

## Financeiro (administrador)
Abas: Lançamentos, Faturamento por tratamento, Comissões, Despesas recorrentes, Fornecedores, Relatórios e Fluxo de caixa. Marca lançamento como pago, emite recibo, calcula comissão e programa despesa mensal.

## Equipe e senhas (administrador)
- Configurações → aba Equipe: adicionar funcionário, com senha definida pelo administrador. Não vai convite por e-mail: ele passa o acesso para a pessoa.
- O interruptor ao lado do nome ativa ou desativa a conta.
- Funcionário esqueceu a senha: o administrador clica no ícone de chave ("Trocar senha") ao lado do nome.
- Não existe "esqueci minha senha" por e-mail. Se quem perdeu foi o único administrador, só o Breno resolve.

## Dados
Configurações → aba Segurança: exportar todos os dados da clínica em Excel e ver o registro de ações. Cada clínica só vê os próprios dados.
