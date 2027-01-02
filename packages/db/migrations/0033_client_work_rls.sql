-- Questionnaires, client to-dos and files (M21): what has to match, what only changes through its
-- own function, and who sees it.

-- ---- Shared helpers ----
-- Status, answers and "done" are evidence. The *_evidence triggers run as the caller, so
-- current_user tells a member's own statement ('authenticated') from one of the SECURITY DEFINER
-- functions below, or a job, acting after its own checks.

-- One line on the project's timeline and one in the audit log.
CREATE OR REPLACE FUNCTION public.log_client_work(p_workspace uuid, p_project uuid, p_kind text, p_type text,
  p_id uuid, p_actor uuid, p_meta jsonb, p_example boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_project IS NOT NULL THEN
    INSERT INTO activities (id, workspace_id, subject_type, subject_id, kind, actor_id, meta, is_example)
      VALUES (gen_random_uuid(), p_workspace, 'project', p_project, p_kind, p_actor, p_meta, p_example);
  END IF;
  INSERT INTO audit_log (id, workspace_id, actor_id, action, subject_type, subject_id, changes)
    VALUES (gen_random_uuid(), p_workspace, p_actor, replace(p_kind, '_', '.'), p_type, p_id, p_meta);
END;
$$;--> statement-breakpoint

-- The signed-in portal contact for a project's client.
CREATE OR REPLACE FUNCTION public.my_contact_on(p_project uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id FROM client_contacts c
  JOIN projects p ON p.client_id = c.client_id AND p.deleted_at IS NULL AND p.status <> 'cancelled'
  JOIN clients cl ON cl.id = c.client_id AND cl.deleted_at IS NULL
  WHERE p.id = p_project AND c.user_id = auth.uid()
    AND c.portal_invited_at IS NOT NULL AND c.portal_revoked_at IS NULL
  ORDER BY c.created_at LIMIT 1;
$$;--> statement-breakpoint

-- ---- Questionnaire templates ----
ALTER TABLE forms ADD CONSTRAINT forms_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 80);--> statement-breakpoint
ALTER TABLE forms ADD CONSTRAINT forms_key_check CHECK (key IS NULL OR key ~ '^[a-z][a-z0-9_-]{0,39}$');--> statement-breakpoint

-- The questions as JSON: a list of 1 to 50, and a size that fits them.
CREATE OR REPLACE FUNCTION public.valid_questionnaire(p_content jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT coalesce(jsonb_typeof(p_content) = 'object'
    AND p_content->>'v' = '1'
    AND jsonb_typeof(p_content->'questions') = 'array'
    AND jsonb_typeof(p_content->'asks') = 'array'
    AND octet_length(p_content::text) <= 200000
    AND CASE WHEN jsonb_typeof(p_content->'questions') = 'array'
      THEN jsonb_array_length(p_content->'questions') BETWEEN 1 AND 50 ELSE false END
    AND CASE WHEN jsonb_typeof(p_content->'asks') = 'array'
      THEN jsonb_array_length(p_content->'asks') <= 20 ELSE false END, false);
$$;--> statement-breakpoint
ALTER TABLE forms ADD CONSTRAINT forms_content_check CHECK (valid_questionnaire(content));--> statement-breakpoint
ALTER TABLE form_requests ADD CONSTRAINT form_requests_content_check CHECK (valid_questionnaire(content));--> statement-breakpoint
ALTER TABLE form_requests ADD CONSTRAINT form_requests_title_check
  CHECK (char_length(btrim(title)) BETWEEN 1 AND 80);--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.guard_form() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (NEW.id, NEW.workspace_id, NEW.key, NEW.is_example, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.workspace_id, OLD.key, OLD.is_example, OLD.created_at) THEN
    RAISE EXCEPTION 'form_not_found';
  END IF;
  -- Goes up when what the client would read changes, and never any other way.
  NEW.version := OLD.version
    + CASE WHEN (NEW.name, NEW.content) IS DISTINCT FROM (OLD.name, OLD.content) THEN 1 ELSE 0 END;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER forms_guard BEFORE UPDATE ON forms FOR EACH ROW EXECUTE FUNCTION guard_form();--> statement-breakpoint
CREATE TRIGGER forms_updated_at BEFORE UPDATE ON forms FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- ---- Questionnaires sent ----
-- The project, template and contact belong together.
CREATE OR REPLACE FUNCTION public.check_form_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND workspace_id = NEW.workspace_id)
    OR (NEW.form_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM forms WHERE id = NEW.form_id AND workspace_id = NEW.workspace_id))
    OR (NEW.contact_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM client_contacts c JOIN projects p ON p.client_id = c.client_id
      WHERE c.id = NEW.contact_id AND p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id)) THEN
    RAISE EXCEPTION 'project_mismatch';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER form_requests_links BEFORE INSERT OR UPDATE OF workspace_id, project_id, form_id, contact_id
  ON form_requests FOR EACH ROW EXECUTE FUNCTION check_form_request();--> statement-breakpoint

-- What was sent never changes, for anyone; the rest only through the functions below.
CREATE OR REPLACE FUNCTION public.guard_form_request() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'questionnaire_fixed';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.workspace_id, NEW.project_id, NEW.title, NEW.content, NEW.sent_at, NEW.is_example, NEW.created_at)
      IS DISTINCT FROM
      (OLD.id, OLD.workspace_id, OLD.project_id, OLD.title, OLD.content, OLD.sent_at, OLD.is_example, OLD.created_at)
    THEN
      RAISE EXCEPTION 'questionnaire_fixed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER form_requests_evidence BEFORE INSERT OR UPDATE ON form_requests
  FOR EACH ROW EXECUTE FUNCTION guard_form_request();--> statement-breakpoint
CREATE TRIGGER form_requests_updated_at BEFORE UPDATE ON form_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.check_form_response() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM form_requests WHERE id = NEW.request_id AND workspace_id = NEW.workspace_id)
    OR (NEW.submitted_by IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM client_contacts WHERE id = NEW.submitted_by AND workspace_id = NEW.workspace_id)) THEN
    RAISE EXCEPTION 'project_mismatch';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER form_responses_links BEFORE INSERT OR UPDATE OF workspace_id, request_id, submitted_by
  ON form_responses FOR EACH ROW EXECUTE FUNCTION check_form_response();--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_form_response() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'questionnaire_fixed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER form_responses_evidence BEFORE INSERT OR UPDATE ON form_responses
  FOR EACH ROW EXECUTE FUNCTION guard_form_response();--> statement-breakpoint

-- ---- Client to-dos ----
ALTER TABLE client_todos ADD CONSTRAINT client_todos_title_check
  CHECK (char_length(btrim(title)) BETWEEN 1 AND 200);--> statement-breakpoint
ALTER TABLE client_todos ADD CONSTRAINT client_todos_detail_check
  CHECK (detail IS NULL OR char_length(detail) <= 1000);--> statement-breakpoint
ALTER TABLE client_todos ADD CONSTRAINT client_todos_answer_check
  CHECK ((kind = 'answer') = (form_request_id IS NOT NULL));--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.check_client_todo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND workspace_id = NEW.workspace_id)
    OR (NEW.form_request_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM form_requests
      WHERE id = NEW.form_request_id AND project_id = NEW.project_id AND workspace_id = NEW.workspace_id))
    OR (NEW.done_by_contact IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM client_contacts WHERE id = NEW.done_by_contact AND workspace_id = NEW.workspace_id)) THEN
    RAISE EXCEPTION 'project_mismatch';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER client_todos_links
  BEFORE INSERT OR UPDATE OF workspace_id, project_id, form_request_id, done_by_contact ON client_todos
  FOR EACH ROW EXECUTE FUNCTION check_client_todo();--> statement-breakpoint

-- Members write what they ask for, until it's done. Who finished it and when is recorded by
-- set_client_todo_done(), and a questionnaire's to-do follows the questionnaire.
CREATE OR REPLACE FUNCTION public.guard_client_todo() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.workspace_id, NEW.project_id, NEW.kind, NEW.form_request_id, NEW.is_example, NEW.created_at)
      IS DISTINCT FROM
      (OLD.id, OLD.workspace_id, OLD.project_id, OLD.kind, OLD.form_request_id, OLD.is_example, OLD.created_at) THEN
      RAISE EXCEPTION 'todo_fixed';
    END IF;
  END IF;
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF NEW.kind = 'answer' OR NEW.done_at IS NOT NULL OR NEW.done_by IS NOT NULL OR NEW.done_by_contact IS NOT NULL THEN
    RAISE EXCEPTION 'todo_fixed';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.done_at IS NOT NULL THEN
      RAISE EXCEPTION 'todo_fixed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER client_todos_evidence BEFORE INSERT OR UPDATE ON client_todos
  FOR EACH ROW EXECUTE FUNCTION guard_client_todo();--> statement-breakpoint
CREATE TRIGGER client_todos_updated_at BEFORE UPDATE ON client_todos
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- ---- Sending, answering and closing a questionnaire ----
-- Sends a questionnaire on a project: keeps its own copy of the questions, and lists it and the
-- other things it asks for in the client's to-dos. A member who may change the project, or a job.
CREATE OR REPLACE FUNCTION public.send_questionnaire(p_project uuid, p_form uuid, p_contact uuid, p_title text,
  p_content jsonb, p_due_on date, p_example boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p projects;
  v_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO p FROM projects WHERE id = p_project AND deleted_at IS NULL;
  IF p.id IS NULL OR (current_setting('role', true) IS DISTINCT FROM 'service_role'
    AND NOT can_project(p.workspace_id, p.id, 'projects.write')) THEN
    RAISE EXCEPTION 'project_not_found';
  END IF;
  IF p_form IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM forms WHERE id = p_form AND workspace_id = p.workspace_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'form_not_found';
  END IF;
  IF NOT valid_questionnaire(p_content) THEN
    RAISE EXCEPTION 'form_invalid';
  END IF;
  INSERT INTO form_requests (id, workspace_id, project_id, form_id, contact_id, title, content, due_on,
      is_example, created_by)
    VALUES (v_id, p.workspace_id, p.id, p_form, p_contact, btrim(p_title), p_content, p_due_on,
      p_example, auth.uid());
  INSERT INTO form_responses (id, workspace_id, request_id) VALUES (gen_random_uuid(), p.workspace_id, v_id);
  INSERT INTO client_todos (id, workspace_id, project_id, kind, title, due_on, form_request_id, is_example, created_by)
    VALUES (gen_random_uuid(), p.workspace_id, p.id, 'answer', btrim(p_title), p_due_on, v_id, p_example, auth.uid());
  INSERT INTO client_todos (id, workspace_id, project_id, kind, title, detail, due_on, is_example, created_by, created_at)
    SELECT gen_random_uuid(), p.workspace_id, p.id,
      CASE WHEN a.ask->>'kind' = 'do' THEN 'do' ELSE 'upload' END::client_todo_kind,
      a.ask->>'title', nullif(a.ask->>'detail', ''), p_due_on, p_example, auth.uid(),
      now() + a.n * interval '1 millisecond'
    FROM jsonb_array_elements(p_content->'asks') WITH ORDINALITY AS a(ask, n);
  PERFORM log_client_work(p.workspace_id, p.id, 'questionnaire_sent', 'questionnaire', v_id, auth.uid(),
    jsonb_build_object('name', btrim(p_title), 'requestId', v_id), p_example);
  RETURN v_id;
END;
$$;--> statement-breakpoint

-- The client's draft, saved as they type. Only answers to this questionnaire's questions are kept.
CREATE OR REPLACE FUNCTION public.save_questionnaire_draft(p_request uuid, p_answers jsonb) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r form_requests;
  v_draft jsonb;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO r FROM form_requests WHERE id = p_request FOR UPDATE;
  IF r.id IS NULL OR my_contact_on(r.project_id) IS NULL THEN
    RAISE EXCEPTION 'questionnaire_not_found';
  ELSIF r.status = 'submitted' THEN
    RAISE EXCEPTION 'questionnaire_submitted';
  ELSIF r.status = 'cancelled' THEN
    RAISE EXCEPTION 'questionnaire_cancelled';
  END IF;
  IF jsonb_typeof(p_answers) IS DISTINCT FROM 'object' OR octet_length(p_answers::text) > 1000000 THEN
    RAISE EXCEPTION 'answers_invalid';
  END IF;
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) INTO v_draft
    FROM jsonb_each(p_answers) e
    WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(r.content->'questions') q WHERE q->>'id' = e.key);
  UPDATE form_responses SET draft = v_draft, draft_saved_at = v_now, updated_at = v_now WHERE request_id = r.id;
  UPDATE form_requests SET status = 'in_progress' WHERE id = r.id AND status = 'sent';
  RETURN v_now;
END;
$$;--> statement-breakpoint

-- Sends the answers: the team sees them from now on, and the client can't change them any more.
CREATE OR REPLACE FUNCTION public.submit_questionnaire(p_request uuid, p_answers jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r form_requests;
  v_contact uuid;
  v_draft jsonb;
BEGIN
  PERFORM save_questionnaire_draft(p_request, p_answers);
  SELECT * INTO r FROM form_requests WHERE id = p_request;
  v_contact := my_contact_on(r.project_id);
  SELECT draft INTO v_draft FROM form_responses WHERE request_id = r.id;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.content->'questions') q
    WHERE (q->>'required')::boolean AND (
      v_draft->(q->>'id') IS NULL OR v_draft->(q->>'id') IN ('[]'::jsonb, 'null'::jsonb)
      OR (jsonb_typeof(v_draft->(q->>'id')) = 'string' AND btrim(v_draft->>(q->>'id')) = ''))
  ) THEN
    RAISE EXCEPTION 'answers_missing';
  END IF;
  UPDATE form_responses SET answers = v_draft, submitted_at = now(), submitted_by = v_contact
    WHERE request_id = r.id;
  UPDATE form_requests SET status = 'submitted', submitted_at = now() WHERE id = r.id;
  UPDATE client_todos SET done_at = now(), done_by_contact = v_contact, done_by = NULL
    WHERE form_request_id = r.id;
  PERFORM log_client_work(r.workspace_id, r.project_id, 'questionnaire_submitted', 'questionnaire', r.id, NULL,
    jsonb_build_object('name', r.title, 'requestId', r.id, 'byContact', v_contact), r.is_example);
END;
$$;--> statement-breakpoint

-- The team opens it again so the client can change their answers, cancels it, or moves its date.
CREATE OR REPLACE FUNCTION public.change_questionnaire(p_request uuid, p_change text, p_due_on date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r form_requests;
BEGIN
  SELECT * INTO r FROM form_requests WHERE id = p_request FOR UPDATE;
  IF r.id IS NULL OR (current_setting('role', true) IS DISTINCT FROM 'service_role'
    AND NOT can_project(r.workspace_id, r.project_id, 'projects.write')) THEN
    RAISE EXCEPTION 'questionnaire_not_found';
  END IF;
  IF r.status = 'cancelled' THEN
    RAISE EXCEPTION 'questionnaire_cancelled';
  END IF;
  IF p_change = 'reopen' THEN
    IF r.status <> 'submitted' THEN RAISE EXCEPTION 'questionnaire_open'; END IF;
    UPDATE form_requests SET status = 'in_progress', submitted_at = NULL, reminded_at = NULL WHERE id = r.id;
    UPDATE client_todos SET done_at = NULL, done_by_contact = NULL, done_by = NULL WHERE form_request_id = r.id;
  ELSIF p_change = 'cancel' THEN
    IF r.status = 'submitted' THEN RAISE EXCEPTION 'questionnaire_submitted'; END IF;
    UPDATE form_requests SET status = 'cancelled', cancelled_at = now() WHERE id = r.id;
    DELETE FROM client_todos WHERE form_request_id = r.id;
  ELSIF p_change = 'due' THEN
    IF r.status = 'submitted' THEN RAISE EXCEPTION 'questionnaire_submitted'; END IF;
    UPDATE form_requests SET due_on = p_due_on, reminded_at = NULL WHERE id = r.id;
    UPDATE client_todos SET due_on = p_due_on WHERE form_request_id = r.id;
  ELSE
    RAISE EXCEPTION 'form_invalid';
  END IF;
  IF p_change <> 'due' THEN
    PERFORM log_client_work(r.workspace_id, r.project_id,
      CASE p_change WHEN 'reopen' THEN 'questionnaire_reopened' ELSE 'questionnaire_cancelled' END,
      'questionnaire', r.id, auth.uid(), jsonb_build_object('name', r.title, 'requestId', r.id), r.is_example);
  END IF;
END;
$$;--> statement-breakpoint

-- ---- Finishing a to-do ----
-- The client ticks their own; a member may tick what arrived another way. An approval is only ever
-- the client's, and stays. Questionnaires finish when they're answered.
CREATE OR REPLACE FUNCTION public.set_client_todo_done(p_todo uuid, p_done boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t client_todos;
  v_contact uuid;
  v_member boolean;
BEGIN
  SELECT * INTO t FROM client_todos WHERE id = p_todo FOR UPDATE;
  v_contact := my_contact_on(t.project_id);
  v_member := t.id IS NOT NULL AND can_project(t.workspace_id, t.project_id, 'projects.write');
  IF t.id IS NULL OR NOT (v_contact IS NOT NULL OR v_member) THEN
    RAISE EXCEPTION 'todo_not_found';
  END IF;
  IF t.kind = 'answer' THEN
    RAISE EXCEPTION 'todo_answer';
  ELSIF t.kind = 'approve' AND (v_contact IS NULL OR (t.done_at IS NOT NULL AND NOT p_done)) THEN
    RAISE EXCEPTION 'todo_approval';
  END IF;
  IF (t.done_at IS NOT NULL) = p_done THEN
    RETURN false;
  END IF;
  UPDATE client_todos SET
    done_at = CASE WHEN p_done THEN now() END,
    done_by_contact = CASE WHEN p_done THEN v_contact END,
    done_by = CASE WHEN p_done AND v_contact IS NULL THEN auth.uid() END
    WHERE id = t.id;
  PERFORM log_client_work(t.workspace_id, t.project_id,
    CASE WHEN NOT p_done THEN 'todo_reopened' WHEN t.kind = 'approve' THEN 'todo_approved' ELSE 'todo_done' END,
    'client_todo', t.id, CASE WHEN v_contact IS NULL THEN auth.uid() END,
    jsonb_build_object('name', t.title, 'byContact', v_contact), t.is_example);
  RETURN true;
END;
$$;--> statement-breakpoint

-- ---- What the client reads ----
CREATE OR REPLACE FUNCTION public.portal_client_todos(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'projectId', t.project_id, 'project', p.name, 'kind', t.kind, 'title', t.title,
    'detail', t.detail, 'dueOn', t.due_on, 'requestId', t.form_request_id, 'doneAt', t.done_at,
    'createdAt', t.created_at,
    'answered', r.status, 'files', (SELECT count(*) FROM files f
      WHERE f.todo_id = t.id AND f.status = 'ready' AND f.deleted_at IS NULL)
  ) ORDER BY t.created_at, t.id), '[]'::jsonb)
  FROM client_todos t
  JOIN projects p ON p.id = t.project_id AND p.deleted_at IS NULL AND p.status <> 'cancelled'
  LEFT JOIN form_requests r ON r.id = t.form_request_id
  WHERE p.client_id = p_client AND is_client_contact_for(p_client);
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.portal_questionnaire(p_request uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'projectId', r.project_id, 'project', p.name, 'title', r.title,
    'questions', r.content->'questions', 'dueOn', r.due_on, 'status', r.status,
    'submittedAt', r.submitted_at, 'answers', a.draft, 'savedAt', a.draft_saved_at)
  FROM form_requests r
  JOIN projects p ON p.id = r.project_id
  JOIN form_responses a ON a.request_id = r.id
  WHERE r.id = p_request AND r.status <> 'cancelled' AND my_contact_on(r.project_id) IS NOT NULL;
$$;--> statement-breakpoint

-- ---- Files ----
ALTER TABLE files ADD CONSTRAINT files_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 180);--> statement-breakpoint
ALTER TABLE files ADD CONSTRAINT files_size_check CHECK (size_bytes BETWEEN 1 AND 52428800);--> statement-breakpoint

-- The record a file is on is still there.
CREATE OR REPLACE FUNCTION public.file_live(p_type file_subject, p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE p_type
    WHEN 'client' THEN EXISTS (SELECT 1 FROM clients WHERE id = p_id AND deleted_at IS NULL)
    WHEN 'project' THEN EXISTS (SELECT 1 FROM projects WHERE id = p_id AND deleted_at IS NULL)
    WHEN 'task' THEN EXISTS (SELECT 1 FROM tasks t JOIN projects p ON p.id = t.project_id AND p.deleted_at IS NULL
      WHERE t.id = p_id AND t.deleted_at IS NULL)
    WHEN 'invoice' THEN EXISTS (SELECT 1 FROM invoices WHERE id = p_id AND deleted_at IS NULL)
  END;
$$;--> statement-breakpoint

-- A file's client and project always come from the record it's on, its path from its workspace and
-- id. When the record moves to another client, its files go back to the team only.
CREATE OR REPLACE FUNCTION public.place_file() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_client uuid;
  v_project uuid;
  v_workspace uuid;
BEGIN
  IF NEW.subject_type = 'client' THEN
    SELECT id, NULL, workspace_id INTO v_client, v_project, v_workspace FROM clients WHERE id = NEW.subject_id;
  ELSIF NEW.subject_type = 'project' THEN
    SELECT client_id, id, workspace_id INTO v_client, v_project, v_workspace FROM projects WHERE id = NEW.subject_id;
  ELSIF NEW.subject_type = 'task' THEN
    SELECT p.client_id, p.id, t.workspace_id INTO v_client, v_project, v_workspace
      FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = NEW.subject_id;
  ELSE
    SELECT client_id, project_id, workspace_id INTO v_client, v_project, v_workspace
      FROM invoices WHERE id = NEW.subject_id;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF v_client IS NULL OR v_workspace <> NEW.workspace_id OR NOT file_live(NEW.subject_type, NEW.subject_id) THEN
      RAISE EXCEPTION 'file_subject_missing';
    END IF;
    NEW.storage_path := NEW.workspace_id::text || '/' || NEW.id::text;
  ELSE
    IF (NEW.id, NEW.workspace_id, NEW.subject_type, NEW.subject_id, NEW.mime, NEW.storage_path, NEW.is_example, NEW.created_at)
      IS DISTINCT FROM
      (OLD.id, OLD.workspace_id, OLD.subject_type, OLD.subject_id, OLD.mime, OLD.storage_path, OLD.is_example, OLD.created_at)
      OR (NEW.todo_id IS DISTINCT FROM OLD.todo_id AND NEW.todo_id IS NOT NULL) THEN
      RAISE EXCEPTION 'file_fixed';
    END IF;
    -- The record itself may be on its way out; keep what the file had.
    IF v_client IS NULL THEN
      v_client := OLD.client_id;
      v_project := OLD.project_id;
    END IF;
    IF v_client <> OLD.client_id THEN
      NEW.visibility := 'internal';
    END IF;
  END IF;
  NEW.client_id := v_client;
  NEW.project_id := v_project;
  IF TG_OP = 'INSERT' AND (
    (NEW.todo_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM client_todos WHERE id = NEW.todo_id AND project_id = v_project AND workspace_id = NEW.workspace_id))
    OR (NEW.uploaded_by_contact IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM client_contacts WHERE id = NEW.uploaded_by_contact AND client_id = v_client))) THEN
    RAISE EXCEPTION 'project_mismatch';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER files_place BEFORE INSERT OR UPDATE ON files FOR EACH ROW EXECUTE FUNCTION place_file();--> statement-breakpoint

-- A file starts as an upload; only the server says it has arrived (finish_file), and deleting one
-- goes through delete_file(). Members rename it and choose who sees it.
CREATE OR REPLACE FUNCTION public.guard_file() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'uploading' OR NEW.deleted_at IS NOT NULL OR NEW.uploaded_by IS DISTINCT FROM auth.uid()
      OR NEW.uploaded_by_contact IS NOT NULL THEN
      RAISE EXCEPTION 'file_fixed';
    END IF;
  ELSIF (NEW.status, NEW.size_bytes, NEW.deleted_at, NEW.uploaded_by, NEW.uploaded_by_contact, NEW.todo_id)
    IS DISTINCT FROM
    (OLD.status, OLD.size_bytes, OLD.deleted_at, OLD.uploaded_by, OLD.uploaded_by_contact, OLD.todo_id) THEN
    RAISE EXCEPTION 'file_fixed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER files_evidence BEFORE INSERT OR UPDATE ON files FOR EACH ROW EXECUTE FUNCTION guard_file();--> statement-breakpoint
CREATE TRIGGER files_updated_at BEFORE UPDATE ON files FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- When a record moves (a project to another client, a task to another project, a draft invoice to
-- another client), its files follow; when a task or draft invoice is deleted, so are its files.
CREATE OR REPLACE FUNCTION public.files_follow() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
      UPDATE files SET deleted_at = now()
      WHERE subject_id = OLD.id AND workspace_id = OLD.workspace_id AND deleted_at IS NULL;
    ELSIF TG_TABLE_NAME = 'projects' THEN
    UPDATE files SET updated_at = now() WHERE project_id = NEW.id;
  ELSE
    UPDATE files SET updated_at = now() WHERE subject_id = NEW.id AND workspace_id = NEW.workspace_id;
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER projects_files_follow AFTER UPDATE OF client_id ON projects
  FOR EACH ROW WHEN (NEW.client_id IS DISTINCT FROM OLD.client_id) EXECUTE FUNCTION files_follow();--> statement-breakpoint
CREATE TRIGGER tasks_files_follow AFTER UPDATE OF project_id ON tasks
  FOR EACH ROW WHEN (NEW.project_id IS DISTINCT FROM OLD.project_id) EXECUTE FUNCTION files_follow();--> statement-breakpoint
CREATE TRIGGER invoices_files_follow AFTER UPDATE OF client_id, project_id ON invoices
  FOR EACH ROW WHEN ((NEW.client_id, NEW.project_id) IS DISTINCT FROM (OLD.client_id, OLD.project_id))
  EXECUTE FUNCTION files_follow();--> statement-breakpoint
CREATE TRIGGER tasks_files_gone AFTER DELETE ON tasks FOR EACH ROW EXECUTE FUNCTION files_follow();--> statement-breakpoint
CREATE TRIGGER invoices_files_gone AFTER DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION files_follow();--> statement-breakpoint

-- Whether the signed-in member may read or write the files on a record. An invoice's files need
-- the invoice too; a client's own files go to whoever works on one of its projects.
CREATE OR REPLACE FUNCTION public.can_file(p_workspace uuid, p_type file_subject, p_client uuid, p_project uuid,
  p_perm text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE permission_scope(p_workspace, p_perm)
      WHEN 'all' THEN true
      WHEN 'own' THEN CASE WHEN p_project IS NOT NULL THEN owns_project(p_project) ELSE owns_client(p_client) END
      ELSE false
    END
    AND (p_type <> 'invoice' OR can_invoice(p_workspace, p_project, 'invoices.read'));
$$;--> statement-breakpoint

-- The server found the object in Storage: the file is ready, with its real size. Jobs and the
-- upload's own server call only.
CREATE OR REPLACE FUNCTION public.finish_file(p_file uuid, p_size bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f files;
BEGIN
  SELECT * INTO f FROM files WHERE id = p_file AND deleted_at IS NULL FOR UPDATE;
  IF f.id IS NULL THEN
    RAISE EXCEPTION 'file_not_found';
  ELSIF f.status = 'ready' THEN
    RETURN false;
  END IF;
  UPDATE files SET status = 'ready', size_bytes = p_size WHERE id = f.id;
  PERFORM log_client_work(f.workspace_id, f.project_id, 'file_added', 'file', f.id, f.uploaded_by,
    jsonb_build_object('name', f.name, 'byContact', f.uploaded_by_contact, 'client', f.visibility = 'client'),
    f.is_example);
  RETURN true;
END;
$$;--> statement-breakpoint

-- Deletes a file: owners and admins any, others their own uploads. Returns where it was kept, so
-- the server can remove it there too.
CREATE OR REPLACE FUNCTION public.delete_file(p_file uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f files;
BEGIN
  SELECT * INTO f FROM files WHERE id = p_file AND deleted_at IS NULL FOR UPDATE;
  IF f.id IS NULL OR NOT can_file(f.workspace_id, f.subject_type, f.client_id, f.project_id, 'files.write') THEN
    RAISE EXCEPTION 'file_not_found';
  ELSIF permission_scope(f.workspace_id, 'files.write') <> 'all' AND f.uploaded_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'file_not_yours';
  END IF;
  UPDATE files SET deleted_at = now() WHERE id = f.id;
  PERFORM log_client_work(f.workspace_id, f.project_id, 'file_deleted', 'file', f.id, auth.uid(),
    jsonb_build_object('name', f.name), f.is_example);
  RETURN f.storage_path;
END;
$$;--> statement-breakpoint

-- What the workspace's files take up, for anyone in it (the count includes files they can't see).
CREATE OR REPLACE FUNCTION public.storage_used(p_workspace uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(size_bytes), 0)::bigint FROM files
  WHERE workspace_id = p_workspace AND status = 'ready' AND deleted_at IS NULL
    AND (is_member(p_workspace) OR current_setting('role', true) = 'service_role');
$$;--> statement-breakpoint

-- The client's side: the files shared with them, and sending one for a project (always shared).
CREATE OR REPLACE FUNCTION public.portal_files(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id, 'name', f.name, 'mime', f.mime, 'sizeBytes', f.size_bytes, 'projectId', f.project_id,
    'project', p.name, 'todoId', f.todo_id, 'createdAt', f.created_at, 'storagePath', f.storage_path,
    'fromClient', f.uploaded_by_contact IS NOT NULL
  ) ORDER BY f.created_at DESC, f.id), '[]'::jsonb)
  FROM files f LEFT JOIN projects p ON p.id = f.project_id
  WHERE f.client_id = p_client AND is_client_contact_for(p_client)
    AND f.visibility = 'client' AND f.status = 'ready' AND f.deleted_at IS NULL
    AND file_live(f.subject_type, f.subject_id)
    AND (f.project_id IS NULL OR (p.deleted_at IS NULL AND p.status <> 'cancelled'))
    AND (f.subject_type <> 'invoice' OR EXISTS (
      SELECT 1 FROM invoices i WHERE i.id = f.subject_id AND i.status NOT IN ('draft', 'cancelled')));
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.portal_start_file(p_project uuid, p_todo uuid, p_name text, p_mime text, p_size bigint)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p projects;
  v_contact uuid := my_contact_on(p_project);
  v_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO p FROM projects WHERE id = p_project AND deleted_at IS NULL;
  IF p.id IS NULL OR v_contact IS NULL THEN
    RAISE EXCEPTION 'project_not_found';
  END IF;
  IF p_todo IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM client_todos WHERE id = p_todo AND project_id = p.id AND kind = 'upload') THEN
    RAISE EXCEPTION 'todo_not_found';
  END IF;
  INSERT INTO files (id, workspace_id, subject_type, subject_id, client_id, project_id, todo_id, name, mime,
      size_bytes, storage_path, visibility, uploaded_by_contact)
    VALUES (v_id, p.workspace_id, 'project', p.id, p.client_id, p.id, p_todo, btrim(p_name), p_mime, p_size, '',
      'client', v_contact);
  RETURN v_id;
END;
$$;--> statement-breakpoint

-- An upload the signed-in person started, whichever side they're on: to finish or try again.
CREATE OR REPLACE FUNCTION public.my_upload(p_file uuid)
RETURNS TABLE (id uuid, workspace_id uuid, storage_path text, mime text, size_bytes bigint, status file_status)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT f.id, f.workspace_id, f.storage_path, f.mime, f.size_bytes, f.status FROM files f
  WHERE f.id = p_file AND f.deleted_at IS NULL AND (
    (f.uploaded_by = auth.uid() AND can_file(f.workspace_id, f.subject_type, f.client_id, f.project_id, 'files.write'))
    OR (f.uploaded_by_contact IS NOT NULL AND f.uploaded_by_contact = my_contact_on(f.project_id)));
$$;--> statement-breakpoint

-- ---- Who reads and writes ----
ALTER TABLE forms ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE forms FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE form_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE form_requests FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE form_responses ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE form_responses FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE client_todos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE client_todos FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE files ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE files FORCE ROW LEVEL SECURITY;--> statement-breakpoint

REVOKE ALL ON forms, form_requests, form_responses, client_todos, files FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT ALL ON forms, form_requests, form_responses, client_todos, files TO service_role;--> statement-breakpoint
GRANT SELECT ON forms, form_requests, client_todos, files TO authenticated;--> statement-breakpoint
-- A draft is the client's own until they send it: the team's reads don't include it.
GRANT SELECT (id, workspace_id, request_id, answers, submitted_at, submitted_by, created_at)
  ON form_responses TO authenticated;--> statement-breakpoint
-- What a new row may say is checked by the triggers above and the policies below.
GRANT INSERT ON forms, client_todos, files TO authenticated;--> statement-breakpoint
GRANT UPDATE (name, about, content, deleted_at) ON forms TO authenticated;--> statement-breakpoint
GRANT UPDATE (title, detail, due_on) ON client_todos TO authenticated;--> statement-breakpoint
GRANT DELETE ON client_todos TO authenticated;--> statement-breakpoint
GRANT UPDATE (name, visibility) ON files TO authenticated;--> statement-breakpoint

-- Templates: read by whoever reads projects, changed by whoever may change every project.
CREATE POLICY forms_select ON forms FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('projects.read')));--> statement-breakpoint
CREATE POLICY forms_insert ON forms FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('projects.write', 'all')) AND created_by = auth.uid());--> statement-breakpoint
CREATE POLICY forms_update ON forms FOR UPDATE TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('projects.write', 'all')))
  WITH CHECK (workspace_id IN (SELECT permitted_workspaces('projects.write', 'all')));--> statement-breakpoint

-- Questionnaires and to-dos: like the project they're on.
CREATE POLICY form_requests_select ON form_requests FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('projects.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('projects.read', 'own')) AND owns_project(project_id)));--> statement-breakpoint
CREATE POLICY form_responses_select ON form_responses FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM form_requests r WHERE r.id = request_id));--> statement-breakpoint
CREATE POLICY client_todos_select ON client_todos FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('projects.read', 'all'))
    OR (workspace_id IN (SELECT permitted_workspaces('projects.read', 'own')) AND owns_project(project_id)));--> statement-breakpoint
CREATE POLICY client_todos_insert ON client_todos FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid() AND can_project(workspace_id, project_id, 'projects.write'));--> statement-breakpoint
CREATE POLICY client_todos_update ON client_todos FOR UPDATE TO authenticated
  USING (can_project(workspace_id, project_id, 'projects.write'))
  WITH CHECK (can_project(workspace_id, project_id, 'projects.write'));--> statement-breakpoint
-- What a client finished stays on record.
CREATE POLICY client_todos_delete ON client_todos FOR DELETE TO authenticated
  USING (done_at IS NULL AND kind <> 'answer' AND can_project(workspace_id, project_id, 'projects.write'));--> statement-breakpoint

CREATE POLICY files_select ON files FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT permitted_workspaces('files.read'))
    AND can_file(workspace_id, subject_type, client_id, project_id, 'files.read')
    AND file_live(subject_type, subject_id));--> statement-breakpoint
CREATE POLICY files_insert ON files FOR INSERT TO authenticated
  WITH CHECK (can_file(workspace_id, subject_type, client_id, project_id, 'files.write'));--> statement-breakpoint
CREATE POLICY files_update ON files FOR UPDATE TO authenticated
  USING (can_file(workspace_id, subject_type, client_id, project_id, 'files.write') AND deleted_at IS NULL)
  WITH CHECK (can_file(workspace_id, subject_type, client_id, project_id, 'files.write'));--> statement-breakpoint

-- Supabase lets every signed-in person call new functions by default, so each is listed here.
REVOKE ALL ON FUNCTION my_contact_on(uuid), valid_questionnaire(jsonb),
  log_client_work(uuid, uuid, text, text, uuid, uuid, jsonb, boolean), guard_form(), guard_form_request(),
  guard_form_response(), guard_client_todo(), guard_file(), files_follow(), check_form_request(),
  check_form_response(), check_client_todo(), place_file(), finish_file(uuid, bigint),
  send_questionnaire(uuid, uuid, uuid, text, jsonb, date, boolean), save_questionnaire_draft(uuid, jsonb),
  submit_questionnaire(uuid, jsonb), change_questionnaire(uuid, text, date), set_client_todo_done(uuid, boolean),
  portal_client_todos(uuid), portal_questionnaire(uuid), file_live(file_subject, uuid),
  can_file(uuid, file_subject, uuid, uuid, text), delete_file(uuid), storage_used(uuid), portal_files(uuid),
  portal_start_file(uuid, uuid, text, text, bigint), my_upload(uuid)
  FROM PUBLIC, anon, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION my_contact_on(uuid), valid_questionnaire(jsonb), file_live(file_subject, uuid),
  can_file(uuid, file_subject, uuid, uuid, text),
  send_questionnaire(uuid, uuid, uuid, text, jsonb, date, boolean), change_questionnaire(uuid, text, date),
  storage_used(uuid) TO authenticated, service_role;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION save_questionnaire_draft(uuid, jsonb), submit_questionnaire(uuid, jsonb),
  set_client_todo_done(uuid, boolean), portal_client_todos(uuid), portal_questionnaire(uuid), delete_file(uuid),
  portal_files(uuid), portal_start_file(uuid, uuid, text, text, bigint), my_upload(uuid) TO authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION finish_file(uuid, bigint) TO service_role;--> statement-breakpoint

-- ---- Storage ----
-- A private bucket, used only through links the server signs: no signed-in person or visitor reads
-- or writes its objects directly, whatever other policies are added later. Local Postgres has no
-- storage schema.
DO $$ BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit)
    VALUES ('files', 'files', false, 52428800)
    ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 52428800;
  EXECUTE 'DROP POLICY IF EXISTS files_bucket_server_only ON storage.objects';
  EXECUTE 'CREATE POLICY files_bucket_server_only ON storage.objects AS RESTRICTIVE FOR ALL
    TO anon, authenticated USING (bucket_id <> ''files'') WITH CHECK (bucket_id <> ''files'')';
END $$;
