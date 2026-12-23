-- Correções e recursos para o piloto: fuso de Brasília, sessões revogáveis,
-- conferência das fotos, preço mensal, produção, proposta por link, PI da
-- agência, arte pelo portal, exibições do LED e faturas da assinatura.

-- "Hoje" em Brasília, qualquer que seja o fuso do servidor ou do banco.
CREATE FUNCTION hoje() RETURNS date LANGUAGE sql STABLE AS
$$ SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date $$;
ALTER TABLE contratos      ALTER COLUMN data     SET DEFAULT hoje();
ALTER TABLE ordens_servico ALTER COLUMN abertura SET DEFAULT hoje();
ALTER TABLE comprovacoes   ALTER COLUMN data     SET DEFAULT hoje();
ALTER TABLE fotos_ponto    ALTER COLUMN data     SET DEFAULT hoje();

-- Trocar a senha derruba as sessões abertas
ALTER TABLE usuarios ADD COLUMN sessao_versao integer NOT NULL DEFAULT 1;

-- Convites passam a vencer; os códigos curtos antigos deixam de valer
ALTER TABLE membros ADD COLUMN convite_expira timestamptz;
UPDATE membros SET convite = NULL WHERE convite IS NOT NULL;

-- Preço mensal (front-light, LED, empena…), além da bissemana
ALTER TABLE paineis ADD COLUMN preco_modo text NOT NULL DEFAULT 'bissemana' CHECK (preco_modo IN ('bissemana','mensal'));
ALTER TABLE paineis ADD COLUMN valor_mes numeric(12,2);

-- Proposta por link, aceite e PI da agência
ALTER TABLE contratos ADD COLUMN link_token text UNIQUE;
ALTER TABLE contratos ADD COLUMN link_visto_em timestamptz;
ALTER TABLE contratos ADD COLUMN aceite jsonb;
ALTER TABLE contratos ADD COLUMN recusado_em timestamptz;
ALTER TABLE contratos ADD COLUMN recusado_motivo text;
ALTER TABLE contratos ADD COLUMN pi_agencia_numero text NOT NULL DEFAULT '';
ALTER TABLE contratos ADD COLUMN pi_agencia_data date;
ALTER TABLE contratos ADD COLUMN pi_agencia_arquivo_id uuid REFERENCES arquivos(id);

-- Produção cobrada à parte da veiculação
CREATE TABLE contrato_itens (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id     uuid NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  contrato_id    uuid NOT NULL REFERENCES contratos(id),
  tipo           text NOT NULL CHECK (tipo IN ('impressao','lona','instalacao','criacao','frete','outro')),
  descricao      text NOT NULL DEFAULT '',
  quantidade     numeric(10,2) NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  valor_unitario numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_unitario >= 0),
  custo_unitario numeric(12,2) NOT NULL DEFAULT 0 CHECK (custo_unitario >= 0),
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  excluido_em    timestamptz,
  excluido_por   text
);
CREATE INDEX contrato_itens_contrato_idx ON contrato_itens (contrato_id);

-- Campo: foto fora do local ou sem GPS espera conferência de uma pessoa
ALTER TABLE ordens_servico DROP CONSTRAINT ordens_servico_status_check;
ALTER TABLE ordens_servico ADD CONSTRAINT ordens_servico_status_check CHECK (status IN ('aberta','andamento','conferencia','concluida'));
ALTER TABLE comprovacoes ADD COLUMN situacao text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('aprovada','pendente','recusada'));
ALTER TABLE comprovacoes ADD COLUMN os_id uuid REFERENCES ordens_servico(id);
ALTER TABLE comprovacoes ADD COLUMN conferido_por text;
ALTER TABLE comprovacoes ADD COLUMN conferido_em timestamptz;
ALTER TABLE comprovacoes ADD COLUMN motivo text NOT NULL DEFAULT '';
ALTER TABLE comprovacoes ADD COLUMN capturada_em timestamptz;
ALTER TABLE comprovacoes ADD COLUMN envio_id uuid;
CREATE UNIQUE INDEX comprovacoes_envio_uq ON comprovacoes (empresa_id, envio_id) WHERE envio_id IS NOT NULL;
UPDATE comprovacoes SET situacao = 'aprovada' WHERE verificacao = 'ok';

-- Arte: histórico de arquivos e aprovação dos dois lados
ALTER TABLE artes ADD COLUMN aguarda text CHECK (aguarda IN ('cliente','exibidora'));
ALTER TABLE artes ADD COLUMN ajuste text NOT NULL DEFAULT '';
ALTER TABLE artes ADD COLUMN aprovada_por text;
ALTER TABLE artes ADD COLUMN aprovada_em timestamptz;
CREATE TABLE arte_arquivos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id  uuid NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  arte_id     uuid NOT NULL REFERENCES artes(id),
  arquivo_id  uuid NOT NULL REFERENCES arquivos(id),
  nome        text NOT NULL,
  origem      text NOT NULL CHECK (origem IN ('cliente','exibidora')),
  enviado_por text NOT NULL DEFAULT '',
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX arte_arquivos_arte_idx ON arte_arquivos (arte_id, criado_em DESC);
INSERT INTO arte_arquivos (empresa_id, arte_id, arquivo_id, nome, origem, criado_em)
  SELECT empresa_id, id, arquivo_id, COALESCE(nome_arquivo, 'arte'), 'exibidora', atualizado_em FROM artes WHERE arquivo_id IS NOT NULL;

-- LED: exibições realizadas por dia (relatório do player)
CREATE TABLE exibicoes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id   uuid NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  painel_id    uuid NOT NULL REFERENCES paineis(id),
  contrato_id  uuid NOT NULL REFERENCES contratos(id),
  data         date NOT NULL,
  insercoes    integer NOT NULL CHECK (insercoes >= 0),
  criado_em    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (painel_id, contrato_id, data)
);
CREATE INDEX exibicoes_contrato_idx ON exibicoes (contrato_id);

-- Assinatura do próprio Painel Gestor
CREATE TABLE faturas (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id   uuid NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  plano        text NOT NULL,
  valor        numeric(12,2) NOT NULL,
  vencimento   date NOT NULL,
  status       text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','paga','cancelada','estornada')),
  provedor     text NOT NULL CHECK (provedor IN ('asaas','simulado','manual')),
  externo_id   text UNIQUE,
  link         text,
  pago_em      date,
  criado_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX faturas_empresa_idx ON faturas (empresa_id, vencimento DESC);

-- Opções de contratos já aprovados ou aceitos seguram a face até o PI
UPDATE reservas r SET validade = NULL FROM contratos k
 WHERE k.id = r.contrato_id AND r.status = 'reservado' AND (k.status IN ('aprovacao','aprovada') OR (k.status = 'proposta' AND k.aceito_em IS NOT NULL));
