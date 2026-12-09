-- MIGRACAO ADITIVA. Aplicar manualmente apenas em banco revisado, com backup.
-- Nao executar schema.sql nem seeds em producao. Nao contem alunos demonstrativos.
BEGIN;
CREATE SCHEMA IF NOT EXISTS billing;
CREATE TABLE IF NOT EXISTS billing.installation (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), id uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO billing.installation(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS billing.payers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
 cpf text NOT NULL UNIQUE CHECK(cpf ~ '^[0-9]{11}$'), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS billing.student_payers (
 student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE RESTRICT,
 payer_id uuid NOT NULL REFERENCES billing.payers(id) ON DELETE RESTRICT,
 updated_by uuid NOT NULL REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS billing.customers (
 payer_id uuid NOT NULL REFERENCES billing.payers(id), environment text NOT NULL CHECK(environment IN ('sandbox','production')),
 attempted boolean NOT NULL DEFAULT false, provider_id text, PRIMARY KEY(payer_id,environment), UNIQUE(environment,provider_id)
);
CREATE TABLE IF NOT EXISTS billing.charges (
 payment_id uuid PRIMARY KEY REFERENCES payments(id) ON DELETE RESTRICT,
 payer_id uuid NOT NULL REFERENCES billing.payers(id), environment text NOT NULL CHECK(environment IN ('sandbox','production')),
 amount numeric(10,2) NOT NULL CHECK(amount>0), due_date date NOT NULL, description text NOT NULL,
 attempted boolean NOT NULL DEFAULT false, provider_id text, provider_status text NOT NULL DEFAULT 'PREPARED',
 pix_payload text, qr_image text, qr_expiration text, invoice_url text, net_value numeric(10,2),
 review_required boolean NOT NULL DEFAULT false, created_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), synced_at timestamptz, UNIQUE(environment,provider_id)
);
CREATE TABLE IF NOT EXISTS billing.events (
 environment text NOT NULL, id text NOT NULL, provider_id text NOT NULL, event_type text NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz, error_code text,
 PRIMARY KEY(environment,id)
);
CREATE TABLE IF NOT EXISTS billing.audit (
 id bigserial PRIMARY KEY, user_id uuid REFERENCES users(id), action text NOT NULL,
 payment_id uuid, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE financial_entries ADD COLUMN IF NOT EXISTS source_payment_id uuid REFERENCES payments(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_financial_entries_source_payment ON financial_entries(source_payment_id) WHERE source_payment_id IS NOT NULL;
CREATE OR REPLACE FUNCTION billing.protect_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM billing.charges WHERE payment_id=OLD.id) THEN
  IF NEW.value IS DISTINCT FROM OLD.value OR NEW.due_date IS DISTINCT FROM OLD.due_date
   OR NEW.student_id IS DISTINCT FROM OLD.student_id OR NEW.reference_month IS DISTINCT FROM OLD.reference_month THEN
   RAISE EXCEPTION 'Mensalidade vinculada ao Asaas: valor, vencimento e aluno estao protegidos.';
  END IF;
  IF current_setting('billing.reconciliation',true) IS DISTINCT FROM 'on'
   AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.pix_code IS DISTINCT FROM OLD.pix_code) THEN
   RAISE EXCEPTION 'Pagamento Asaas exige conciliacao; baixa manual bloqueada.';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_asaas_payment ON payments;
CREATE TRIGGER protect_asaas_payment BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION billing.protect_payment();
CREATE OR REPLACE FUNCTION billing.protect_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
 target := CASE WHEN TG_OP='INSERT' THEN NEW.source_payment_id ELSE OLD.source_payment_id END;
 IF EXISTS(SELECT 1 FROM billing.charges WHERE payment_id=target)
  AND current_setting('billing.reconciliation',true) IS DISTINCT FROM 'on' THEN
  RAISE EXCEPTION 'Lancamento Asaas protegido contra alteracao manual.';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_asaas_entry ON financial_entries;
CREATE TRIGGER protect_asaas_entry BEFORE INSERT OR UPDATE OR DELETE ON financial_entries FOR EACH ROW EXECUTE FUNCTION billing.protect_entry();
COMMIT;
