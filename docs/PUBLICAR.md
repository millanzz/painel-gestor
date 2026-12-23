# Publicar o Painel Gestor sem custo

Montagem para o piloto com o primeiro cliente, usando só planos grátis e **sem cartão de crédito**:

| Peça | Serviço | Plano grátis (confira, os planos mudam) |
|---|---|---|
| Aplicação (API + telas) | [Render](https://render.com) | 750 h/mês, dorme após 15 min sem acesso, disco apagado a cada reinício |
| Banco PostgreSQL | [Neon](https://neon.tech) | 1 GB por projeto, 100 horas de computação/mês, desliga sozinho após 5 min parado |
| Fotos e artes | o próprio banco (`STORAGE=banco`) | dentro do 1 GB do Neon (~250 KB por foto já comprimida) |
| Manter acordado | [cron-job.org](https://cron-job.org) | grátis |

> Por que não o banco do Render? O PostgreSQL grátis do Render **é apagado depois de 30 dias**. O do Neon é permanente.

Tempo estimado: 20 a 30 minutos.

---

## 1. Banco no Neon

1. Crie a conta em <https://neon.tech> (dá para entrar com o GitHub).
2. **Create project**:
   - Name: `painel-gestor`
   - Postgres version: 16 ou mais nova
   - Region: **AWS US East (N. Virginia)** (a mesma do Render; banco e aplicação longe um do outro deixam tudo lento)
3. Na tela do projeto, clique em **Connect** e copie a *connection string*. Ela tem esta cara:
   ```
   postgresql://neondb_owner:SENHA@ep-xxxx.us-east-1.aws.neon.tech/neondb?sslmode=require
   ```
   Se vier com `&channel_binding=require` no fim, pode apagar esse pedaço.

Guarde essa string: é a `DATABASE_URL`. As tabelas são criadas sozinhas quando a aplicação sobe.

## 2. Aplicação no Render

1. Crie a conta em <https://render.com> entrando **com o GitHub** e autorize o acesso ao repositório `painel-gestor`.
2. **New → Web Service** → escolha `millanzz/painel-gestor`.
3. Preencha:
   - Name: `painel-gestor` (vira o endereço `https://painel-gestor.onrender.com`; se o nome estiver ocupado, o Render acrescenta letras)
   - Language: **Docker**
   - Branch: `main`
   - Region: **Virginia (US East)**
   - Instance type: **Free**
4. Em **Environment Variables**, adicione:

   | Nome | Valor |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | a string do Neon |
   | `JWT_SECRET` | um texto longo e aleatório (clique em *Generate*) |
   | `STORAGE` | `banco` |
   | `CRIAR_EXEMPLO` | `1` (cria a exibidora de exemplo para demonstração) |
   | `SENHA_EXEMPLO` | uma senha sua, com 10 caracteres ou mais (sem ela, a exibidora de exemplo não é criada) |
   | `APP_URL` | deixe para depois do primeiro deploy |

5. Em **Advanced → Health Check Path**, coloque `/api/ping`.
6. **Create Web Service**. O primeiro build leva uns 5 minutos.
7. Quando aparecer *Live*, copie o endereço lá no topo (ex.: `https://painel-gestor.onrender.com`), volte em **Environment**, crie `APP_URL` com ele e salve. O Render reinicia sozinho.

> Alternativa: **New → Blueprint** lê o arquivo `render.yaml` do repositório e já cria o serviço com essas variáveis. Se o Blueprint pedir cartão, use o caminho manual acima.

Pronto: abra o endereço e entre com `admin@paineisabc.exemplo` e a senha que você definiu em `SENHA_EXEMPLO`. Para trocá-la, mude a variável no Render: ele reinicia e a senha nova passa a valer.

A cada `git push` na `main`, o Render publica a nova versão sozinho.

## 3. Manter acordado (recomendado)

No plano grátis, o Render dorme depois de 15 minutos sem acesso, e o primeiro acesso depois disso demora **cerca de 1 minuto**. Na frente do cliente isso parece defeito. Além disso, as rotinas automáticas (opções vencendo, régua de cobrança, notas) só rodam com o servidor acordado.

1. Crie a conta em <https://cron-job.org>.
2. **Create cronjob**:
   - URL: `https://SEU-ENDERECO.onrender.com/api/ping`
   - Execution schedule: **a cada 10 minutos**
3. Salve.

O `/api/ping` responde sem consultar o banco, então o Neon continua desligando quando ninguém usa e as horas grátis dele não acabam. Um serviço acordado o mês todo gasta ~720 das 750 horas grátis do Render: dá para **um** serviço só.

## 4. Preparar a conta do cliente

1. Na tela de entrada, use **Criar conta** com o e-mail do dono da exibidora. A empresa nasce com 45 dias de teste.
2. Em **Configurações → Importar**, suba as planilhas em CSV nesta ordem. "Conferir" mostra o que vai acontecer sem gravar nada:
   1. **Faces e pontos** (com latitude e longitude, que servem para conferir as fotos);
   2. **Clientes** (opcional: os que faltarem são criados junto com os contratos);
   3. **Contratos em andamento**, uma linha por face;
   4. **Parcelas** em aberto e já pagas.
3. Em **Painéis → Pontos**, adicione uma foto de cada ponto: ela aparece na proposta que o cliente recebe.
4. Em **Usuários**, convide a equipe com o perfil certo. O convite vale por 7 dias.
5. No celular de quem cola, abra o endereço no navegador, entre e **permita a localização**. Vale adicionar à tela inicial: o roteiro abre mesmo sem internet e as fotos sobem depois.
6. A "Painéis ABC (exemplo)" continua lá como área de testes. Quando não precisar mais, troque `CRIAR_EXEMPLO` para `0`.

### Testes que só dá para fazer no aparelho real

- Tirar uma foto ao lado de um painel, num iPhone e num Android, e ver se aparece "No local".
- Pôr o celular em modo avião, tirar uma foto, voltar a internet e ver a foto subir.

## 5. Opcionais

- **E-mail de verdade** (recuperação de senha, convites): crie a conta no [Resend](https://resend.com), verifique um domínio seu e coloque `RESEND_API_KEY` e `EMAIL_FROM` no Render. Sem domínio próprio, o Resend só entrega para o seu próprio e-mail; até lá, os e-mails (inclusive o link de redefinição de senha) ficam registrados no log do Render, de onde você pode copiar o link.
- **Erros no Sentry**: crie um projeto Node no [Sentry](https://sentry.io) (plano grátis) e coloque `SENTRY_DSN`. Para os erros das telas, crie também `VITE_SENTRY_DSN` (projeto React) e faça um novo deploy.
- **Domínio próprio** (ex.: `app.seudominio.com.br`): Render → Settings → Custom Domains. Depois troque o `APP_URL`.
- **Fotos fora do banco** quando passar de algumas centenas de fotos: [Supabase Storage](https://supabase.com/docs/guides/storage/s3) (sem cartão) ou Cloudflare R2 (10 GB grátis, pede cartão). Coloque `STORAGE=s3`, `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY`. As fotos antigas continuam abrindo do banco.

## Cobrança da assinatura (quando virar produto)

Sem configurar nada, o plano escolhido gera uma fatura e **você** dá baixa em Configurações → Plano, com o seu e-mail em `DONO_EMAILS`. Crie a sua conta antes de colocar o e-mail na variável.

Para cobrar sozinho por PIX, boleto ou cartão, crie uma conta no [Asaas](https://www.asaas.com) e defina `ASAAS_API_KEY` e `ASAAS_WEBHOOK_TOKEN` (um texto seu de 32 caracteres ou mais). No Asaas, cadastre o webhook `https://SEU-ENDERECO/api/webhooks/asaas` com o mesmo token e os eventos de cobrança. Teste antes com `ASAAS_URL=https://api-sandbox.asaas.com/v3`.

## Cuidados do plano grátis

- **Backup**: o Neon grátis guarda pouco histórico. Baixe o backup toda semana em Configurações → Dados e conta. Ele inclui as fotos e pode ser restaurado numa empresa vazia.
- **Espaço**: acompanhe o uso no painel do Neon. Perto de 1 GB, as gravações param; aí é hora de mover as fotos (item acima) ou assinar um plano.
- **Banda**: o plano grátis do Render inclui alguns GB de tráfego por mês. Para um piloto com um cliente, sobra.
- **Câmera e GPS** do celular só funcionam em `https`, o que o endereço do Render já tem.

## Quando virar cliente pagante

Render Starter (sem dormir, ~US$ 7/mês) + Neon Launch, ou um VPS com `docker compose --profile app up -d`. Nada no código muda, só as variáveis.
