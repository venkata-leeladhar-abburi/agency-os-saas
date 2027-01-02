-- What the database itself keeps true, whoever asks: records point only at records of their own
-- workspace, signatures and payments decide what is signed and paid, owners decide who owns, and
-- each role reaches exactly the tables and functions listed here.

-- ---- Records stay in their workspace ----
-- Arguments come in pairs: a column, and the table it points at. 'memberships' means the column
-- holds a person, who has to be an active member. Every new table with a reference to another
-- workspace record gets this trigger (test/record-guards.test.ts checks that it has one).
CREATE OR REPLACE FUNCTION public.same_workspace() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := '{}'::jsonb;
  v_id uuid;
  v_ok boolean;
  i integer := 0;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
    IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
      RAISE EXCEPTION 'workspace_fixed';
    END IF;
  END IF;
  WHILE i < TG_NARGS LOOP
    v_id := (v_new ->> TG_ARGV[i])::uuid;
    IF v_id IS NOT NULL AND v_id IS DISTINCT FROM (v_old ->> TG_ARGV[i])::uuid THEN
      IF TG_ARGV[i + 1] = 'memberships' THEN
        SELECT EXISTS (SELECT 1 FROM memberships
          WHERE user_id = v_id AND workspace_id = NEW.workspace_id AND status = 'active') INTO v_ok;
      ELSE
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id = $1 AND workspace_id = $2)', TG_ARGV[i + 1])
          INTO v_ok USING v_id, NEW.workspace_id;
      END IF;
      IF NOT v_ok THEN
        RAISE EXCEPTION 'workspace_mismatch' USING DETAIL = TG_TABLE_NAME || '.' || TG_ARGV[i];
      END IF;
    END IF;
    i := i + 2;
  END LOOP;
  RETURN NEW;
END;
$$;--> statement-breakpoint

DO $$
DECLARE
  r record;
  v_args text;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, cl.relname,
      string_agg(format('%L, %L', a.attname, ref.relname), ', ' ORDER BY a.attname) AS args
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_class ref ON ref.oid = c.confrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'workspace_id')
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'workspace_id')
    GROUP BY 1, 2
  LOOP
    v_args := r.args || CASE r.relname WHEN 'leads' THEN ', ''owner_id'', ''memberships''' ELSE '' END;
    EXECUTE format('CREATE TRIGGER workspace_refs BEFORE INSERT OR UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION same_workspace(%s)',
      r.tbl, v_args);
  END LOOP;
END;
$$;--> statement-breakpoint

-- ---- Who decides what ----
-- The triggers below run as the caller, so current_user tells a member's own statement
-- ('authenticated') from a SECURITY DEFINER function or a job acting after its own checks.

-- A workspace's plan follows its subscription.
CREATE OR REPLACE FUNCTION public.guard_workspace() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated')
    AND (NEW.id, NEW.plan, NEW.created_by) IS DISTINCT FROM (OLD.id, OLD.plan, OLD.created_by) THEN
    RAISE EXCEPTION 'no_access';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER workspaces_guard BEFORE UPDATE ON workspaces FOR EACH ROW EXECUTE FUNCTION guard_workspace();--> statement-breakpoint

-- People join by accepting an invitation, and only an owner makes, changes or removes an owner.
-- Anyone may leave.
CREATE OR REPLACE FUNCTION public.guard_membership() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'no_access';
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.role = 'owner' AND OLD.user_id IS DISTINCT FROM auth.uid()
      AND my_role(OLD.workspace_id) IS DISTINCT FROM 'owner' THEN
      RAISE EXCEPTION 'owner_only';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.id, NEW.workspace_id, NEW.user_id) IS DISTINCT FROM (OLD.id, OLD.workspace_id, OLD.user_id) THEN
    RAISE EXCEPTION 'no_access';
  ELSIF 'owner' IN (OLD.role, NEW.role) AND (NEW.role, NEW.status) IS DISTINCT FROM (OLD.role, OLD.status)
    AND my_role(OLD.workspace_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'owner_only';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER memberships_guard BEFORE INSERT OR UPDATE OR DELETE ON memberships
  FOR EACH ROW EXECUTE FUNCTION guard_membership();--> statement-breakpoint

-- An invitation is never for an owner, and once sent it can only be cancelled; accepting it goes
-- through accept_invitation().
CREATE OR REPLACE FUNCTION public.guard_invitation() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'owner' OR NEW.accepted_at IS NOT NULL OR NEW.accepted_by IS NOT NULL THEN
      RAISE EXCEPTION 'owner_only';
    END IF;
  ELSIF to_jsonb(NEW) - 'revoked_at' - 'updated_at' IS DISTINCT FROM to_jsonb(OLD) - 'revoked_at' - 'updated_at'
    OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'no_access';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER invitations_guard BEFORE INSERT OR UPDATE ON invitations
  FOR EACH ROW EXECUTE FUNCTION guard_invitation();--> statement-breakpoint

-- Members write and send proposals. Opening, signing and declining are the client's, recorded by
-- the public link, and a signed proposal stays as it was signed.
CREATE OR REPLACE FUNCTION public.guard_proposal_evidence() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'proposal_locked'; END IF;
    RETURN OLD;
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.decided_at IS NOT NULL OR NEW.view_count <> 0 THEN
      RAISE EXCEPTION 'proposal_locked';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('viewed', 'signed', 'declined'))
    OR (NEW.decided_at, NEW.decline_reason, NEW.first_viewed_at, NEW.last_viewed_at, NEW.view_count)
      IS DISTINCT FROM (OLD.decided_at, OLD.decline_reason, OLD.first_viewed_at, OLD.last_viewed_at, OLD.view_count)
    OR (OLD.status = 'signed' AND (NEW.title, NEW.client_id, NEW.lead_id, NEW.sent_to, NEW.sent_at, NEW.sent_by)
      IS DISTINCT FROM (OLD.title, OLD.client_id, OLD.lead_id, OLD.sent_to, OLD.sent_at, OLD.sent_by)) THEN
    RAISE EXCEPTION 'proposal_locked';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER proposals_evidence BEFORE INSERT OR UPDATE OR DELETE ON proposals
  FOR EACH ROW EXECUTE FUNCTION guard_proposal_evidence();--> statement-breakpoint

-- An invoice starts as a draft. Members issue it and may cancel it; what was paid, and whether it
-- is paid, follow its payments (apply_payment).
CREATE OR REPLACE FUNCTION public.guard_invoice_paid() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.amount_paid_minor <> 0 OR NEW.number IS NOT NULL THEN
      RAISE EXCEPTION 'invoice_locked';
    END IF;
  ELSIF NEW.amount_paid_minor IS DISTINCT FROM OLD.amount_paid_minor THEN
    RAISE EXCEPTION 'invoice_locked';
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'draft' AND NEW.status = 'issued')
    OR (OLD.status IN ('draft', 'issued') AND NEW.status = 'cancelled' AND OLD.amount_paid_minor = 0)
  ) THEN
    RAISE EXCEPTION 'invoice_locked';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER invoices_paid BEFORE INSERT OR UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION guard_invoice_paid();--> statement-breakpoint

-- As in 0031, and a quote that has left draft never goes back to it.
CREATE OR REPLACE FUNCTION public.guard_quote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND (NEW.status = 'draft' OR (
    NEW.currency, NEW.discount_minor, NEW.total_minor, NEW.place_of_supply_code, NEW.has_lut, NEW.round_off,
    NEW.payment_schedule
  ) IS DISTINCT FROM (
    OLD.currency, OLD.discount_minor, OLD.total_minor, OLD.place_of_supply_code, OLD.has_lut, OLD.round_off,
    OLD.payment_schedule
  )) THEN
    RAISE EXCEPTION 'quote_locked';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

-- ---- A project's client and workspace, for its members and its client's contacts ----
CREATE OR REPLACE FUNCTION public.project_client(p_project uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT client_id FROM projects WHERE id = p_project AND deleted_at IS NULL
    AND (current_setting('role', true) = 'service_role' OR is_member(workspace_id) OR is_client_contact_for(client_id));
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.project_workspace(p_project uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT workspace_id FROM projects WHERE id = p_project AND deleted_at IS NULL
    AND (current_setting('role', true) = 'service_role' OR is_member(workspace_id) OR is_client_contact_for(client_id));
$$;--> statement-breakpoint

-- ---- Who reaches which table ----
-- Hosted databases give new tables and functions to every role by default, so each grant is listed
-- again here, and the defaults are off for what comes next: a new table or function needs its own.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON checklist_items, client_contacts, clients, daily_updates, enquiry_forms,
  gates, invitations, invoice_items, invoices, knowledge_folders, knowledge_item_clients, knowledge_items, leads,
  memberships, notification_preferences, phase_templates, phases, pipeline_stages, profiles, project_members,
  projects, proposals, quote_items, quotes, saved_views, tasks, workspaces TO authenticated;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON comments TO authenticated;--> statement-breakpoint
GRANT UPDATE (body, edited_at) ON comments TO authenticated;--> statement-breakpoint
GRANT SELECT, DELETE ON notifications TO authenticated;--> statement-breakpoint
GRANT UPDATE (read_at) ON notifications TO authenticated;--> statement-breakpoint
GRANT SELECT, INSERT ON activities, audit_log, billing_items, messages, payments TO authenticated;--> statement-breakpoint
GRANT UPDATE (invoice_id) ON billing_items TO authenticated;--> statement-breakpoint
GRANT SELECT ON reminders, role_permissions, signatures, subscriptions TO authenticated;--> statement-breakpoint

-- Payments and signatures are written once, by jobs too.
REVOKE ALL ON payments, signatures FROM service_role;--> statement-breakpoint
GRANT SELECT, INSERT ON payments, signatures TO service_role;--> statement-breakpoint

-- ---- Who runs which function ----
DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END;
$$;--> statement-breakpoint
-- The public links: each gives a workspace id for a secret token or a form's address.
GRANT EXECUTE ON FUNCTION enquiry_form_workspace(text), invoice_link_workspace(text), proposal_link_workspace(text)
  TO anon, authenticated;--> statement-breakpoint
-- Signed-in people. Each of these checks the caller itself.
GRANT EXECUTE ON FUNCTION
  accept_invitation(text), can_invoice(uuid, uuid, text), can_project(uuid, uuid, text),
  can_read_client(uuid, uuid), can_read_messages(uuid, uuid), can_see_task(uuid, uuid, uuid),
  claim_portal_access(), create_workspace(uuid, text, text, text, text, text, text, text),
  decide_gate_as_client(uuid, boolean, text), decide_gate_internal(uuid, boolean, text),
  has_permission(uuid, text), is_client_contact_for(uuid), is_member(uuid), is_my_contact_on(uuid, uuid),
  lock_quote_for_project(uuid), my_role(uuid), my_workspaces(), owns_client(uuid), owns_project(uuid),
  permission_scope(uuid, text), permitted_workspaces(text, permission_scope), portal_clients(),
  portal_invoices(), portal_knowledge(uuid), portal_projects(), portal_workspace(uuid), project_client(uuid),
  project_messages(uuid), project_of_phase(uuid), project_workspace(uuid), quote_client(uuid),
  remove_example_data(uuid), request_gate(uuid, text), shares_workspace_with(uuid), skip_phase(uuid, boolean),
  take_document_number(uuid, document_kind, text), team_overview(uuid), update_my_contact(uuid, text, text, text),
  workspace_member_emails(uuid) TO authenticated;
