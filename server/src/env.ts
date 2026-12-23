const e = process.env;

// O dia do negócio é o de Brasília, mesmo em servidores que rodam em UTC.
e.TZ = 'America/Sao_Paulo';

export const env = {
  databaseUrl: e.DATABASE_URL || 'postgres://painel:painel@localhost:5432/painel_gestor',
  jwtSecret: e.JWT_SECRET || 'dev-segredo-troque',
  port: Number(e.PORT || 3000),
  appUrl: (e.APP_URL || 'http://localhost:5173').replace(/\/$/, ''),
  producao: e.NODE_ENV === 'production',

  /* e-mail: com RESEND_API_KEY envia de verdade; sem, registra no histórico e no log */
  resendKey: e.RESEND_API_KEY || '',
  emailDe: e.EMAIL_FROM || 'Painel Gestor <nao-responda@painelgestor.com.br>',

  /* arquivos: "s3" (Amazon S3, Cloudflare R2, Supabase, MinIO…), "disco" (pasta local) ou "banco" (no PostgreSQL) */
  armazenamento: (e.STORAGE || (e.S3_BUCKET ? 's3' : 'disco')) as 's3' | 'disco' | 'banco',
  pastaUploads: e.UPLOAD_DIR || './uploads',
  s3: {
    bucket: e.S3_BUCKET || '',
    endpoint: e.S3_ENDPOINT || undefined,
    regiao: e.S3_REGION || 'auto',
    chave: e.S3_ACCESS_KEY_ID || '',
    segredo: e.S3_SECRET_ACCESS_KEY || '',
  },

  sentryDsn: e.SENTRY_DSN || '',

  /* cobrança da assinatura: com ASAAS_API_KEY cobra de verdade; sem ela, "simulado" (demonstração)
     ou "manual" (o dono do sistema dá baixa) */
  asaasKey: e.ASAAS_API_KEY || '',
  asaasUrl: (e.ASAAS_URL || 'https://api.asaas.com/v3').replace(/\/$/, ''),
  asaasWebhookToken: e.ASAAS_WEBHOOK_TOKEN || '',
  cobrancaSimulada: e.COBRANCA_SIMULADA ? e.COBRANCA_SIMULADA === '1' : e.NODE_ENV !== 'production',
  /* contas que administram as assinaturas de todas as empresas (e-mails separados por vírgula) */
  donos: (e.DONO_EMAILS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean),

  /* "1" cria a exibidora de exemplo na primeira vez que o servidor sobe (para demonstração) */
  criarExemplo: e.CRIAR_EXEMPLO === '1',
  /* senha das contas de exemplo; obrigatória em produção (o repositório é público) */
  senhaExemplo: e.SENHA_EXEMPLO || '',

  /* endereços dos provedores (trocáveis para testes) */
  focusUrl: { homologacao: e.FOCUS_URL_HOMOLOGACAO || 'https://homologacao.focusnfe.com.br', producao: e.FOCUS_URL_PRODUCAO || 'https://api.focusnfe.com.br' },
  zapiUrl: e.ZAPI_URL || 'https://api.z-api.io',
  resendUrl: e.RESEND_URL || 'https://api.resend.com',
};

/** Segredos que aparecem no repositório: em produção qualquer pessoa poderia forjar uma sessão com eles. */
const PUBLICOS = ['dev-segredo-troque', 'troque-este-segredo', 'troque-este-segredo-em-producao'];
export function conferirSegredo(segredo: string, producao: boolean) {
  if (producao && (segredo.length < 24 || PUBLICOS.includes(segredo))) {
    throw new Error('Defina JWT_SECRET com um texto aleatório de pelo menos 24 caracteres para rodar em produção.');
  }
}
