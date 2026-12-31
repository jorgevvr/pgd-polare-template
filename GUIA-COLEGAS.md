# Guia de Instalação e Uso — Automação de Entregas no Polare (PGD)

Este guia explica passo a passo como configurar o robô na **sua própria conta gratuita do GitHub** para registrar suas entregas diárias no **Polare** automaticamente — **sem precisar deixar o computador ligado**.

---

## O que você vai precisar
- Uma conta no **GitHub** (pode ser a conta **gratuita / Free**): https://github.com/signup
- *(Recomendado)* O aplicativo **GitHub** instalado no celular (Android ou iOS) para anotar tarefas rápidas e receber notificações.
- Seu usuário e senha do **SSO da UFRPE** (o mesmo usado para entrar no Polare).

---

## Parte 1 — Instalação (faz só uma vez, leva ~5 minutos)

### Passo 1: Criar sua cópia privada do repositório
1. Abra o link do repositório modelo compartilhado com você.
2. Clique no botão verde **Use this template** → **Create a new repository**.
3. Dê um nome (ex: `meu-pgd`).
4. **IMPORTANTE:** marque a opção **Private** (Privado) para que suas tarefas e Issues fiquem visíveis **apenas para você**.
5. Clique em **Create repository**.

### Passo 2: Gerar uma chave gratuita de IA (para criar título e descrição)
O robô usa IA para transformar suas anotações em texto corrido num título e resumo profissionais. Escolha **pelo menos uma** das opções gratuitas abaixo (nenhuma exige cartão de crédito):

- **Opção 1 — Groq (Recomendada: mais rápida e estável):**
  1. Acesse https://console.groq.com/keys e entre com sua conta Google/GitHub.
  2. Clique em **Create API Key**, dê um nome (ex: `pgd`) e copie a chave gerada.
- **Opção 2 — Google Gemini:**
  1. Acesse https://aistudio.google.com/apikey.
  2. Clique em **Criar chave de API** e copie a chave gerada.
- **Opção 3 — OpenRouter (modelos gratuitos):**
  1. Acesse https://openrouter.ai/keys, crie uma chave e copie.

*(Dica: se cadastrar mais de uma chave, a segunda funciona automaticamente como backup caso a primeira fique instável!)*

### Passo 3: Salvar suas credenciais com segurança (Secrets)
No **seu** repositório criado no Passo 1:
1. Clique na aba **Settings** (Configurações).
2. No menu esquerdo, clique em **Secrets and variables** → **Actions**.
3. Clique em **New repository secret** e cadastre cada um dos segredos abaixo:
   - **`POLARE_USER`** → seu usuário do SSO UFRPE
   - **`POLARE_PASS`** → sua senha do SSO UFRPE
   - E a chave de IA que você gerou no Passo 2:
     - **`GROQ_API_KEY`** *(se escolheu Groq)*, **ou**
     - **`GEMINI_API_KEY`** *(se escolheu Gemini)*, **ou**
     - **`OPENROUTER_API_KEY`** *(se escolheu OpenRouter)*

> 🔒 Os **Secrets** ficam criptografados pelo GitHub — ninguém (nem o dono do template) tem acesso às suas senhas.

### Passo 4: Personalizar para o seu setor
Ainda no site do GitHub, abra cada arquivo abaixo e clique no ícone de lápis (**✏️ Edit this file**) para editar e depois clique em **Commit changes**:

1. **`config.yml`:**
   - `processo`: escreva parte do nome do Processo do seu setor no Polare (ex: `"tecnologia da inform"`, `"gestao administrativa"`, etc.).
   - `atividade`: escreva parte do nome da sua Atividade padrão no Polare.
   - `dias_presenciais`: se você tiver dias fixos de trabalho presencial (ex: terça e quinta), coloque `["ter", "qui"]`. Se não tiver, deixe `[]`.
   - `modo_confirmacao`:
     - `"confirmar"` *(padrão)* → às 17h o robô te manda uma pergunta na Issue e **só registra quando você responder `/ok`**.
     - `"automatico"` → às 17h30 registra automaticamente, sem perguntar.
   - `ausencias`: adicione datas de férias, recessos ou feriados municipais/estaduais (feriados nacionais já são pulados automaticamente!).

2. **`tarefas-fixas.yml`:**
   - Edite a lista com as entregas que você realiza com frequência (você pode escolher os dias da semana de cada uma: `["seg", "ter", "qua", "qui", "sex"]`).
   - Você pode usar `/hoje` (vira a data do dia) e `/semana` (vira segunda–sexta da semana) nos textos.

### Passo 5: Ativar e fazer o primeiro teste (sem salvar nada no Polare)
1. Clique na aba **Actions** do seu repositório (se aparecer um botão verde pedindo para habilitar workflows, clique nele).
2. No menu esquerdo, clique em **Abrir Issue Diária do PGD** → **Run workflow** → **Run workflow**.
   - Isso vai criar uma Issue de teste na aba **Issues** (ex: `PGD - 31/12/2026`).
3. Abra essa Issue e faça um comentário qualquer em texto corrido (ex: *"Atendi chamado sobre acesso ao sistema"*).
4. Volte em **Actions** → **Registrar Entregas no Polare (PGD)** → **Run workflow**.
   - Marque a caixinha **`Modo simulação (dry_run)`** e clique em **Run workflow**.
5. Aguarde ~1 minuto. Se ficar verde (✅), o robô vai comentar na Issue com a prévia de tudo que seria cadastrado — **sem salvar nada de verdade no Polare**.
6. Depois do teste, pode fechar essa Issue de teste. Tudo pronto!

---

## Parte 2 — Como usar no dia a dia

Com tudo configurado, você **não precisa mais abrir o Polare nem deixar o PC ligado**:

1. **07h00 (segunda a sexta):** o robô abre automaticamente uma Issue chamada `PGD - DD/MM/AAAA`.
   - *Feriados nacionais e datas em `ausencias` são pulados automaticamente.*
2. **Ao longo do dia (pelo app do GitHub no celular ou navegador):**
   - Abra a Issue do dia e adicione **1 comentário para cada tarefa avulsa** em texto corrido (ex: *"Reunião com a chefia sobre planejamento do semestre"*).
   - **Dica — trocar a atividade/processo só naquela tarefa:** se uma tarefa específica for de outra atividade, comece o comentário com uma tag entre colchetes:
     - `[atividade: hardware] Troquei a fonte do computador da sala 12`
     - `[processo: atendimento | atividade: suporte] Orientei docente sobre acesso`
3. **17h00 — Confirmação pelo celular:**
   - Você recebe uma notificação no app do GitHub com o resumo de tudo que vai ser lançado (Presencial + Fixas + Avulsas).
   - Responda **`/ok`** (ou **`/sim`**) → o robô dispara na hora, cadastra tudo no Polare, finaliza a entrega de Trabalho Presencial (se for dia presencial), comenta a tabela de confirmação e **fecha a Issue automaticamente**.
   - Responda **`/pular`** (ou **`/folga`**) → não registra nada no dia e fecha a Issue.

---

## Dúvidas rápidas

- **E se eu tirar férias ou pegar um atestado de última hora?**
  - **De última hora:** comente `/pular` (ou `/folga`) na Issue do dia pelo celular (ou simplesmente não responda `/ok` se estiver no modo `"confirmar"`).
  - **Férias / recesso planejado:** adicione o período em `ausencias.periodos` no `config.yml` (ou mude `pausar_tudo: true`).
- **Posso disparar antes das 17h00 (ex: saí mais cedo)?**
  - Sim! Basta comentar **`/ok`** na Issue do dia a qualquer hora que o robô roda imediatamente.
- **E se alguma entrega der erro no Polare?**
  - O robô avisa no comentário da Issue qual entrega falhou, deixa a Issue aberta para você ver e salva um print da tela em **Actions → (execução) → Artifacts (`polare-screenshots`)**.
