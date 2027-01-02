-- Automations (M18): events written with the change itself, who changes settings, and who sees a
-- step that waits. Members never write events or runs: a made-up event could start a project or
-- email a client, so they come from these triggers and from the service role only.

CREATE OR REPLACE FUNCTION public.emit_event(p_workspace uuid, p_kind text, p_type text, p_id uuid,
  p_payload jsonb DEFAULT '{}'::jsonb, p_key text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO events (workspace_id, kind, subject_type, subject_id, payload, dedupe_key)
  VALUES (p_workspace, p_kind, p_type, p_id, p_payload, p_key)
  ON CONFLICT DO NOTHING;
$$;--> statement-breakpoint

-- ---- Beside each change. Example records never start anything. ----
CREATE OR REPLACE FUNCTION public.proposal_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM emit_event(NEW.workspace_id, 'proposal.' || NEW.status::text, 'proposal', NEW.id);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER proposals_events AFTER UPDATE OF status ON proposals FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('viewed', 'signed') AND NOT NEW.is_example)
  EXECUTE FUNCTION proposal_events();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.project_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM emit_event(NEW.workspace_id, 'project.started', 'project', NEW.id);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER projects_events AFTER INSERT ON projects FOR EACH ROW
  WHEN (NOT NEW.is_example) EXECUTE FUNCTION project_events();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.checklist_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- One person ticking at a time per phase, so two last items ticked together still finish it.
  PERFORM 1 FROM phases WHERE id = NEW.phase_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM checklist_items WHERE phase_id = NEW.phase_id AND done_at IS NULL) THEN
    PERFORM emit_event(NEW.workspace_id, 'checklist.finished', 'phase', NEW.phase_id);
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER checklist_items_events AFTER UPDATE OF done_at ON checklist_items FOR EACH ROW
  WHEN (OLD.done_at IS NULL AND NEW.done_at IS NOT NULL AND NOT NEW.is_example)
  EXECUTE FUNCTION checklist_events();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.gate_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM emit_event(NEW.workspace_id,
    CASE WHEN NEW.status = 'waiting' THEN 'gate.requested' ELSE 'gate.approved' END, 'gate', NEW.id);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER gates_events AFTER UPDATE OF status ON gates FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('waiting', 'approved') AND NOT NEW.is_example)
  EXECUTE FUNCTION gate_events();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.payment_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM invoices WHERE id = NEW.invoice_id AND is_example) THEN
    PERFORM emit_event(NEW.workspace_id, 'payment.recorded', 'payment', NEW.id,
      jsonb_build_object('invoiceId', NEW.invoice_id));
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER payments_events AFTER INSERT ON payments
  FOR EACH ROW EXECUTE FUNCTION payment_events();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.invoice_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM emit_event(NEW.workspace_id, 'invoice.paid', 'invoice', NEW.id);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER invoices_events AFTER UPDATE OF status ON invoices FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'paid' AND NOT NEW.is_example)
  EXECUTE FUNCTION invoice_events();--> statement-breakpoint

REVOKE ALL ON FUNCTION emit_event(uuid, text, text, uuid, jsonb, text), proposal_events(), project_events(),
  checklist_events(), gate_events(), payment_events(), invoice_events()
  FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION emit_event(uuid, text, text, uuid, jsonb, text) TO service_role;--> statement-breakpoint

-- Workspaces with events to run now, for the job to work through one at a time. Ids only.
CREATE OR REPLACE FUNCTION public.workspaces_with_events(p_now timestamptz)
RETURNS TABLE (workspace_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT e.workspace_id FROM events e JOIN workspaces w ON w.id = e.workspace_id
  WHERE e.processed_at IS NULL AND (e.attempts = 0 OR e.next_attempt_at <= p_now) AND w.deleted_at IS NULL;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION workspaces_with_events(timestamptz) FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION workspaces_with_events(timestamptz) TO service_role;--> statement-breakpoint

-- A run belongs to its event's workspace, and its project does too.
CREATE OR REPLACE FUNCTION public.check_automation_run() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM events WHERE id = NEW.event_id AND workspace_id = NEW.workspace_id)
    OR (NEW.project_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM projects WHERE id = NEW.project_id AND workspace_id = NEW.workspace_id)) THEN
    RAISE EXCEPTION 'project_mismatch';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION check_automation_run() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
CREATE TRIGGER automation_runs_check BEFORE INSERT OR UPDATE OF workspace_id, event_id, project_id ON automation_runs
  FOR EACH ROW EXECUTE FUNCTION check_automation_run();--> statement-breakpoint

-- ---- Who reads and writes ----
ALTER TABLE events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE events FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE automation_settings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE automation_settings FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE automation_runs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE automation_runs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON events, automation_settings, automation_runs FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT SELECT ON events, automation_settings, automation_runs TO authenticated;--> statement-breakpoint
GRANT INSERT, UPDATE ON automation_settings TO authenticated;--> statement-breakpoint
GRANT ALL ON events, automation_settings, automation_runs TO service_role;--> statement-breakpoint

-- Events are the machinery: only for the export of whoever manages the workspace.
CREATE POLICY events_select ON events FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('workspace.manage')));--> statement-breakpoint

-- Everyone may read the settings (a record says what happens next); owners and admins change them.
CREATE POLICY automation_settings_select ON automation_settings FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT my_workspaces()));--> statement-breakpoint
CREATE POLICY automation_settings_insert ON automation_settings FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('workspace.manage')) AND changed_by = (SELECT auth.uid()));--> statement-breakpoint
CREATE POLICY automation_settings_update ON automation_settings FOR UPDATE TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('workspace.manage')))
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('workspace.manage')) AND changed_by = (SELECT auth.uid()));--> statement-breakpoint

-- A step shows only to people who could do it by hand: the permission it needs, on its project
-- for "own" scopes. Deciding it goes through the app's approve function (service role).
CREATE POLICY automation_runs_select ON automation_runs FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('workspace.manage'))
    OR (workspace_id IN (SELECT my_workspaces()) AND can_project(workspace_id, project_id, needs)));
