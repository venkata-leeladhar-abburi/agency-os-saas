-- India money (M20): an invoice is settled by money received, tax the client deducted (TDS) and
-- credit notes. What can't change, what has to match, the two new number series, and who sees it.

-- "26-27" for any date in it, as core's financialYear().
CREATE OR REPLACE FUNCTION public.financial_year_of(p_on date) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT lpad((y % 100)::text, 2, '0') || '-' || lpad(((y + 1) % 100)::text, 2, '0')
  FROM (SELECT extract(year FROM p_on)::int - CASE WHEN extract(month FROM p_on) < 4 THEN 1 ELSE 0 END AS y) f;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION financial_year_of(date) FROM PUBLIC, anon, authenticated;--> statement-breakpoint

-- The next number of a series of its own: "R/26-27/001", "CN/26-27/001" (core's credit-note.ts).
-- Called inside the insert, so a number is only used when its document is saved.
CREATE OR REPLACE FUNCTION public.next_series_number(p_workspace uuid, p_kind document_kind, p_fy text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  n text := take_document_number(p_workspace, p_kind, p_fy)::text;
BEGIN
  RETURN CASE p_kind::text WHEN 'receipt' THEN 'R/' ELSE 'CN/' END || p_fy || '/'
    || lpad(n, GREATEST(3, length(n)), '0');
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION next_series_number(uuid, document_kind, text) FROM PUBLIC, anon, authenticated;--> statement-breakpoint

-- These two series move only while a receipt or credit note is being saved, so they have no gaps.
CREATE OR REPLACE FUNCTION public.guard_document_series() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN RAISE EXCEPTION 'series_locked'; END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER document_sequences_series BEFORE INSERT OR UPDATE ON document_sequences
  FOR EACH ROW WHEN (NEW.kind::text IN ('receipt', 'credit_note')) EXECUTE FUNCTION guard_document_series();--> statement-breakpoint

ALTER TABLE workspaces ADD CONSTRAINT workspaces_upi_id_check
  CHECK (upi_id ~* '^[a-z0-9][a-z0-9._-]{1,254}@[a-z][a-z0-9]{1,63}$');--> statement-breakpoint

-- ---- Invoices: what settles them ----
-- The settled amounts move only with a payment or a credit note (their triggers), never by hand,
-- and never add up to more than the total. The status always says what the amounts say.
CREATE OR REPLACE FUNCTION public.guard_invoice_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_settled bigint := NEW.amount_paid_minor + NEW.tds_minor + NEW.credited_minor;
BEGIN
  -- An invoice starts as a draft with nothing settled, and once issued is never a draft again.
  IF TG_OP = 'INSERT' THEN
    IF v_settled <> 0 OR NEW.status <> 'draft' THEN RAISE EXCEPTION 'invoice_locked'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'draft' AND NEW.status = 'draft' THEN
    RAISE EXCEPTION 'invoice_locked';
  END IF;
  IF (NEW.amount_paid_minor, NEW.tds_minor, NEW.credited_minor)
      IS DISTINCT FROM (OLD.amount_paid_minor, OLD.tds_minor, OLD.credited_minor)
    AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'invoice_locked';
  END IF;
  IF LEAST(NEW.amount_paid_minor, NEW.tds_minor, NEW.credited_minor) < 0 OR v_settled > NEW.total_minor THEN
    RAISE EXCEPTION 'overpayment';
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' AND v_settled > 0 THEN
    RAISE EXCEPTION 'invoice_has_payments';
  END IF;
  IF (NEW.status IN ('draft', 'issued') AND v_settled <> 0)
    OR (NEW.status = 'partially_paid' AND (v_settled = 0 OR v_settled = NEW.total_minor))
    OR (NEW.status = 'paid' AND (v_settled = 0 OR v_settled <> NEW.total_minor)) THEN
    RAISE EXCEPTION 'invoice_locked';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER invoices_settlement BEFORE INSERT OR UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION guard_invoice_settlement();--> statement-breakpoint

-- As in 0015, with TDS: a payment and the tax deducted from it are never more than is due, after
-- credit notes. A deduction noticed later can be recorded alone, with an amount of zero. TDS is
-- only on invoices in rupees for clients in India, and never more than the value before GST.
CREATE OR REPLACE FUNCTION public.apply_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v invoices;
  v_left bigint;
BEGIN
  -- A provider's payment seen before (a repeated webhook): skip it quietly. Row triggers run
  -- before ON CONFLICT is checked, so this has to be caught here.
  IF NEW.provider_payment_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM payments WHERE provider_payment_id = NEW.provider_payment_id
  ) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v FROM invoices
    WHERE id = NEW.invoice_id AND workspace_id = NEW.workspace_id FOR UPDATE;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'invoice_not_found';
  ELSIF v.status NOT IN ('issued', 'partially_paid') THEN
    RAISE EXCEPTION 'invoice_not_payable';
  ELSIF NEW.currency <> v.currency THEN
    RAISE EXCEPTION 'payment_currency';
  ELSIF NEW.amount_minor < 0 OR NEW.tds_minor < 0 OR NEW.amount_minor + NEW.tds_minor = 0 THEN
    RAISE EXCEPTION 'payment_amount';
  END IF;
  IF NEW.tds_minor = 0 THEN
    NEW.tds_section := NULL;
  ELSIF v.currency <> 'INR' OR v.place_of_supply_code IS NULL THEN
    RAISE EXCEPTION 'tds_not_applicable';
  ELSIF v.tds_minor + NEW.tds_minor > v.subtotal_minor THEN
    RAISE EXCEPTION 'tds_too_much';
  ELSE
    NEW.tds_section := btrim(NEW.tds_section);
    IF NEW.tds_section IS NULL OR char_length(NEW.tds_section) NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'tds_section_required';
    END IF;
  END IF;
  v_left := v.total_minor - v.amount_paid_minor - v.tds_minor - v.credited_minor
    - NEW.amount_minor - NEW.tds_minor;
  IF v_left < 0 THEN
    RAISE EXCEPTION 'overpayment';
  END IF;
  UPDATE invoices SET
    amount_paid_minor = v.amount_paid_minor + NEW.amount_minor,
    tds_minor = v.tds_minor + NEW.tds_minor,
    status = CASE WHEN v_left = 0 THEN 'paid'::invoice_status ELSE 'partially_paid'::invoice_status END
  WHERE id = v.id;
  RETURN NEW;
END;
$$;--> statement-breakpoint

-- ---- TDS certificates ----
ALTER TABLE tds_certificates ADD CONSTRAINT tds_certificates_values_check
  CHECK (amount_minor > 0 AND quarter BETWEEN 1 AND 4);--> statement-breakpoint
ALTER TABLE tds_certificates ADD CONSTRAINT tds_certificates_received_check
  CHECK ((status = 'received') = (received_on IS NOT NULL));--> statement-breakpoint

-- A payment with TDS leaves a certificate to collect.
CREATE OR REPLACE FUNCTION public.add_tds_certificate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO tds_certificates
    (id, workspace_id, invoice_id, payment_id, client_id, financial_year, quarter, section, amount_minor)
  SELECT gen_random_uuid(), NEW.workspace_id, NEW.invoice_id, NEW.id, i.client_id,
    financial_year_of(NEW.received_on),
    CASE WHEN extract(month FROM NEW.received_on) < 4 THEN 4
      ELSE (extract(month FROM NEW.received_on)::int - 1) / 3 END,
    NEW.tds_section, NEW.tds_minor
  FROM invoices i WHERE i.id = NEW.invoice_id;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER payments_tds_certificate AFTER INSERT ON payments
  FOR EACH ROW WHEN (NEW.tds_minor > 0) EXECUTE FUNCTION add_tds_certificate();--> statement-breakpoint

-- Only whether it has arrived changes, and its file.
-- set_tds_certificate() below is the way to say so.
CREATE OR REPLACE FUNCTION public.guard_tds_certificate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - ARRAY['status', 'received_on', 'file_path']
    <> to_jsonb(OLD) - ARRAY['status', 'received_on', 'file_path'] THEN
    RAISE EXCEPTION 'tds_certificate_locked';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER tds_certificates_guard BEFORE UPDATE ON tds_certificates
  FOR EACH ROW EXECUTE FUNCTION guard_tds_certificate();--> statement-breakpoint

-- Marks a certificate received on a day, or waiting again when the day is null.
CREATE OR REPLACE FUNCTION public.set_tds_certificate(p_certificate uuid, p_received_on date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v tds_certificates;
  v_today date;
BEGIN
  SELECT * INTO v FROM tds_certificates WHERE id = p_certificate FOR UPDATE;
  IF v.id IS NULL OR NOT has_permission(v.workspace_id, 'invoices.write') THEN
    RAISE EXCEPTION 'tds_certificate_not_found';
  END IF;
  SELECT (now() AT TIME ZONE w.time_zone)::date INTO v_today FROM workspaces w WHERE w.id = v.workspace_id;
  IF p_received_on > v_today
    OR p_received_on < (SELECT received_on FROM payments WHERE id = v.payment_id) THEN
    RAISE EXCEPTION 'tds_certificate_date';
  END IF;
  UPDATE tds_certificates SET received_on = p_received_on,
    status = CASE WHEN p_received_on IS NULL THEN 'waiting'::tds_certificate_status
      ELSE 'received'::tds_certificate_status END
  WHERE id = v.id;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION set_tds_certificate(uuid, date) FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION set_tds_certificate(uuid, date) TO authenticated;--> statement-breakpoint

-- ---- Receipts and credit notes: never changed or deleted once made ----
-- Only the person who made one goes, when their account is deleted.
CREATE OR REPLACE FUNCTION public.issued_document_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) - 'created_by' = to_jsonb(OLD) - 'created_by'
      AND to_jsonb(NEW)->>'created_by' IS NULL THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION '%', TG_ARGV[0];
END;
$$;--> statement-breakpoint
CREATE TRIGGER receipts_locked BEFORE UPDATE OR DELETE ON receipts
  FOR EACH ROW EXECUTE FUNCTION issued_document_locked('receipt_locked');--> statement-breakpoint
CREATE TRIGGER credit_notes_locked BEFORE UPDATE OR DELETE ON credit_notes
  FOR EACH ROW EXECUTE FUNCTION issued_document_locked('credit_note_locked');--> statement-breakpoint
CREATE TRIGGER credit_note_items_locked BEFORE UPDATE OR DELETE ON credit_note_items
  FOR EACH ROW EXECUTE FUNCTION issued_document_locked('credit_note_locked');--> statement-breakpoint

-- One receipt for each payment of money. The database gives it its number.
CREATE OR REPLACE FUNCTION public.number_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p payments;
BEGIN
  SELECT * INTO p FROM payments WHERE id = NEW.payment_id AND workspace_id = NEW.workspace_id;
  IF p.id IS NULL THEN
    RAISE EXCEPTION 'payment_not_found';
  ELSIF p.amount_minor = 0 THEN
    RAISE EXCEPTION 'receipt_no_money';
  END IF;
  -- Two at once wait here, so the second finds the first one's receipt.
  PERFORM 1 FROM invoices WHERE id = p.invoice_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM receipts WHERE payment_id = p.id) THEN
    RAISE EXCEPTION 'receipt_exists';
  END IF;
  IF NEW.issue_on < p.received_on THEN
    RAISE EXCEPTION 'receipt_date';
  END IF;
  IF current_setting('role', true) = 'authenticated' THEN NEW.created_by := auth.uid(); END IF;
  NEW.invoice_id := p.invoice_id;
  NEW.financial_year := financial_year_of(NEW.issue_on);
  NEW.number := next_series_number(NEW.workspace_id, 'receipt', NEW.financial_year);
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER receipts_number BEFORE INSERT ON receipts
  FOR EACH ROW EXECUTE FUNCTION number_receipt();--> statement-breakpoint

-- A credit note is for one issued invoice and only for what is still unpaid on it. It takes the
-- invoice's client, currency and tax treatment, whatever was sent. The invoice is locked, so two
-- issued at once can't credit the same money twice.
CREATE OR REPLACE FUNCTION public.apply_credit_note() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v invoices;
  v_left bigint;
BEGIN
  SELECT * INTO v FROM invoices
    WHERE id = NEW.invoice_id AND workspace_id = NEW.workspace_id FOR UPDATE;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'invoice_not_found';
  ELSIF v.status = 'paid' THEN
    RAISE EXCEPTION 'credit_note_over';
  ELSIF v.status NOT IN ('issued', 'partially_paid') THEN
    RAISE EXCEPTION 'credit_note_not_issued';
  ELSIF NEW.issue_on < v.issue_on THEN
    RAISE EXCEPTION 'credit_note_date';
  END IF;
  NEW.reason := btrim(NEW.reason);
  IF NEW.reason IS NULL OR char_length(NEW.reason) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'credit_note_reason';
  END IF;
  IF LEAST(NEW.subtotal_minor, NEW.cgst_minor, NEW.sgst_minor, NEW.igst_minor) < 0
    OR abs(NEW.round_off_minor) >= 100
    OR NEW.total_minor <= 0
    OR NEW.total_minor <> NEW.subtotal_minor + NEW.cgst_minor + NEW.sgst_minor + NEW.igst_minor
      + NEW.round_off_minor THEN
    RAISE EXCEPTION 'credit_note_invalid';
  END IF;
  v_left := v.total_minor - v.amount_paid_minor - v.tds_minor - v.credited_minor - NEW.total_minor;
  IF v_left < 0 THEN
    RAISE EXCEPTION 'credit_note_over';
  END IF;
  IF current_setting('role', true) = 'authenticated' THEN NEW.created_by := auth.uid(); END IF;
  NEW.client_id := v.client_id;
  NEW.type := v.type;
  NEW.supplier_state_code := v.supplier_state_code;
  NEW.place_of_supply_code := v.place_of_supply_code;
  NEW.export_country := v.export_country;
  NEW.has_lut := v.has_lut;
  NEW.lut_arn := v.lut_arn;
  NEW.currency := v.currency;
  NEW.exchange_rate := v.exchange_rate;
  NEW.base_currency := v.base_currency;
  NEW.financial_year := financial_year_of(NEW.issue_on);
  NEW.number := next_series_number(NEW.workspace_id, 'credit_note', NEW.financial_year);
  UPDATE invoices SET
    credited_minor = v.credited_minor + NEW.total_minor,
    status = CASE WHEN v_left = 0 THEN 'paid'::invoice_status ELSE 'partially_paid'::invoice_status END
  WHERE id = v.id;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER credit_notes_apply BEFORE INSERT ON credit_notes
  FOR EACH ROW EXECUTE FUNCTION apply_credit_note();--> statement-breakpoint

-- Each part takes its words, SAC and rate from the invoice's line, keeps the line's tax in
-- proportion, and with earlier credit notes never takes more than the line holds.
CREATE OR REPLACE FUNCTION public.check_credit_note_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  l invoice_items;
  c record;
BEGIN
  SELECT it.* INTO l FROM credit_notes n JOIN invoice_items it ON it.invoice_id = n.invoice_id
    WHERE n.id = NEW.credit_note_id AND n.workspace_id = NEW.workspace_id AND it.id = NEW.invoice_item_id;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'credit_note_line';
  END IF;
  SELECT coalesce(sum(taxable_minor), 0) AS taxable, coalesce(sum(cgst_minor), 0) AS cgst,
    coalesce(sum(sgst_minor), 0) AS sgst, coalesce(sum(igst_minor), 0) AS igst
    INTO c FROM credit_note_items WHERE invoice_item_id = l.id;
  IF NEW.taxable_minor <= 0 OR LEAST(NEW.cgst_minor, NEW.sgst_minor, NEW.igst_minor) < 0
    OR NEW.amount_minor <> NEW.taxable_minor + NEW.cgst_minor + NEW.sgst_minor + NEW.igst_minor
    OR c.taxable + NEW.taxable_minor > l.taxable_minor
    OR c.cgst + NEW.cgst_minor > l.cgst_minor
    OR c.sgst + NEW.sgst_minor > l.sgst_minor
    OR c.igst + NEW.igst_minor > l.igst_minor THEN
    RAISE EXCEPTION 'credit_note_line';
  END IF;
  -- In proportion, allowing for paise rounded over several credit notes.
  IF abs(NEW.cgst_minor - NEW.taxable_minor::numeric * l.cgst_minor / l.taxable_minor) >= 100
    OR abs(NEW.sgst_minor - NEW.taxable_minor::numeric * l.sgst_minor / l.taxable_minor) >= 100
    OR abs(NEW.igst_minor - NEW.taxable_minor::numeric * l.igst_minor / l.taxable_minor) >= 100 THEN
    RAISE EXCEPTION 'credit_note_line';
  END IF;
  NEW.position := l.position;
  NEW.description := l.description;
  NEW.sac_code := l.sac_code;
  NEW.tax_rate_bp := l.tax_rate_bp;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER credit_note_items_check BEFORE INSERT ON credit_note_items
  FOR EACH ROW EXECUTE FUNCTION check_credit_note_item();--> statement-breakpoint

-- The parts make up the credit note. Checked when the transaction commits, so none can be added later.
CREATE OR REPLACE FUNCTION public.check_credit_note_total() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_note uuid := CASE TG_TABLE_NAME WHEN 'credit_notes' THEN (to_jsonb(NEW)->>'id')::uuid
    ELSE (to_jsonb(NEW)->>'credit_note_id')::uuid END;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM credit_notes n WHERE n.id = v_note
      AND (n.subtotal_minor, n.cgst_minor, n.sgst_minor, n.igst_minor) = (
        SELECT coalesce(sum(i.taxable_minor), 0), coalesce(sum(i.cgst_minor), 0),
          coalesce(sum(i.sgst_minor), 0), coalesce(sum(i.igst_minor), 0)
        FROM credit_note_items i WHERE i.credit_note_id = n.id)
  ) THEN
    RAISE EXCEPTION 'credit_note_invalid';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER credit_notes_total AFTER INSERT ON credit_notes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_credit_note_total();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER credit_note_items_total AFTER INSERT ON credit_note_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_credit_note_total();--> statement-breakpoint

-- ---- "I've paid" ----
ALTER TABLE payment_claims ADD CONSTRAINT payment_claims_values_check
  CHECK (amount_minor > 0 AND char_length(reference) <= 60);--> statement-breakpoint
ALTER TABLE payment_claims ADD CONSTRAINT payment_claims_decision_check
  CHECK ((status = 'open') = (decided_at IS NULL) AND (status = 'confirmed') = (payment_id IS NOT NULL));--> statement-breakpoint

-- The only way to make a claim: the pay page (service role, after the link was checked) or the
-- client's own portal contact. One open claim an invoice. It never touches what is paid.
CREATE OR REPLACE FUNCTION public.claim_payment(p_invoice uuid, p_amount bigint, p_paid_on date,
  p_method payment_method, p_reference text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v invoices;
  v_today date;
  v_service boolean := current_setting('role', true) IS NOT DISTINCT FROM 'service_role';
  v_id uuid := gen_random_uuid();
  v_reference text := NULLIF(btrim(p_reference), '');
BEGIN
  SELECT * INTO v FROM invoices WHERE id = p_invoice AND deleted_at IS NULL FOR UPDATE;
  IF v.id IS NULL OR v.status IN ('draft', 'cancelled')
    OR NOT (v_service OR is_client_contact_for(v.client_id)) THEN
    RAISE EXCEPTION 'invoice_not_found';
  ELSIF v.status = 'paid' THEN
    RAISE EXCEPTION 'claim_settled';
  ELSIF EXISTS (SELECT 1 FROM payment_claims WHERE invoice_id = v.id AND status = 'open') THEN
    RAISE EXCEPTION 'claim_open';
  ELSIF p_amount IS NULL OR p_amount <= 0
    OR p_amount > v.total_minor - v.amount_paid_minor - v.tds_minor - v.credited_minor THEN
    RAISE EXCEPTION 'claim_amount';
  ELSIF char_length(v_reference) > 60 THEN
    RAISE EXCEPTION 'claim_reference';
  END IF;
  SELECT (now() AT TIME ZONE w.time_zone)::date INTO v_today FROM workspaces w WHERE w.id = v.workspace_id;
  IF p_paid_on IS NULL OR p_paid_on > v_today OR p_paid_on < v_today - 365 THEN
    RAISE EXCEPTION 'claim_date';
  END IF;
  INSERT INTO payment_claims (id, workspace_id, invoice_id, amount_minor, currency, paid_on, method,
      reference, source, submitted_by)
    VALUES (v_id, v.workspace_id, v.id, p_amount, v.currency, p_paid_on, p_method, v_reference,
      CASE WHEN v_service THEN 'pay_link'::payment_claim_source ELSE 'portal'::payment_claim_source END,
      CASE WHEN v_service THEN NULL ELSE auth.uid() END);
  RETURN v_id;
END;
$$;--> statement-breakpoint

-- Decided once. What the client said never changes, and a confirmed claim points to its payment.
CREATE OR REPLACE FUNCTION public.guard_payment_claim() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  -- These go when the person's account is deleted.
  v_people text[] := ARRAY['submitted_by', 'decided_by'];
BEGIN
  IF to_jsonb(NEW) - v_people = to_jsonb(OLD) - v_people
    AND (NEW.submitted_by IS NULL OR NEW.submitted_by = OLD.submitted_by)
    AND (NEW.decided_by IS NULL OR NEW.decided_by = OLD.decided_by) THEN
    RETURN NEW;
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'claim_decided';
  END IF;
  IF to_jsonb(NEW) - ARRAY['status', 'payment_id', 'decided_by', 'decided_at']
    <> to_jsonb(OLD) - ARRAY['status', 'payment_id', 'decided_by', 'decided_at'] THEN
    RAISE EXCEPTION 'claim_locked';
  END IF;
  IF NEW.payment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM payments p WHERE p.id = NEW.payment_id AND p.invoice_id = OLD.invoice_id
  ) THEN
    RAISE EXCEPTION 'claim_locked';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER payment_claims_guard BEFORE UPDATE ON payment_claims
  FOR EACH ROW EXECUTE FUNCTION guard_payment_claim();--> statement-breakpoint

-- The only way to answer one: with the payment it became (same invoice, no other claim's), or with
-- none when the money isn't there.
CREATE OR REPLACE FUNCTION public.decide_payment_claim(p_claim uuid, p_payment uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c payment_claims;
BEGIN
  SELECT * INTO c FROM payment_claims WHERE id = p_claim FOR UPDATE;
  IF c.id IS NULL OR NOT has_permission(c.workspace_id, 'invoices.write') THEN
    RAISE EXCEPTION 'claim_not_found';
  ELSIF c.status <> 'open' THEN
    RAISE EXCEPTION 'claim_decided';
  ELSIF p_payment IS NOT NULL AND (
    NOT EXISTS (SELECT 1 FROM payments p WHERE p.id = p_payment AND p.invoice_id = c.invoice_id)
    OR EXISTS (SELECT 1 FROM payment_claims o WHERE o.payment_id = p_payment)
  ) THEN
    RAISE EXCEPTION 'payment_not_found';
  END IF;
  UPDATE payment_claims SET payment_id = p_payment, decided_by = auth.uid(), decided_at = now(),
    status = CASE WHEN p_payment IS NULL THEN 'dismissed'::payment_claim_status
      ELSE 'confirmed'::payment_claim_status END
  WHERE id = c.id;
END;
$$;--> statement-breakpoint

-- Nothing is left to confirm once an invoice is settled another way or cancelled. Checked when the
-- transaction commits, so a claim being confirmed is answered first.
CREATE OR REPLACE FUNCTION public.close_settled_claims() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE payment_claims SET status = 'dismissed', decided_at = now()
    WHERE invoice_id = NEW.id AND status = 'open';
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER invoices_close_claims AFTER UPDATE ON invoices
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status IN ('paid', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION close_settled_claims();--> statement-breakpoint

-- ---- The client portal ----
-- Beside portal_invoices(): what settles the contact's invoices (payments with their TDS and
-- receipt, credit notes), and their claim if one is waiting. And the agency's UPI ID, for its
-- clients' contacts only.
CREATE OR REPLACE FUNCTION public.portal_settlements() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'invoiceId', i.id, 'tdsMinor', i.tds_minor::text, 'creditedMinor', i.credited_minor::text,
    'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id,
        'amountMinor', p.amount_minor::text, 'tdsMinor', p.tds_minor::text, 'method', p.method,
        'receivedOn', p.received_on, 'receipt', r.number, 'receiptOn', r.issue_on)
        ORDER BY p.received_on, p.created_at), '[]'::jsonb)
      FROM payments p LEFT JOIN receipts r ON r.payment_id = p.id WHERE p.invoice_id = i.id),
    'creditNotes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'number', n.number,
        'issueOn', n.issue_on, 'reason', n.reason, 'subtotalMinor', n.subtotal_minor::text,
        'cgstMinor', n.cgst_minor::text, 'sgstMinor', n.sgst_minor::text,
        'igstMinor', n.igst_minor::text, 'roundOffMinor', n.round_off_minor::text,
        'totalMinor', n.total_minor::text,
        'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('position', x.position,
            'description', x.description, 'sacCode', x.sac_code, 'taxRateBp', x.tax_rate_bp,
            'taxableMinor', x.taxable_minor::text, 'cgstMinor', x.cgst_minor::text,
            'sgstMinor', x.sgst_minor::text, 'igstMinor', x.igst_minor::text,
            'amountMinor', x.amount_minor::text) ORDER BY x.position), '[]'::jsonb)
          FROM credit_note_items x WHERE x.credit_note_id = n.id))
        ORDER BY n.issue_on, n.number), '[]'::jsonb)
      FROM credit_notes n WHERE n.invoice_id = i.id),
    'claim', (SELECT jsonb_build_object('amountMinor', c.amount_minor::text, 'paidOn', c.paid_on,
        'createdAt', c.created_at)
      FROM payment_claims c WHERE c.invoice_id = i.id AND c.status = 'open')
  )), '[]'::jsonb)
  FROM invoices i
  WHERE i.deleted_at IS NULL AND i.status NOT IN ('draft', 'cancelled')
    AND is_client_contact_for(i.client_id);
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.portal_upi_id(p_workspace uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT w.upi_id FROM workspaces w
  WHERE w.id = p_workspace AND w.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM clients c WHERE c.workspace_id = w.id AND is_client_contact_for(c.id));
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION claim_payment(uuid, bigint, date, payment_method, text), portal_settlements(),
  portal_upi_id(uuid), decide_payment_claim(uuid, uuid) FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION decide_payment_claim(uuid, uuid) TO authenticated;--> statement-breakpoint
-- These run only from their triggers.
REVOKE ALL ON FUNCTION apply_payment(), add_tds_certificate(), number_receipt(), apply_credit_note(),
  check_credit_note_item(), check_credit_note_total(), guard_payment_claim(), close_settled_claims()
  FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION claim_payment(uuid, bigint, date, payment_method, text), portal_settlements(),
  portal_upi_id(uuid) TO authenticated, service_role;--> statement-breakpoint

-- ---- Who reads and writes ----
ALTER TABLE tds_certificates ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE tds_certificates FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE receipts FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE payment_claims ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE payment_claims FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE credit_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE credit_notes FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE credit_note_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE credit_note_items FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Supabase gives new tables every privilege by default. Certificates come from a payment, claims
-- from claim_payment(), and their answers from the functions above; receipts and credit notes are
-- added, never changed.
REVOKE ALL ON tds_certificates, receipts, payment_claims, credit_notes, credit_note_items
  FROM PUBLIC, anon, authenticated, service_role;--> statement-breakpoint
GRANT SELECT ON tds_certificates, payment_claims TO authenticated, service_role;--> statement-breakpoint
GRANT SELECT, INSERT ON receipts, credit_notes, credit_note_items TO authenticated, service_role;--> statement-breakpoint

-- Read: whoever may read the invoice. Write: whoever writes invoices.
CREATE POLICY tds_certificates_select ON tds_certificates FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'own'))
      AND EXISTS (SELECT 1 FROM invoices i WHERE i.id = invoice_id)));--> statement-breakpoint
CREATE POLICY receipts_select ON receipts FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'own'))
      AND EXISTS (SELECT 1 FROM invoices i WHERE i.id = invoice_id)));--> statement-breakpoint
CREATE POLICY receipts_insert ON receipts FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint
CREATE POLICY payment_claims_select ON payment_claims FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'own'))
      AND EXISTS (SELECT 1 FROM invoices i WHERE i.id = invoice_id)));--> statement-breakpoint
CREATE POLICY credit_notes_select ON credit_notes FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'own'))
      AND EXISTS (SELECT 1 FROM invoices i WHERE i.id = invoice_id)));--> statement-breakpoint
CREATE POLICY credit_notes_insert ON credit_notes FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint
CREATE POLICY credit_note_items_select ON credit_note_items FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'own'))
      AND EXISTS (SELECT 1 FROM credit_notes n WHERE n.id = credit_note_id)));--> statement-breakpoint
CREATE POLICY credit_note_items_insert ON credit_note_items FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));
