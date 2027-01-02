-- Retainers (M19): what can't change once agreed or billed, one invoice a period, who reads and
-- writes them, and the client's plan in the portal. The billing days themselves are worked out in
-- packages/core/src/retainers.ts.

-- ---- The retainer ----
ALTER TABLE retainers ADD CONSTRAINT retainers_name_check
  CHECK (char_length(btrim(name)) BETWEEN 1 AND 80);--> statement-breakpoint
ALTER TABLE retainers ADD CONSTRAINT retainers_billing_day_check
  CHECK (billing_day BETWEEN 1 AND 31);--> statement-breakpoint
ALTER TABLE retainers ADD CONSTRAINT retainers_dates_check
  CHECK (ends_on IS NULL OR ends_on >= starts_on);--> statement-breakpoint
ALTER TABLE retainers ADD CONSTRAINT retainers_pauses_check
  CHECK (jsonb_typeof(pauses) = 'array');--> statement-breakpoint

-- The first day of the last period a live invoice bills; null when there is none.
CREATE OR REPLACE FUNCTION public.retainer_billed_to(p_retainer uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT max(p.starts_on) FROM retainer_periods p JOIN invoices i ON i.id = p.invoice_id
  WHERE p.retainer_id = p_retainer AND i.status <> 'cancelled';
$$;--> statement-breakpoint

-- Its client, currency and billing days are fixed from the start. A pause that is over stays on
-- record, so what it skipped is never billed later. It can't end before a period already billed.
CREATE OR REPLACE FUNCTION public.guard_retainer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Kept once anything was invoiced. (Deleting the whole workspace takes it along.)
    IF EXISTS (SELECT 1 FROM retainer_periods WHERE retainer_id = OLD.id AND invoice_id IS NOT NULL)
      AND EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.workspace_id) THEN
      RAISE EXCEPTION 'retainer_billed';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM clients c
      WHERE c.id = NEW.client_id AND c.workspace_id = NEW.workspace_id AND c.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'client_not_found';
    END IF;
  ELSE
    IF (NEW.id, NEW.workspace_id, NEW.client_id, NEW.currency, NEW.billing_day, NEW.every, NEW.timing,
      NEW.first_part, NEW.starts_on, NEW.is_example, NEW.created_at
    ) IS DISTINCT FROM (
      OLD.id, OLD.workspace_id, OLD.client_id, OLD.currency, OLD.billing_day, OLD.every, OLD.timing,
      OLD.first_part, OLD.starts_on, OLD.is_example, OLD.created_at
    ) THEN
      RAISE EXCEPTION 'retainer_locked';
    END IF;
    IF NOT NEW.pauses @> OLD.pauses OR jsonb_array_length(NEW.pauses) < jsonb_array_length(OLD.pauses) THEN
      RAISE EXCEPTION 'retainer_locked';
    END IF;
    IF OLD.paused_on IS NOT NULL AND NEW.paused_on IS DISTINCT FROM OLD.paused_on AND (
      NEW.paused_on IS NOT NULL OR NEW.pauses -> -1 ->> 'from' IS DISTINCT FROM OLD.paused_on::text
      OR jsonb_array_length(NEW.pauses) <> jsonb_array_length(OLD.pauses) + 1
    ) THEN
      RAISE EXCEPTION 'retainer_locked';
    END IF;
    IF NEW.ends_on IS DISTINCT FROM OLD.ends_on AND NEW.ends_on < retainer_billed_to(NEW.id) THEN
      RAISE EXCEPTION 'retainer_end_billed';
    END IF;
    IF NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p
    WHERE p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id AND p.client_id = NEW.client_id) THEN
    RAISE EXCEPTION 'project_mismatch';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER retainers_guard BEFORE INSERT OR UPDATE OR DELETE ON retainers
  FOR EACH ROW EXECUTE FUNCTION guard_retainer();--> statement-breakpoint
CREATE TRIGGER retainers_updated_at BEFORE UPDATE ON retainers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- ---- Prices ----
ALTER TABLE retainer_prices ADD CONSTRAINT retainer_prices_amount_check
  CHECK (amount_minor > 0);--> statement-breakpoint
ALTER TABLE retainer_prices ADD CONSTRAINT retainer_prices_lines_check
  CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) > 0);--> statement-breakpoint

-- A price only changes for periods that aren't billed yet, and there is always one from the first
-- day. The retainer is held, so a period can't be billed while its price changes.
CREATE OR REPLACE FUNCTION public.guard_retainer_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r retainers;
  v_row retainer_prices;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Gone with its workspace.
    IF NOT EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.workspace_id) THEN RETURN OLD; END IF;
    v_row := OLD;
  ELSE
    v_row := NEW;
  END IF;
  SELECT * INTO r FROM retainers WHERE id = v_row.retainer_id FOR UPDATE;
  IF r.id IS NULL THEN
    -- Gone with its retainer.
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'retainer_not_found';
  END IF;
  IF r.workspace_id <> v_row.workspace_id THEN
    RAISE EXCEPTION 'retainer_not_found';
  END IF;
  IF v_row.from_on < r.starts_on OR (TG_OP = 'DELETE' AND v_row.from_on = r.starts_on) THEN
    RAISE EXCEPTION 'retainer_price_date';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.workspace_id, NEW.retainer_id, NEW.from_on)
      IS DISTINCT FROM (OLD.id, OLD.workspace_id, OLD.retainer_id, OLD.from_on) THEN
      RAISE EXCEPTION 'retainer_locked';
    END IF;
    -- Whoever set it left: only their name goes.
    IF (NEW.lines, NEW.amount_minor, NEW.tell_client) IS NOT DISTINCT FROM
      (OLD.lines, OLD.amount_minor, OLD.tell_client) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF v_row.from_on <= retainer_billed_to(r.id) THEN
    RAISE EXCEPTION 'retainer_price_billed';
  END IF;
  -- The price shown is what its lines come to, rounded for each line as on the invoice.
  IF TG_OP <> 'DELETE' AND NEW.amount_minor IS DISTINCT FROM (
    SELECT sum(round((l ->> 'quantity')::numeric * (l ->> 'rateMinor')::numeric))
    FROM jsonb_array_elements(NEW.lines) l) THEN
    RAISE EXCEPTION 'retainer_lines_required';
  END IF;
  RETURN v_row;
END;
$$;--> statement-breakpoint
CREATE TRIGGER retainer_prices_guard BEFORE INSERT OR UPDATE OR DELETE ON retainer_prices
  FOR EACH ROW EXECUTE FUNCTION guard_retainer_price();--> statement-breakpoint
CREATE TRIGGER retainer_prices_updated_at BEFORE UPDATE ON retainer_prices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- ---- Billed periods ----
ALTER TABLE retainer_periods ADD CONSTRAINT retainer_periods_dates_check
  CHECK (ends_on >= starts_on);--> statement-breakpoint

-- One live invoice for each period of a retainer: a draft for its client, in its currency, for a
-- period that starts on a billing day, isn't paused or free, and runs over no other billed one.
CREATE OR REPLACE FUNCTION public.guard_retainer_period() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r retainers;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.workspace_id, NEW.retainer_id, NEW.starts_on, NEW.created_at)
      IS DISTINCT FROM (OLD.id, OLD.workspace_id, OLD.retainer_id, OLD.starts_on, OLD.created_at) THEN
      RAISE EXCEPTION 'retainer_locked';
    END IF;
    IF (NEW.invoice_id, NEW.ends_on) IS NOT DISTINCT FROM (OLD.invoice_id, OLD.ends_on) THEN
      RETURN NEW;
    END IF;
    IF OLD.invoice_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM invoices WHERE id = OLD.invoice_id AND status <> 'cancelled') THEN
      RAISE EXCEPTION 'retainer_period_billed';
    END IF;
    -- Its draft was deleted.
    IF NEW.invoice_id IS NULL AND NEW.ends_on = OLD.ends_on THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT * INTO r FROM retainers WHERE id = NEW.retainer_id FOR UPDATE;
  IF r.id IS NULL OR r.workspace_id <> NEW.workspace_id THEN
    RAISE EXCEPTION 'retainer_not_found';
  END IF;
  IF NEW.starts_on < r.starts_on OR NEW.ends_on > r.ends_on
    OR (NEW.starts_on > r.starts_on AND extract(day FROM NEW.starts_on) <> least(r.billing_day,
      extract(day FROM (date_trunc('month', NEW.starts_on::timestamp) + interval '1 month - 1 day'))))
    OR EXISTS (
      SELECT 1 FROM retainer_periods p JOIN invoices i ON i.id = p.invoice_id AND i.status <> 'cancelled'
      WHERE p.retainer_id = NEW.retainer_id AND p.id <> NEW.id
        AND p.starts_on <= NEW.ends_on AND p.ends_on >= NEW.starts_on) THEN
    RAISE EXCEPTION 'retainer_period_not_found';
  END IF;
  IF NEW.starts_on >= r.paused_on OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.pauses) x
    WHERE NEW.starts_on >= (x ->> 'from')::date AND NEW.starts_on < (x ->> 'to')::date) THEN
    RAISE EXCEPTION 'retainer_period_paused';
  END IF;
  IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM invoices i
    WHERE i.id = NEW.invoice_id AND i.workspace_id = NEW.workspace_id AND i.status = 'draft'
      AND i.client_id = r.client_id AND i.currency = r.currency) THEN
    RAISE EXCEPTION 'retainer_not_found';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER retainer_periods_guard BEFORE INSERT OR UPDATE ON retainer_periods
  FOR EACH ROW EXECUTE FUNCTION guard_retainer_period();--> statement-breakpoint
CREATE TRIGGER retainer_periods_updated_at BEFORE UPDATE ON retainer_periods
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- An invoice that bills a retainer keeps its client and currency.
CREATE OR REPLACE FUNCTION public.guard_retainer_invoice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (NEW.client_id, NEW.currency) IS DISTINCT FROM (OLD.client_id, OLD.currency)
    AND EXISTS (SELECT 1 FROM retainer_periods WHERE invoice_id = NEW.id) THEN
    RAISE EXCEPTION 'invoice_retainer_fixed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER invoices_retainer_guard BEFORE UPDATE OF client_id, currency ON invoices
  FOR EACH ROW EXECUTE FUNCTION guard_retainer_invoice();--> statement-breakpoint

-- ---- The client portal: a contact's plans that haven't ended ----
-- The price in force (or the first, before it starts), and a later one only if the agency chose
-- to tell the client.
CREATE OR REPLACE FUNCTION public.portal_retainers() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'clientId', r.client_id, 'workspaceId', r.workspace_id, 'name', r.name,
    'currency', r.currency, 'billingDay', r.billing_day, 'every', r.every, 'timing', r.timing,
    'first', r.first_part, 'startsOn', r.starts_on, 'endsOn', r.ends_on, 'pausedOn', r.paused_on,
    'pauses', r.pauses, 'today', t.today,
    'prices', (SELECT jsonb_agg(jsonb_build_object('fromOn', p.from_on, 'amountMinor', p.amount_minor::text)
        ORDER BY p.from_on)
      FROM retainer_prices p WHERE p.retainer_id = r.id AND (
        (p.from_on > greatest(t.today, r.starts_on) AND p.tell_client)
        OR p.from_on = (SELECT max(c.from_on) FROM retainer_prices c
          WHERE c.retainer_id = r.id AND c.from_on <= greatest(t.today, r.starts_on))))
  ) ORDER BY r.starts_on, r.name), '[]'::jsonb)
  FROM retainers r
  JOIN workspaces w ON w.id = r.workspace_id
  CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE w.time_zone)::date AS today) t
  WHERE is_client_contact_for(r.client_id) AND (r.ends_on IS NULL OR r.ends_on >= t.today);
$$;--> statement-breakpoint

-- ---- Who reads and writes them ----
ALTER TABLE retainers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE retainers FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE retainer_prices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE retainer_prices FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE retainer_periods ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE retainer_periods FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Supabase gives new tables every privilege by default.
REVOKE ALL ON retainers, retainer_prices, retainer_periods FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON retainers, retainer_prices TO authenticated;--> statement-breakpoint
GRANT UPDATE (name, project_id, ends_on, paused_on, pauses) ON retainers TO authenticated;--> statement-breakpoint
GRANT UPDATE (lines, amount_minor, tell_client, created_by) ON retainer_prices TO authenticated;--> statement-breakpoint
GRANT SELECT, INSERT ON retainer_periods TO authenticated;--> statement-breakpoint
GRANT UPDATE (ends_on, invoice_id) ON retainer_periods TO authenticated;--> statement-breakpoint
GRANT ALL ON retainers, retainer_prices, retainer_periods TO service_role;--> statement-breakpoint
REVOKE ALL ON FUNCTION retainer_billed_to(uuid), portal_retainers() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
-- Triggers run without this right; nobody calls these directly.
REVOKE ALL ON FUNCTION guard_retainer(), guard_retainer_price(), guard_retainer_period(), guard_retainer_invoice()
  FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION portal_retainers() TO authenticated, service_role;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION retainer_billed_to(uuid) TO service_role;--> statement-breakpoint

-- Read: whoever reads the workspace's invoices, or those of their own projects. Written by whoever
-- writes invoices.
CREATE POLICY retainers_select ON retainers FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'own')) AND owns_project(project_id)));--> statement-breakpoint
CREATE POLICY retainers_insert ON retainers FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint
CREATE POLICY retainers_update ON retainers FOR UPDATE TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.write')))
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint
CREATE POLICY retainers_delete ON retainers FOR DELETE TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint

CREATE POLICY retainer_prices_select ON retainer_prices FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'own'))
      AND retainer_id IN (SELECT r.id FROM retainers r)));--> statement-breakpoint
CREATE POLICY retainer_prices_insert ON retainer_prices FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint
CREATE POLICY retainer_prices_update ON retainer_prices FOR UPDATE TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.write')))
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint

CREATE POLICY retainer_periods_select ON retainer_periods FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('invoices.read', 'own'))
      AND retainer_id IN (SELECT r.id FROM retainers r)));--> statement-breakpoint
CREATE POLICY retainer_periods_insert ON retainer_periods FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint
CREATE POLICY retainer_periods_update ON retainer_periods FOR UPDATE TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.write')))
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint
CREATE POLICY retainer_prices_delete ON retainer_prices FOR DELETE TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('invoices.write')));--> statement-breakpoint

-- ---- Example data ----
-- As in 0029, with retainers: example ones go, and an example client or project that your own
-- retainer uses stays.
CREATE OR REPLACE FUNCTION public.remove_example_data(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_projects uuid[];
  v_quotes uuid[];
  v_proposals uuid[];
  v_leads uuid[];
  v_clients uuid[];
  v_tasks uuid[];
  v_gone uuid[] := '{}';
  v_ids uuid[];
  v_kept text[] := '{}';
  v_folders uuid[];
  v_n int;
BEGIN
  IF NOT has_permission(p_workspace, 'workspace.manage') THEN
    RAISE EXCEPTION 'no_access';
  END IF;

  -- What the workspace's own records use.
  v_tasks := ARRAY(
    SELECT c.subject_id FROM comments c
    WHERE c.workspace_id = p_workspace AND c.subject_type = 'task');
  v_projects := ARRAY(
    SELECT project_id FROM tasks
      WHERE workspace_id = p_workspace AND (NOT is_example OR id = ANY(v_tasks))
    UNION SELECT project_id FROM messages WHERE workspace_id = p_workspace AND NOT is_example
    UNION SELECT project_id FROM daily_updates WHERE workspace_id = p_workspace AND project_id IS NOT NULL
    UNION SELECT project_id FROM invoices
      WHERE workspace_id = p_workspace AND project_id IS NOT NULL
        AND (NOT is_example OR status <> 'draft')
    UNION SELECT project_id FROM retainers
      WHERE workspace_id = p_workspace AND project_id IS NOT NULL AND NOT is_example);
  v_proposals := ARRAY(
    SELECT proposal_id FROM projects
      WHERE workspace_id = p_workspace AND proposal_id IS NOT NULL
        AND (NOT is_example OR id = ANY(v_projects))
    UNION SELECT proposal_id FROM signatures WHERE workspace_id = p_workspace);
  v_quotes := ARRAY(
    SELECT quote_id FROM invoices
      WHERE workspace_id = p_workspace AND quote_id IS NOT NULL
        AND (NOT is_example OR status <> 'draft')
    UNION SELECT quote_id FROM proposals
      WHERE workspace_id = p_workspace AND quote_id IS NOT NULL
        AND (NOT is_example OR id = ANY(v_proposals))
    UNION SELECT id FROM quotes WHERE workspace_id = p_workspace AND is_example AND status <> 'draft');
  v_leads := ARRAY(
    SELECT lead_id FROM quotes
      WHERE workspace_id = p_workspace AND lead_id IS NOT NULL
        AND (NOT is_example OR id = ANY(v_quotes))
    UNION SELECT lead_id FROM proposals
      WHERE workspace_id = p_workspace AND lead_id IS NOT NULL
        AND (NOT is_example OR id = ANY(v_proposals)));
  v_clients := ARRAY(
    SELECT client_id FROM invoices
      WHERE workspace_id = p_workspace AND (NOT is_example OR status <> 'draft')
    UNION SELECT client_id FROM projects
      WHERE workspace_id = p_workspace AND (NOT is_example OR id = ANY(v_projects))
    UNION SELECT client_id FROM quotes
      WHERE workspace_id = p_workspace AND client_id IS NOT NULL
        AND (NOT is_example OR id = ANY(v_quotes))
    UNION SELECT client_id FROM proposals
      WHERE workspace_id = p_workspace AND client_id IS NOT NULL
        AND (NOT is_example OR id = ANY(v_proposals))
    UNION SELECT converted_client_id FROM leads
      WHERE workspace_id = p_workspace AND converted_client_id IS NOT NULL
        AND (NOT is_example OR id = ANY(v_leads))
    UNION SELECT k.client_id FROM knowledge_item_clients k
      JOIN knowledge_items i ON i.id = k.item_id
      WHERE i.workspace_id = p_workspace AND NOT i.is_example AND i.deleted_at IS NULL
    UNION SELECT client_id FROM retainers WHERE workspace_id = p_workspace AND NOT is_example);

  -- Example folders that hold your own items or folders, and the folders above them.
  v_folders := ARRAY(
    WITH RECURSIVE up(id, parent_id) AS (
      SELECT f.id, f.parent_id FROM knowledge_folders f
        WHERE f.workspace_id = p_workspace AND (
          f.id IN (SELECT folder_id FROM knowledge_items
            WHERE workspace_id = p_workspace AND NOT is_example AND deleted_at IS NULL)
          OR f.id IN (SELECT parent_id FROM knowledge_folders
            WHERE workspace_id = p_workspace AND NOT is_example))
      UNION SELECT f.id, f.parent_id FROM knowledge_folders f JOIN up ON f.id = up.parent_id)
    SELECT id FROM up);

  -- What stays, in words.
  v_kept := v_kept
    || ARRAY(SELECT 'the invoice ' || coalesce(number, 'draft') FROM invoices
        WHERE workspace_id = p_workspace AND is_example AND status <> 'draft')
    || ARRAY(SELECT 'the project ' || name FROM projects
        WHERE workspace_id = p_workspace AND is_example AND id = ANY(v_projects))
    || ARRAY(SELECT 'the task ' || title FROM tasks
        WHERE workspace_id = p_workspace AND is_example AND id = ANY(v_tasks))
    || ARRAY(SELECT 'the quote ' || coalesce(number, 'draft') FROM quotes
        WHERE workspace_id = p_workspace AND is_example AND id = ANY(v_quotes))
    || ARRAY(SELECT 'the lead ' || coalesce(company, name, 'without a name') FROM leads
        WHERE workspace_id = p_workspace AND is_example AND id = ANY(v_leads))
    || ARRAY(SELECT 'the client ' || name FROM clients
        WHERE workspace_id = p_workspace AND is_example AND id = ANY(v_clients))
    || ARRAY(SELECT 'the folder ' || name FROM knowledge_folders
        WHERE workspace_id = p_workspace AND is_example AND id = ANY(v_folders));

  -- Then the rest goes, children first.
  WITH d AS (DELETE FROM invoices
    WHERE workspace_id = p_workspace AND is_example AND status = 'draft' RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;
  WITH d AS (DELETE FROM retainers WHERE workspace_id = p_workspace AND is_example RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;
  WITH d AS (DELETE FROM messages WHERE workspace_id = p_workspace AND is_example RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;
  WITH d AS (DELETE FROM tasks
    WHERE workspace_id = p_workspace AND is_example AND NOT id = ANY(v_tasks) RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;
  WITH d AS (DELETE FROM projects
    WHERE workspace_id = p_workspace AND is_example AND NOT id = ANY(v_projects) RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;
  WITH d AS (DELETE FROM proposals
    WHERE workspace_id = p_workspace AND is_example AND NOT id = ANY(v_proposals) RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;
  WITH d AS (DELETE FROM quotes
    WHERE workspace_id = p_workspace AND is_example AND NOT id = ANY(v_quotes) RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;
  WITH d AS (DELETE FROM leads
    WHERE workspace_id = p_workspace AND is_example AND NOT id = ANY(v_leads) RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;
  WITH d AS (DELETE FROM clients
    WHERE workspace_id = p_workspace AND is_example AND NOT id = ANY(v_clients) RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;

  -- Example knowledge: the items (their client shares go with them), then the folders nothing of
  -- yours is in, innermost first (a folder is deleted only once it's empty).
  WITH d AS (DELETE FROM knowledge_items WHERE workspace_id = p_workspace AND is_example RETURNING id)
    SELECT ARRAY(SELECT id FROM d) INTO v_ids;
  v_gone := v_gone || v_ids;
  LOOP
    WITH d AS (DELETE FROM knowledge_folders f
      WHERE f.workspace_id = p_workspace AND f.is_example AND NOT f.id = ANY(v_folders)
        AND NOT EXISTS (SELECT 1 FROM knowledge_folders c WHERE c.parent_id = f.id)
      RETURNING id)
      SELECT ARRAY(SELECT id FROM d) INTO v_ids;
    v_n := cardinality(v_ids);
    EXIT WHEN v_n = 0;
    v_gone := v_gone || v_ids;
  END LOOP;

  -- Timelines and comments about what's gone go with it.
  DELETE FROM activities
    WHERE workspace_id = p_workspace AND (is_example OR subject_id = ANY(v_gone));
  DELETE FROM comments WHERE workspace_id = p_workspace AND subject_id = ANY(v_gone);

  INSERT INTO audit_log (id, workspace_id, actor_id, action, subject_type, subject_id, changes)
  VALUES (gen_random_uuid(), p_workspace, auth.uid(), 'example.removed', 'workspace', p_workspace,
    jsonb_build_object('removed', cardinality(v_gone), 'kept', to_jsonb(v_kept)));

  RETURN jsonb_build_object('removed', cardinality(v_gone), 'kept', to_jsonb(v_kept));
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION remove_example_data(uuid) FROM PUBLIC, anon;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION remove_example_data(uuid) TO authenticated;
