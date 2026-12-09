-- Homologar depois de 001_asaas.sql. Sem seeds, sem alteracao de acesso dos alunos.
BEGIN;
CREATE TABLE IF NOT EXISTS billing.subscriptions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
 payer_id uuid NOT NULL REFERENCES billing.payers(id), seed_payment_id uuid NOT NULL UNIQUE REFERENCES payments(id),
 environment text NOT NULL CHECK(environment IN ('sandbox','production')), amount numeric(10,2) NOT NULL CHECK(amount>0),
 first_due_date date NOT NULL, description text NOT NULL, provider_id text,
 attempted boolean NOT NULL DEFAULT false, status text NOT NULL DEFAULT 'PREPARED',
 next_due_date date, paid_until date, cancel_requested boolean NOT NULL DEFAULT false, cancelled_at timestamptz,
 review_required boolean NOT NULL DEFAULT false, created_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), synced_at timestamptz,
 UNIQUE(environment,provider_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS billing_one_subscription_per_student
 ON billing.subscriptions(student_id) WHERE cancelled_at IS NULL;
ALTER TABLE billing.charges ADD COLUMN IF NOT EXISTS subscription_id uuid REFERENCES billing.subscriptions(id);
ALTER TABLE billing.events ADD COLUMN IF NOT EXISTS raw_event jsonb;
ALTER TABLE billing.events ADD COLUMN IF NOT EXISTS locked_until timestamptz;
ALTER TABLE billing.events ADD COLUMN IF NOT EXISTS claim_token uuid;
ALTER TABLE billing.events ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE billing.events ADD COLUMN IF NOT EXISTS retry_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS billing_pending_events ON billing.events(environment,retry_at) WHERE processed_at IS NULL;
CREATE OR REPLACE FUNCTION billing.guard_recurring_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('billing.reconciliation',true)='on' THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' AND EXISTS(SELECT 1 FROM billing.subscriptions WHERE student_id=NEW.student_id AND cancelled_at IS NULL) THEN
  RAISE EXCEPTION 'Asaas gera as mensalidades desta assinatura; geracao local bloqueada.';
 END IF;
 IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM billing.subscriptions WHERE seed_payment_id=OLD.id AND cancelled_at IS NULL) THEN
  IF NEW.value IS DISTINCT FROM OLD.value OR NEW.due_date IS DISTINCT FROM OLD.due_date OR NEW.status IS DISTINCT FROM OLD.status
    OR NEW.pix_code IS DISTINCT FROM OLD.pix_code OR NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.student_id IS DISTINCT FROM OLD.student_id THEN
   RAISE EXCEPTION 'Mensalidade reservada para recorrencia; alteracao manual bloqueada.';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_recurring_payment ON payments;
CREATE TRIGGER guard_recurring_payment BEFORE INSERT OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION billing.guard_recurring_payment();
-- Conciliacao pode atualizar cobranca recorrente aberta quando o provedor mudar valor/vencimento.
CREATE OR REPLACE FUNCTION billing.protect_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM billing.charges WHERE payment_id=OLD.id) THEN
  IF current_setting('billing.reconciliation',true)='on' AND OLD.status!='paid'
    AND EXISTS(SELECT 1 FROM billing.charges WHERE payment_id=OLD.id AND subscription_id IS NOT NULL)
    AND NEW.student_id=OLD.student_id THEN RETURN NEW; END IF;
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
COMMIT;
