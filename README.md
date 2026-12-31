# Automação de Entregas no Polare (PGD - UFRPE)

Robô que registra automaticamente suas entregas diárias no **Polare** usando **GitHub Actions** (roda na nuvem, sem precisar deixar o PC ligado), **GitHub Issues** (para anotar tarefas avulsas e confirmar pelo celular) e **GitHub Models** (IA gratuita integrada ao GitHub para gerar título e descrição).

---

## Como funciona no dia a dia

1. **07h00 (seg–sex):** o GitHub Actions cria automaticamente uma Issue chamada `PGD - DD/MM/AAAA` (pula automaticamente feriados nacionais, férias e datas configuradas em `config.yml`).
2. **Durante o dia:** pelo app do GitHub no celular (ou navegador), abra essa Issue e adicione **um comentário para cada tarefa avulsa** em texto corrido.
   - *(Opcional)* Para usar outro Processo ou Atividade numa tarefa avulsa específica, comece o comentário com uma tag entre colchetes:
     - `[atividade: hardware] Troquei a fonte do computador da secretaria`
     - `[processo: atendimento | atividade: suporte] Atendi demanda do setor X`
3. **17h00 — Confirmação pelo celular (padrão):**
   - O robô comenta na Issue marcando você (`@seu-usuario` → gera notificação push no app do GitHub) com a lista de tudo que vai registrar (Presencial + Fixas + Avulsas).
   - Basta responder **`/ok`** (ou **`/sim`**) que ele **dispara na hora**, gera título/resumo das avulsas com IA, cadastra tudo no Polare, finaliza a entrega de Trabalho Presencial (se for dia presencial), comenta o resumo e fecha a Issue.
   - Se responder **`/pular`** (ou **`/folga`**), ele não registra nada e fecha a Issue.
   - Se preferir que registre **automaticamente às 17h30 sem perguntar**, basta mudar `modo_confirmacao: "automatico"` no `config.yml`.

---

## Como configurar (para você ou colegas com conta GitHub Free)

1. Clique em **Use this template** → **Create a new repository** e marque como **Private** (privado).
2. No seu novo repositório, vá em **Settings → Secrets and variables → Actions → New repository secret** e crie:
   - `POLARE_USER`: seu usuário do SSO UFRPE
   - `POLARE_PASS`: sua senha do SSO UFRPE
   - **Pelo menos uma chave de IA gratuita** (para gerar título e resumo das tarefas avulsas):
     - `GROQ_API_KEY` *(recomendado — 100% grátis sem cartão em https://console.groq.com/keys, muito rápido e estável)*
     - `OPENROUTER_API_KEY` *(opcional/fallback grátis em https://openrouter.ai/keys)*
     - `GEMINI_API_KEY` *(opcional/fallback grátis em https://aistudio.google.com/apikey)*
3. Edite o arquivo `config.yml`:
   - **Processo**, **Atividade** e **Vínculo** do seu setor.
   - **`dias_presenciais`** (ex: `["ter", "qui"]`) se tiver dias presenciais fixos.
   - **`modo_confirmacao`**: `"confirmar"` (pergunta às 17h) ou `"automatico"` (registra às 17h30).
   - **`ausencias`**: férias, recessos e feriados locais (feriados nacionais já são pulados automaticamente).
4. Edite o arquivo `tarefas-fixas.yml` com suas entregas fixas da semana.
5. Vá na aba **Actions**, habilite os workflows se o GitHub pedir, e teste primeiro clicando em **Registrar Entregas no Polare (PGD) → Run workflow** com **`dry_run: true`**.

---

## Testar localmente no PC

1. Copie `.env.example` para `.env` e preencha `POLARE_USER` e `POLARE_PASS`.
2. Rode em modo simulação com o navegador visível (não salva nada no Polare e tira print em `screenshots/`):

```bash
node src/index.js --dry-run --headed
```
