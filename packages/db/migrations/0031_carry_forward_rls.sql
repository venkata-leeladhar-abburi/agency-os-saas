-- Carry everything forward (M17, D-079): a project starts from its quote and gets a billing plan,
-- the parts that add up to that quote. What can't change, what has to match, and who sees it.

-- ---- Quotes: the payment schedule is fixed with the rest once a quote leaves draft ----
-- As in 0009, with payment_schedule.
CREATE OR REPLACE FUNCTION public.guard_quote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
    NEW.currency, NEW.discount_minor, NEW.total_minor, NEW.place_of_supply_code, NEW.has_lut, NEW.round_off,
    NEW.payment_schedule
  ) IS DISTINCT FROM (
    OLD.currency, OLD.discount_minor, OLD.total_minor, OLD.place_of_supply_code, OLD.has_lut, OLD.round_off,
    OLD.payment_schedule
  ) THEN
    RAISE EXCEPTION 'quote_locked';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

-- ---- Projects: the quote one starts from ----
-- Same workspace and client, not declined, and signed when it went out as a proposal. It can't be
-- swapped afterwards; it only goes when the quote itself is deleted.
CREATE OR REPLACE FUNCTION public.check_project_quote() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  q quotes;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.quote_id IS NOT NULL AND NEW.quote_id IS DISTINCT FROM OLD.quote_id
      AND EXISTS (SELECT 1 FROM quotes WHERE id = OLD.quote_id) THEN
      RAISE EXCEPTION 'project_quote_fixed';
    END IF;
  END IF;
  IF NEW.quote_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO q FROM quotes WHERE id = NEW.quote_id;
  IF q.id IS NULL OR q.workspace_id <> NEW.workspace_id OR q.client_id IS DISTINCT FROM NEW.client_id THEN
    RAISE EXCEPTION 'project_mismatch';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.quote_id IS NOT NULL THEN
      RETURN NEW;
    END IF;
  END IF;
  IF q.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'quote_not_found';
  ELSIF q.status = 'declined' THEN
    RAISE EXCEPTION 'quote_declined';
  ELSIF EXISTS (SELECT 1 FROM proposals WHERE quote_id = q.id AND deleted_at IS NULL)
    AND NOT EXISTS (
      SELECT 1 FROM proposals WHERE quote_id = q.id AND deleted_at IS NULL AND status = 'signed') THEN
    RAISE EXCEPTION 'proposal_not_signed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER projects_quote_check BEFORE INSERT OR UPDATE OF quote_id, client_id, workspace_id ON projects
  FOR EACH ROW EXECUTE FUNCTION check_project_quote();--> statement-breakpoint

-- Starting the work agrees the quote. It leaves draft for good, so its lines and total can't drift
-- away from the project's billing plan.
CREATE OR REPLACE FUNCTION public.accept_project_quote() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE quotes SET status = 'accepted'
    WHERE id = NEW.quote_id AND status IN ('draft', 'sent', 'expired');
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER projects_quote_accept AFTER INSERT OR UPDATE OF quote_id ON projects
  FOR EACH ROW WHEN (NEW.quote_id IS NOT NULL) EXECUTE FUNCTION accept_project_quote();--> statement-breakpoint

-- Holds a quote still while a project is started from it. Project leads read quotes but don't
-- write them, and Postgres only lets writers lock a row, so the lock is taken here.
CREATE OR REPLACE FUNCTION public.lock_quote_for_project(p_quote uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_workspace uuid;
BEGIN
  SELECT workspace_id INTO v_workspace FROM quotes WHERE id = p_quote;
  -- In a SECURITY DEFINER function current_user is the owner; the caller's role is in 'role'.
  IF v_workspace IS NULL OR (current_setting('role', true) IS DISTINCT FROM 'service_role'
    AND NOT has_permission(v_workspace, 'sales_docs.read')) THEN
    RAISE EXCEPTION 'quote_not_found';
  ELSIF current_setting('role', true) IS DISTINCT FROM 'service_role'
    AND NOT has_permission(v_workspace, 'projects.write') THEN
    RAISE EXCEPTION 'no_access';
  END IF;
  PERFORM 1 FROM quotes WHERE id = p_quote FOR UPDATE;
END;
$$;--> statement-breakpoint

-- The client a quote is for, by name, for whoever may read the quote: a project lead can start a
-- client's first project before they're on any of that client's projects.
CREATE OR REPLACE FUNCTION public.quote_client(p_quote uuid) RETURNS TABLE (id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.name FROM quotes q
  JOIN clients c ON c.id = q.client_id AND c.deleted_at IS NULL
  WHERE q.id = p_quote AND q.deleted_at IS NULL
    AND (current_setting('role', true) = 'service_role' OR has_permission(q.workspace_id, 'sales_docs.read'));
$$;--> statement-breakpoint

-- ---- The billing plan ----
ALTER TABLE billing_items ADD CONSTRAINT billing_items_label_check
  CHECK (char_length(btrim(label)) BETWEEN 1 AND 60);--> statement-breakpoint
ALTER TABLE billing_items ADD CONSTRAINT billing_items_percent_check
  CHECK (percent_bp BETWEEN 1 AND 10000);--> statement-breakpoint
ALTER TABLE billing_items ADD CONSTRAINT billing_items_amount_check
  CHECK (amount_minor > 0);--> statement-breakpoint
ALTER TABLE billing_items ADD CONSTRAINT billing_items_due_check
  CHECK ((due_kind = 'phase') = (phase_name IS NOT NULL) AND (due_kind = 'date') = (due_on IS NOT NULL)
    AND (phase_id IS NULL OR due_kind = 'phase'));--> statement-breakpoint

-- What was agreed never changes: only the invoice a part was billed with does, and only while no
-- live invoice bills it (none yet, its draft deleted, or its invoice cancelled). The phase goes
-- when the phase itself is deleted. Everything a part points to is in its workspace and project.
CREATE OR REPLACE FUNCTION public.guard_billing_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM projects p JOIN quotes q ON q.id = p.quote_id
      WHERE p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id
        AND q.id = NEW.quote_id AND q.workspace_id = NEW.workspace_id AND q.currency = NEW.currency
    ) THEN
      RAISE EXCEPTION 'project_mismatch';
    END IF;
    IF NEW.phase_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM phases ph
      WHERE ph.id = NEW.phase_id AND ph.project_id = NEW.project_id AND ph.workspace_id = NEW.workspace_id
    ) THEN
      RAISE EXCEPTION 'project_mismatch';
    END IF;
  ELSE
    IF (NEW.id, NEW.workspace_id, NEW.project_id, NEW.quote_id, NEW.position, NEW.label, NEW.percent_bp,
      NEW.due_kind, NEW.phase_name, NEW.due_on, NEW.currency, NEW.amount_minor, NEW.lines, NEW.is_example,
      NEW.created_at
    ) IS DISTINCT FROM (
      OLD.id, OLD.workspace_id, OLD.project_id, OLD.quote_id, OLD.position, OLD.label, OLD.percent_bp,
      OLD.due_kind, OLD.phase_name, OLD.due_on, OLD.currency, OLD.amount_minor, OLD.lines, OLD.is_example,
      OLD.created_at
    ) THEN
      RAISE EXCEPTION 'billing_item_locked';
    END IF;
    IF NEW.phase_id IS DISTINCT FROM OLD.phase_id AND (
      NEW.phase_id IS NOT NULL OR EXISTS (SELECT 1 FROM phases WHERE id = OLD.phase_id)
    ) THEN
      RAISE EXCEPTION 'billing_item_locked';
    END IF;
    IF NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id THEN
      RETURN NEW;
    END IF;
    IF OLD.invoice_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM invoices WHERE id = OLD.invoice_id AND status <> 'cancelled'
    ) THEN
      RAISE EXCEPTION 'billing_item_billed';
    END IF;
  END IF;
  IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM invoices i JOIN projects p ON p.id = NEW.project_id
    WHERE i.id = NEW.invoice_id AND i.workspace_id = NEW.workspace_id AND i.status = 'draft'
      AND i.project_id = p.id AND i.client_id = p.client_id AND i.quote_id = NEW.quote_id
      AND i.currency = NEW.currency
  ) THEN
    RAISE EXCEPTION 'project_mismatch';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER billing_items_guard BEFORE INSERT OR UPDATE ON billing_items
  FOR EACH ROW EXECUTE FUNCTION guard_billing_item();--> statement-breakpoint
CREATE TRIGGER billing_items_updated_at BEFORE UPDATE ON billing_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- The parts make up the quote, to the paisa. Checked when the transaction commits, once every part
-- is in. A deleted project takes its plan with it, so there is nothing left to add up.
CREATE OR REPLACE FUNCTION public.check_billing_total() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_project uuid := COALESCE(NEW.project_id, OLD.project_id);
  v_total bigint;
BEGIN
  SELECT q.total_minor INTO v_total FROM projects p JOIN quotes q ON q.id = p.quote_id
    WHERE p.id = v_project;
  IF FOUND AND v_total <> (
    SELECT COALESCE(sum(b.amount_minor), 0) FROM billing_items b WHERE b.project_id = v_project
  ) THEN
    RAISE EXCEPTION 'billing_total_mismatch';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER billing_items_total AFTER INSERT OR DELETE ON billing_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_billing_total();--> statement-breakpoint

-- ---- Invoices: the phase one bills, and the part of a plan ----
-- As in 0015. The project, quote and phase of an issued invoice can't be changed to others; they
-- still go when the record itself is deleted.
CREATE OR REPLACE FUNCTION public.guard_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'invoice_locked'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' AND (
    NEW.client_id, NEW.number, NEW.financial_year, NEW.type, NEW.currency, NEW.exchange_rate,
    NEW.supplier_state_code, NEW.place_of_supply_code, NEW.export_country, NEW.has_lut, NEW.lut_arn,
    NEW.issue_on, NEW.due_on, NEW.subtotal_minor, NEW.cgst_minor, NEW.sgst_minor, NEW.igst_minor,
    NEW.round_off_minor, NEW.total_minor, NEW.workspace_id
  ) IS DISTINCT FROM (
    OLD.client_id, OLD.number, OLD.financial_year, OLD.type, OLD.currency, OLD.exchange_rate,
    OLD.supplier_state_code, OLD.place_of_supply_code, OLD.export_country, OLD.has_lut, OLD.lut_arn,
    OLD.issue_on, OLD.due_on, OLD.subtotal_minor, OLD.cgst_minor, OLD.sgst_minor, OLD.igst_minor,
    OLD.round_off_minor, OLD.total_minor, OLD.workspace_id
  ) THEN
    RAISE EXCEPTION 'invoice_locked';
  END IF;
  IF OLD.status <> 'draft' AND (
    (NEW.project_id IS NOT NULL AND NEW.project_id IS DISTINCT FROM OLD.project_id)
    OR (NEW.quote_id IS NOT NULL AND NEW.quote_id IS DISTINCT FROM OLD.quote_id)
    OR (NEW.phase_id IS NOT NULL AND NEW.phase_id IS DISTINCT FROM OLD.phase_id)
  ) THEN
    RAISE EXCEPTION 'invoice_locked';
  END IF;
  IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'invoice_locked';
  END IF;
  -- Issuing gives a number; nothing else does, and a number is never taken away.
  IF NEW.status <> 'draft' AND NEW.number IS NULL THEN
    RAISE EXCEPTION 'invoice_number_required';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

-- An invoice's phase is a phase of its project. One that bills a part of a plan keeps its client,
-- currency, project and quote. (Deleting a project empties project_id before phase_id, so a phase
-- without a project is only refused when the phase is being set.)
CREATE OR REPLACE FUNCTION public.check_invoice_links() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_check boolean := NEW.phase_id IS NOT NULL;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_check := v_check AND (NEW.phase_id IS DISTINCT FROM OLD.phase_id
      OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
      OR (NEW.project_id IS NOT NULL AND NEW.project_id IS DISTINCT FROM OLD.project_id));
    IF (NEW.client_id IS DISTINCT FROM OLD.client_id
        OR NEW.currency IS DISTINCT FROM OLD.currency
        OR (NEW.project_id IS NOT NULL AND NEW.project_id IS DISTINCT FROM OLD.project_id)
        OR (NEW.quote_id IS NOT NULL AND NEW.quote_id IS DISTINCT FROM OLD.quote_id))
      AND EXISTS (SELECT 1 FROM billing_items WHERE invoice_id = NEW.id) THEN
      RAISE EXCEPTION 'invoice_lines_fixed';
    END IF;
  END IF;
  IF v_check AND NOT EXISTS (
    SELECT 1 FROM phases ph
    WHERE ph.id = NEW.phase_id AND ph.project_id = NEW.project_id AND ph.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'project_mismatch';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER invoices_links BEFORE INSERT OR UPDATE OF client_id, currency, project_id, quote_id, phase_id, workspace_id
  ON invoices FOR EACH ROW EXECUTE FUNCTION check_invoice_links();--> statement-breakpoint

-- ---- Who reads and writes the billing plan ----
ALTER TABLE billing_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE billing_items FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Supabase gives new tables every privilege by default. Members add a plan with its project and
-- link its invoices, nothing else; it is deleted only with the project.
REVOKE ALL ON billing_items FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT SELECT, INSERT ON billing_items TO authenticated;--> statement-breakpoint
GRANT UPDATE (invoice_id) ON billing_items TO authenticated;--> statement-breakpoint
GRANT ALL ON billing_items TO service_role;--> statement-breakpoint
REVOKE ALL ON FUNCTION lock_quote_for_project(uuid), quote_client(uuid) FROM PUBLIC, anon;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION lock_quote_for_project(uuid), quote_client(uuid) TO authenticated, service_role;--> statement-breakpoint

-- Read: whoever may read the project's invoices.
CREATE POLICY billing_items_select ON billing_items FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'own')) AND owns_project(project_id)));--> statement-breakpoint
-- Added: with the project, by whoever may write it.
CREATE POLICY billing_items_insert ON billing_items FOR INSERT TO authenticated
  WITH CHECK (invoice_id IS NULL AND (
    workspace_id IN (SELECT permitted_workspaces('projects.write', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('projects.write', 'own')) AND owns_project(project_id))));--> statement-breakpoint
-- Billed: whoever writes invoices.
CREATE POLICY billing_items_update ON billing_items FOR UPDATE TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.write')))
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));