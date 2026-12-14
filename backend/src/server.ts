import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import connectPgSimple from "connect-pg-simple";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express, { type ErrorRequestHandler, type Request, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import session from "express-session";
import { Pool } from "pg";
import type { AuthenticatedUser, PermissionModule, UserPermissions } from "./types";

dotenv.config({ path: [".env", "../.env"] });

const port = Number(process.env.PORT ?? 4000);
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error("SESSION_SECRET must be set to a random value of at least 32 characters.");
}
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be configured.");
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const app = express();
const PgSessionStore = connectPgSimple(session);
const production = process.env.NODE_ENV === "production";
const host = process.env.HOST ?? (production ? "0.0.0.0" : "127.0.0.1");

app.disable("x-powered-by");
app.set("trust proxy", production ? 1 : false);
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});
app.use(express.json({ limit: "32kb" }));
app.use(
  session({
    name: "convo.sid",
    secret: sessionSecret,
    store: new PgSessionStore({ pool, createTableIfMissing: true }),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: production,
      maxAge: 1000 * 60 * 60 * 24 * 7
    }
  })
);

const asyncRoute = (handler: RequestHandler): RequestHandler => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

const stringField = (value: unknown, min: number, max: number): value is string =>
  typeof value === "string" && value.trim().length >= min && value.trim().length <= max;
const createWorkspaceSlug = (companyName: string): string => {
  const base = companyName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 23) || "workspace";
  return `${base}-${randomBytes(4).toString("hex")}`;
};
const validDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const validEmail = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validWorkflowDefaults = (value: unknown): value is Record<string, string> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) &&
  ["todo", "in_progress", "done"].includes(String((value as Record<string, unknown>).taskStatus)) &&
  ["low", "medium", "high"].includes(String((value as Record<string, unknown>).taskPriority)) &&
  ["active", "planned", "completed", "on_hold"].includes(String((value as Record<string, unknown>).projectStatus));
const permissionModules: PermissionModule[] = ["overview", "tasks", "projects", "people", "settings"];
const validPermissions = (value: unknown): value is UserPermissions => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const permissions = value as Record<string, unknown>;
  if (Object.keys(permissions).length !== permissionModules.length) return false;
  return permissionModules.every((module) => {
    const permission = permissions[module];
    if (!permission || typeof permission !== "object" || Array.isArray(permission)) return false;
    const access = permission as Record<string, unknown>;
    return typeof access.view === "boolean" && typeof access.edit === "boolean" &&
      (!access.edit || access.view);
  });
};
const hashInviteToken = (token: string) => {
  return createHash("sha256").update(token).digest("hex");
};
const writeAudit = (
  organizationId: string,
  actorUserId: string | null,
  action: string,
  details: Record<string, unknown> = {}
) => pool.query(
  `INSERT INTO organization_audit_log (organization_id, actor_user_id, action, details)
   VALUES ($1, $2, $3, $4)`,
  [organizationId, actorUserId, action, details]
);

const getCsrfToken = (req: Request): string => {
  if (!req.session.csrfToken) req.session.csrfToken = randomBytes(32).toString("hex");
  return req.session.csrfToken;
};

const csrfProtection: RequestHandler = (req, res, next) => {
  const expected = req.session.csrfToken;
  const supplied = req.get("x-csrf-token");
  if (!expected || !supplied || expected.length !== supplied.length) {
    res.status(403).json({ error: "Your session has expired. Refresh and try again." });
    return;
  }
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  if (!timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    res.status(403).json({ error: "Your session has expired. Refresh and try again." });
    return;
  }
  next();
};

const requireAuth: RequestHandler = asyncRoute(async (req, res, next) => {
  if (!req.session.userId || !req.session.organizationId) {
    res.status(401).json({ error: "Please sign in to continue." });
    return;
  }
  const { rows } = await pool.query<AuthenticatedUser & { sessionTimeoutHours: number }>(
    `SELECT u.id, m.organization_id AS "organizationId", u.full_name AS name,
            u.email, m.role, m.permissions, o.session_timeout_hours AS "sessionTimeoutHours"
       FROM users u
       JOIN memberships m ON m.user_id = u.id
       JOIN organizations o ON o.id = m.organization_id
      WHERE u.id = $1 AND m.organization_id = $2 AND m.is_active = true`,
    [req.session.userId, req.session.organizationId]
  );
  const user = rows[0];
  if (user && !validPermissions(user.permissions)) {
    console.error("Invalid workspace permissions for authenticated membership:", user.id);
    res.status(500).json({ error: "Workspace access settings are invalid. Contact an administrator." });
    return;
  }
  if (!user || !req.session.authenticatedAt ||
      Date.now() - req.session.authenticatedAt > Number(user.sessionTimeoutHours) * 60 * 60 * 1000) {
    req.session.destroy((error) => {
      if (error) console.error("Could not clear stale session:", error);
    });
    res.status(401).json({ error: "Your session has expired or workspace access has changed. Please sign in again." });
    return;
  }
  const { sessionTimeoutHours: _sessionTimeoutHours, ...authenticatedUser } = user;
  req.user = authenticatedUser;
  next();
});

const requirePermission = (module: PermissionModule, level: keyof UserPermissions[PermissionModule]): RequestHandler =>
  (req, res, next) => {
    if (req.user?.role === "owner" || req.user?.role === "admin") {
      next();
      return;
    }
    if (req.user?.permissions[module][level]) {
      next();
      return;
    }
    res.status(403).json({ error: `You do not have ${level} access to ${module}.` });
  };

const authenticatedMutation = [requireAuth, csrfProtection] as const;
const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please try again later." }
});

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.get("/api/auth/csrf", (req, res) => res.json({ csrfToken: getCsrfToken(req) }));
app.use("/api/auth/login", authRateLimit);
app.use("/api/auth/signup", authRateLimit);

const establishSession = (req: Request, res: express.Response, user: AuthenticatedUser, timeoutHours = 168) => {
  req.session.regenerate((error) => {
    if (error) {
      console.error("Session regeneration failed:", error);
      res.status(500).json({ error: "Unable to start your session. Please try again." });
      return;
    }
    req.session.userId = user.id;
    req.session.organizationId = user.organizationId;
    req.session.csrfToken = randomBytes(32).toString("hex");
    req.session.authenticatedAt = Date.now();
    req.session.cookie.maxAge = 1000 * 60 * 60 * timeoutHours;
    req.session.save((saveError) => {
      if (saveError) {
        console.error("Session save failed:", saveError);
        res.status(500).json({ error: "Unable to start your session. Please try again." });
        return;
      }
      res.json({
        csrfToken: req.session.csrfToken,
        user
      });
    });
  });
};

app.post(
  "/api/auth/signup",
  csrfProtection,
  asyncRoute(async (req, res) => {
    const { name, email, password, companyName, inviteToken } = req.body ?? {};
    if (!stringField(name, 2, 120)) {
      res.status(400).json({ error: "Enter your name between 2 and 120 characters." });
      return;
    }
    if (!validEmail(email)) {
      res.status(400).json({ error: "Enter a valid email address." });
      return;
    }
    if ((inviteToken === undefined && !stringField(companyName, 2, 120)) ||
        (inviteToken !== undefined && !stringField(inviteToken, 20, 128))) {
      res.status(400).json({ error: "Provide a company name or a valid invitation." });
      return;
    }
    if (typeof password !== "string" || password.length < 10 || password.length > 128) {
      res.status(400).json({ error: "Choose a password between 10 and 128 characters." });
      return;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let organizationId: string;
      let role: "owner" | "admin" | "member" = "owner";
      let timeoutHours = 168;
      let invitationId: string | null = null;
      if (inviteToken !== undefined) {
        const inviteResult = await client.query<{ id: string; organization_id: string; role: "admin" | "member"; session_timeout_hours: number }>(
          `SELECT i.id, i.organization_id, i.role, o.session_timeout_hours
             FROM organization_invitations i
             JOIN organizations o ON o.id = i.organization_id
            WHERE i.token_hash = $1 AND lower(i.email) = lower($2)
              AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
            FOR UPDATE`,
          [hashInviteToken(inviteToken), email.trim()]
        );
        if (!inviteResult.rows[0]) {
          await client.query("ROLLBACK");
          res.status(400).json({ error: "This invitation is invalid, expired, or for a different email address." });
          return;
        }
        organizationId = inviteResult.rows[0].organization_id;
        role = inviteResult.rows[0].role;
        timeoutHours = inviteResult.rows[0].session_timeout_hours;
        invitationId = inviteResult.rows[0].id;
      } else {
        const organizationResult = await client.query<{ id: string }>(
          "INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id",
          [companyName.trim(), createWorkspaceSlug(companyName)]
        );
        organizationId = organizationResult.rows[0].id;
      }
      const passwordHash = await bcrypt.hash(password, 12);
      const userResult = await client.query<{ id: string; email: string; full_name: string }>(
        "INSERT INTO users (email, full_name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, full_name",
        [email.trim().toLowerCase(), name.trim(), passwordHash]
      );
      const userRow = userResult.rows[0];
      await client.query(
        "INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, $3)",
        [organizationId, userRow.id, role]
      );
      if (invitationId) {
        await client.query(
          "UPDATE organization_invitations SET accepted_at = now() WHERE id = $1",
          [invitationId]
        );
        await client.query(
          `INSERT INTO organization_audit_log (organization_id, actor_user_id, action, details)
           VALUES ($1, $2, 'member.invitation_accepted', $3)`,
          [organizationId, userRow.id, { email: email.trim().toLowerCase(), role }]
        );
      }
      await client.query("COMMIT");
      establishSession(req, res, {
        id: userRow.id,
        organizationId,
        name: userRow.full_name,
        email: userRow.email,
        role,
        permissions: {
          overview: { view: true, edit: true },
          tasks: { view: true, edit: true },
          projects: { view: true, edit: true },
          people: { view: true, edit: true },
          settings: { view: true, edit: true }
        }
      }, timeoutHours);
    } catch (error) {
      await client.query("ROLLBACK");
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error.code === "23505")
      ) {
        res.status(409).json({ error: "An account with that email already exists." });
        return;
      }
      throw error;
    } finally {
      client.release();
    }
  })
);

app.post(
  "/api/auth/login",
  csrfProtection,
  asyncRoute(async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== "string" || typeof password !== "string") {
      res.status(400).json({ error: "Enter your email and password." });
      return;
    }
    const { rows } = await pool.query<{
      id: string;
      email: string;
      full_name: string;
      password_hash: string;
      organization_id: string;
      role: "owner" | "admin" | "member";
      permissions: UserPermissions;
      session_timeout_hours: number;
    }>(
      `SELECT u.id, u.email, u.full_name, u.password_hash,
              m.organization_id, m.role, m.permissions, o.session_timeout_hours
         FROM users u
         JOIN memberships m ON m.user_id = u.id
         JOIN organizations o ON o.id = m.organization_id
         WHERE lower(u.email) = lower($1) AND m.is_active = true
         ORDER BY m.joined_at ASC
         LIMIT 1`,
      [email.trim()]
    );
    const candidate = rows[0];
    if (!candidate || !(await bcrypt.compare(password, candidate.password_hash))) {
      res.status(401).json({ error: "Email or password is incorrect." });
      return;
    }
    establishSession(req, res, {
      id: candidate.id,
      organizationId: candidate.organization_id,
      name: candidate.full_name,
      email: candidate.email,
      role: candidate.role,
      permissions: candidate.permissions
    }, candidate.session_timeout_hours);
  })
);

app.get(
  "/api/auth/me",
  (req, res, next) => {
    if (!req.session.userId || !req.session.organizationId) {
      res.json({ user: null });
      return;
    }
    next();
  },
  requireAuth,
  (req, res) => res.json({ user: req.user })
);

app.post("/api/auth/logout", ...authenticatedMutation, (req, res) => {
  req.session.destroy((error) => {
    if (error) {
      console.error("Session logout failed:", error);
      res.status(500).json({ error: "Unable to sign out. Please try again." });
      return;
    }
    res.clearCookie("convo.sid", {
      httpOnly: true,
      sameSite: "lax",
      secure: production
    });
    res.status(204).end();
  });
});

app.get(
  "/api/dashboard",
  requireAuth,
  requirePermission("overview", "view"),
  asyncRoute(async (req, res) => {
    const orgId = req.user!.organizationId;
    const [taskCounts, projectCounts, overdueCount, dueSoon] = await Promise.all([
      pool.query<{ status: string; count: string }>(
        "SELECT status, count(*)::text AS count FROM tasks WHERE organization_id = $1 GROUP BY status",
        [orgId]
      ),
      pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM projects WHERE organization_id = $1 AND status = 'active'",
        [orgId]
      ),
      pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM tasks WHERE organization_id = $1 AND status <> 'done' AND due_date < CURRENT_DATE",
        [orgId]
      ),
      pool.query(
        `SELECT id, title, status, priority, due_date::text AS "dueDate"
           FROM tasks WHERE organization_id = $1 AND status <> 'done'
             AND due_date >= CURRENT_DATE AND due_date <= CURRENT_DATE + 7
           ORDER BY due_date ASC LIMIT 5`,
        [orgId]
      )
    ]);
    const counts = Object.fromEntries(taskCounts.rows.map((row) => [row.status, Number(row.count)]));
    res.json({
      tasks: {
        total: Object.values(counts).reduce((sum, count) => sum + count, 0),
        todo: counts.todo ?? 0,
        inProgress: counts.in_progress ?? 0,
        done: counts.done ?? 0,
        overdue: Number(overdueCount.rows[0].count)
      },
      activeProjects: Number(projectCounts.rows[0].count),
      dueSoon: dueSoon.rows
    });
  })
);

app.get(
  "/api/tasks",
  requireAuth,
  requirePermission("tasks", "view"),
  asyncRoute(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "";
    if (status && !["todo", "in_progress", "done"].includes(status)) {
      res.status(400).json({ error: "Choose a valid task status." });
      return;
    }
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const { rows } = await pool.query(
      `SELECT t.id, t.title, t.description, t.status, t.priority,
              t.due_date::text AS "dueDate", t.created_at AS "createdAt",
              p.name AS "projectName", u.full_name AS "assigneeName"
         FROM tasks t
         LEFT JOIN projects p ON p.id = t.project_id AND p.organization_id = t.organization_id
         LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.organization_id = $1
          AND ($2 = '' OR t.status = $2)
          AND ($3 = '' OR t.title ILIKE '%' || $3 || '%' OR t.description ILIKE '%' || $3 || '%')
        ORDER BY CASE t.status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END,
                 t.due_date ASC NULLS LAST, t.created_at DESC
        LIMIT 200`,
      [req.user!.organizationId, status, search]
    );
    res.json({ tasks: rows });
  })
);

app.post(
  "/api/tasks",
  ...authenticatedMutation,
  requirePermission("tasks", "edit"),
  asyncRoute(async (req, res) => {
    const { title, description = "", projectId = null, dueDate = null } = req.body ?? {};
    const { rows: workflowRows } = await pool.query<{ taskStatus: string; taskPriority: string }>(
      "SELECT workflow_defaults->>'taskStatus' AS \"taskStatus\", workflow_defaults->>'taskPriority' AS \"taskPriority\" FROM organizations WHERE id = $1",
      [req.user!.organizationId]
    );
    const priority = req.body?.priority ?? workflowRows[0]?.taskPriority ?? "medium";
    if (!stringField(title, 1, 200) || !stringField(description, 0, 4000)) {
      res.status(400).json({ error: "Enter a task title and a description no longer than 4,000 characters." });
      return;
    }
    if (!["low", "medium", "high"].includes(priority)) {
      res.status(400).json({ error: "Choose a valid task priority." });
      return;
    }
    if (projectId !== null && typeof projectId !== "string") {
      res.status(400).json({ error: "Choose a valid project." });
      return;
    }
    if (dueDate !== null && !validDate(dueDate)) {
      res.status(400).json({ error: "Enter a valid due date." });
      return;
    }
    if (projectId) {
      const project = await pool.query(
        "SELECT 1 FROM projects WHERE id = $1 AND organization_id = $2",
        [projectId, req.user!.organizationId]
      );
      if (!project.rowCount) {
        res.status(400).json({ error: "That project is not available in this workspace." });
        return;
      }
    }
    const { rows } = await pool.query(
      `INSERT INTO tasks (organization_id, project_id, title, description, status, priority, due_date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, title, description, status, priority, due_date::text AS "dueDate"`,
      [req.user!.organizationId, projectId, title.trim(), description.trim(), workflowRows[0]?.taskStatus ?? "todo", priority, dueDate, req.user!.id]
    );
    res.status(201).json({ task: rows[0] });
  })
);

app.patch(
  "/api/tasks/:id",
  ...authenticatedMutation,
  requirePermission("tasks", "edit"),
  asyncRoute(async (req, res) => {
    const { status } = req.body ?? {};
    if (!["todo", "in_progress", "done"].includes(status)) {
      res.status(400).json({ error: "Choose a valid task status." });
      return;
    }
    const { rows } = await pool.query(
      `UPDATE tasks SET status = $1, updated_at = now()
        WHERE id = $2 AND organization_id = $3
        RETURNING id, title, description, status, priority, due_date::text AS "dueDate"`,
      [status, req.params.id, req.user!.organizationId]
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Task not found in this workspace." });
      return;
    }
    res.json({ task: rows[0] });
  })
);

app.get(
  "/api/projects",
  requireAuth,
  requirePermission("projects", "view"),
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT p.id, p.name, p.description, p.status, p.created_at AS "createdAt",
              count(t.id)::int AS "taskCount",
              count(t.id) FILTER (WHERE t.status = 'done')::int AS "completedTasks"
         FROM projects p
         LEFT JOIN tasks t ON t.project_id = p.id AND t.organization_id = p.organization_id
        WHERE p.organization_id = $1
        GROUP BY p.id
        ORDER BY p.created_at DESC`,
      [req.user!.organizationId]
    );
    res.json({ projects: rows });
  })
);

app.post(
  "/api/projects",
  ...authenticatedMutation,
  requirePermission("projects", "edit"),
  asyncRoute(async (req, res) => {
    const { name, description = "" } = req.body ?? {};
    if (!stringField(name, 1, 120) || !stringField(description, 0, 2000)) {
      res.status(400).json({ error: "Enter a project name and a description no longer than 2,000 characters." });
      return;
    }
    const { rows: workflowRows } = await pool.query<{ projectStatus: string }>(
      "SELECT workflow_defaults->>'projectStatus' AS \"projectStatus\" FROM organizations WHERE id = $1",
      [req.user!.organizationId]
    );
    const { rows } = await pool.query(
      `INSERT INTO projects (organization_id, name, description, status)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, description, status, created_at AS "createdAt"`,
      [req.user!.organizationId, name.trim(), description.trim(), workflowRows[0]?.projectStatus ?? "active"]
    );
    res.status(201).json({ project: { ...rows[0], taskCount: 0, completedTasks: 0 } });
  })
);

app.get(
  "/api/team",
  requireAuth,
  requirePermission("people", "view"),
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name AS name, u.email, m.role, m.is_active AS "isActive",
              m.work_status AS "workStatus", m.status_message AS "statusMessage",
              CASE WHEN $2 IN ('owner', 'admin') THEN m.permissions ELSE NULL END AS permissions,
              m.joined_at AS "joinedAt",
              count(t.id)::int AS "openTasks"
         FROM memberships m
         JOIN users u ON u.id = m.user_id
         LEFT JOIN tasks t ON t.assignee_id = u.id AND t.organization_id = m.organization_id AND t.status <> 'done'
        WHERE m.organization_id = $1
        GROUP BY u.id, m.role, m.is_active, m.work_status, m.status_message, m.permissions, m.joined_at
        ORDER BY m.is_active DESC, CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.full_name`,
      [req.user!.organizationId, req.user!.role]
    );
    res.json({ members: rows });
  })
);

app.patch(
  "/api/team/me/status",
  ...authenticatedMutation,
  asyncRoute(async (req, res) => {
    const { workStatus, statusMessage = "" } = req.body ?? {};
    if (!["available", "focused", "away", "offline"].includes(workStatus) ||
        !stringField(statusMessage, 0, 80)) {
      res.status(400).json({ error: "Choose an availability status and a message up to 80 characters." });
      return;
    }
    await pool.query(
      `UPDATE memberships SET work_status = $1, status_message = $2
        WHERE organization_id = $3 AND user_id = $4`,
      [workStatus, statusMessage.trim(), req.user!.organizationId, req.user!.id]
    );
    await writeAudit(req.user!.organizationId, req.user!.id, "member.work_status_updated", { workStatus });
    res.json({ workStatus, statusMessage: statusMessage.trim() });
  })
);

app.patch(
  "/api/team/:id",
  ...authenticatedMutation,
  requirePermission("people", "edit"),
  asyncRoute(async (req, res) => {
    const { role, isActive, permissions } = req.body ?? {};
    if ((role !== undefined && !["admin", "member"].includes(role)) ||
        (isActive !== undefined && typeof isActive !== "boolean") ||
        (permissions !== undefined && !validPermissions(permissions)) ||
        (role === undefined && isActive === undefined && permissions === undefined)) {
      res.status(400).json({ error: "Choose a valid member role or active state." });
      return;
    }
    const privilegedChange = role !== undefined || permissions !== undefined;
    if (privilegedChange && req.user!.role !== "owner" && req.user!.role !== "admin") {
      res.status(403).json({ error: "Only workspace admins can change roles or individual permissions." });
      return;
    }
    if (req.params.id === req.user!.id && isActive === false) {
      res.status(400).json({ error: "You cannot deactivate your own workspace access." });
      return;
    }
    const memberResult = await pool.query<{ role: string; permissions: UserPermissions }>(
      "SELECT role, permissions FROM memberships WHERE organization_id = $1 AND user_id = $2",
      [req.user!.organizationId, req.params.id]
    );
    const member = memberResult.rows[0];
    if (!member) {
      res.status(404).json({ error: "Member not found in this workspace." });
      return;
    }
    if (member.role === "owner") {
      res.status(400).json({ error: "Owner access cannot be changed here." });
      return;
    }
    if (!privilegedChange && req.user!.role !== "owner" && req.user!.role !== "admin" && member.role !== "member") {
      res.status(403).json({ error: "Member access controls cannot be used to deactivate workspace admins." });
      return;
    }
    if (permissions !== undefined && member.role !== "member") {
      res.status(400).json({ error: "Individual permissions can only be set for members." });
      return;
    }
    if (permissions !== undefined && req.user!.role !== "owner" && req.user!.role !== "admin") {
      res.status(403).json({ error: "Only workspace admins can set member permissions." });
      return;
    }
    if (req.user!.role === "admin" && member.role !== "member") {
      res.status(403).json({ error: "Admins can manage member accounts, but not other admins." });
      return;
    }
    if (req.user!.role === "admin" && role === "admin") {
      res.status(403).json({ error: "Only the workspace owner can grant admin access." });
      return;
    }
    const { rows } = await pool.query(
      `UPDATE memberships
          SET role = COALESCE($1, role), is_active = COALESCE($2, is_active),
              permissions = COALESCE($3, permissions)
        WHERE organization_id = $4 AND user_id = $5
        RETURNING role, is_active AS "isActive"`,
      [role ?? null, isActive ?? null, permissions ?? null, req.user!.organizationId, req.params.id]
    );
    await writeAudit(req.user!.organizationId, req.user!.id, "member.access_updated", {
      memberId: req.params.id, role: rows[0].role, isActive: rows[0].isActive,
      permissionsChanged: permissions !== undefined,
      changedModules: permissions
        ? permissionModules.filter((module) =>
          JSON.stringify(permissions[module]) !== JSON.stringify(member.permissions[module]))
        : []
    });
    res.json({ member: rows[0] });
  })
);

app.get(
  "/api/invitations/preview",
  asyncRoute(async (req, res) => {
    const token = req.query.token;
    if (typeof token !== "string" || token.length < 20 || token.length > 128) {
      res.status(400).json({ error: "This invitation link is invalid." });
      return;
    }
    const { rows } = await pool.query(
      `SELECT o.name AS "companyName", i.email, i.role
         FROM organization_invitations i
         JOIN organizations o ON o.id = i.organization_id
        WHERE i.token_hash = $1 AND i.accepted_at IS NULL
          AND i.revoked_at IS NULL AND i.expires_at > now()`,
      [hashInviteToken(token)]
    );
    if (!rows[0]) {
      res.status(404).json({ error: "This invitation is invalid or has expired." });
      return;
    }
    res.json({ invitation: rows[0] });
  })
);

app.post(
  "/api/invitations",
  ...authenticatedMutation,
  requirePermission("people", "edit"),
  asyncRoute(async (req, res) => {
    const { email, role = "member" } = req.body ?? {};
    if (!validEmail(email) || !["admin", "member"].includes(role)) {
      res.status(400).json({ error: "Enter a valid work email and invitation role." });
      return;
    }
    if (role === "admin" && req.user!.role !== "owner") {
      res.status(403).json({ error: "Only the workspace owner can invite an admin." });
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();
    await pool.query(
      `UPDATE organization_invitations SET revoked_at = now()
        WHERE organization_id = $1 AND lower(email) = $2
          AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= now()`,
      [req.user!.organizationId, normalizedEmail]
    );
    const [existingMember, pendingInvite] = await Promise.all([
      pool.query(
        `SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.organization_id = $1 AND lower(u.email) = $2 AND m.is_active = true`,
        [req.user!.organizationId, normalizedEmail]
      ),
      pool.query(
        `SELECT 1 FROM organization_invitations
          WHERE organization_id = $1 AND lower(email) = $2
            AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()`,
        [req.user!.organizationId, normalizedEmail]
      )
    ]);
    if (existingMember.rowCount) {
      res.status(409).json({ error: "That person is already a workspace member." });
      return;
    }
    if (pendingInvite.rowCount) {
      res.status(409).json({ error: "An active invitation already exists for that email." });
      return;
    }
    const token = randomBytes(32).toString("base64url");
    const { rows } = await pool.query(
      `INSERT INTO organization_invitations
        (organization_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + interval '7 days')
       RETURNING id, email, role, expires_at AS "expiresAt"`,
      [req.user!.organizationId, normalizedEmail, role, hashInviteToken(token), req.user!.id]
    );
    await writeAudit(req.user!.organizationId, req.user!.id, "member.invitation_created", {
      email: normalizedEmail, role
    });
    const origin = req.get("origin") ?? `${req.protocol}://${req.get("host")}`;
    res.status(201).json({
      invitation: rows[0],
      inviteUrl: `${origin}/?invite=${encodeURIComponent(token)}`
    });
  })
);

app.get(
  "/api/invitations",
  requireAuth,
  requirePermission("people", "view"),
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, email, role, created_at AS "createdAt", expires_at AS "expiresAt"
         FROM organization_invitations
        WHERE organization_id = $1 AND accepted_at IS NULL
          AND revoked_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC`,
      [req.user!.organizationId]
    );
    res.json({ invitations: rows });
  })
);

app.patch(
  "/api/invitations/:id/revoke",
  ...authenticatedMutation,
  requirePermission("people", "edit"),
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE organization_invitations SET revoked_at = now()
        WHERE id = $1 AND organization_id = $2 AND accepted_at IS NULL
          AND revoked_at IS NULL AND (role = 'member' OR $3 = 'owner')
        RETURNING id, email`,
      [req.params.id, req.user!.organizationId, req.user!.role]
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Invitation not found or cannot be revoked." });
      return;
    }
    await writeAudit(req.user!.organizationId, req.user!.id, "member.invitation_revoked", { email: rows[0].email });
    res.json({ revoked: true });
  })
);

app.post(
  "/api/invitations/accept",
  ...authenticatedMutation,
  asyncRoute(async (req, res) => {
    const { token } = req.body ?? {};
    if (!stringField(token, 20, 128)) {
      res.status(400).json({ error: "This invitation link is invalid." });
      return;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query<{ id: string; organization_id: string; role: AuthenticatedUser["role"]; session_timeout_hours: number }>(
        `SELECT i.id, i.organization_id, i.role, o.session_timeout_hours
           FROM organization_invitations i
           JOIN organizations o ON o.id = i.organization_id
          WHERE i.token_hash = $1 AND lower(i.email) = lower($2)
            AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
          FOR UPDATE`,
        [hashInviteToken(token), req.user!.email]
      );
      const invitation = rows[0];
      if (!invitation) {
        await client.query("ROLLBACK");
        res.status(400).json({ error: "This invitation is invalid, expired, or for a different email address." });
        return;
      }
      const membershipResult = await client.query<{ permissions: UserPermissions }>(
        `INSERT INTO memberships (organization_id, user_id, role, is_active)
         VALUES ($1, $2, $3, true)
         ON CONFLICT (organization_id, user_id)
         DO UPDATE SET role = EXCLUDED.role, is_active = true
         RETURNING permissions`,
        [invitation.organization_id, req.user!.id, invitation.role]
      );
      await client.query("UPDATE organization_invitations SET accepted_at = now() WHERE id = $1", [invitation.id]);
      await client.query(
        `INSERT INTO organization_audit_log (organization_id, actor_user_id, action, details)
         VALUES ($1, $2, 'member.invitation_accepted', $3)`,
        [invitation.organization_id, req.user!.id, { email: req.user!.email, role: invitation.role }]
      );
      await client.query("COMMIT");
      req.session.organizationId = invitation.organization_id;
      req.session.authenticatedAt = Date.now();
      req.session.cookie.maxAge = 1000 * 60 * 60 * invitation.session_timeout_hours;
      req.session.save((error) => {
        if (error) {
          console.error("Invitation session update failed:", error);
          res.status(500).json({ error: "Invitation accepted, but the workspace session could not be updated." });
          return;
        }
        res.json({
          user: {
            ...req.user,
            organizationId: invitation.organization_id,
            role: invitation.role,
            permissions: membershipResult.rows[0].permissions
          },
          csrfToken: req.session.csrfToken
        });
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  })
);

app.get(
  "/api/settings",
  requireAuth,
  requirePermission("settings", "view"),
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT name, tagline, website, support_email AS "supportEmail",
              locale, timezone, workflow_defaults AS "workflowDefaults",
              session_timeout_hours AS "sessionTimeoutHours",
              theme, previous_theme AS "previousTheme"
         FROM organizations WHERE id = $1`,
      [req.user!.organizationId]
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Workspace not found." });
      return;
    }
    res.json({ settings: rows[0] });
  })
);

app.get(
  "/api/workspace",
  requireAuth,
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT name, locale, theme,
              workflow_defaults->>'taskPriority' AS "taskPriority"
         FROM organizations WHERE id = $1`,
      [req.user!.organizationId]
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Workspace not found." });
      return;
    }
    res.json({ workspace: rows[0] });
  })
);

app.get(
  "/api/audit",
  requireAuth,
  requirePermission("settings", "view"),
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT a.id, a.action, a.details, a.created_at AS "createdAt",
              u.full_name AS "actorName", u.email AS "actorEmail"
         FROM organization_audit_log a
         LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.organization_id = $1
        ORDER BY a.created_at DESC
        LIMIT 100`,
      [req.user!.organizationId]
    );
    res.json({ events: rows });
  })
);

const validTheme = (theme: unknown): theme is Record<string, unknown> => {
  if (!theme || typeof theme !== "object" || Array.isArray(theme)) return false;
  const value = theme as Record<string, unknown>;
  return (
    ["lavender", "mint", "peach", "coral", "aqua", "blue"].includes(String(value.accent)) &&
    Number.isInteger(value.glassIntensity) && Number(value.glassIntensity) >= 20 && Number(value.glassIntensity) <= 70 &&
    Number.isInteger(value.blur) && Number(value.blur) >= 0 && Number(value.blur) <= 28 &&
    Number.isInteger(value.clayShadows) && Number(value.clayShadows) >= 0 && Number(value.clayShadows) <= 80 &&
    Number.isInteger(value.radius) && Number(value.radius) >= 12 && Number(value.radius) <= 30 &&
    ["mist", "cloud", "dusk"].includes(String(value.background)) &&
    ["glass", "solid"].includes(String(value.sidebar)) &&
    typeof value.animation === "boolean" &&
    ["light", "dark"].includes(String(value.mode))
  );
};

app.patch(
  "/api/settings",
  ...authenticatedMutation,
  requirePermission("settings", "edit"),
  asyncRoute(async (req, res) => {
    const {
      name, tagline, website, supportEmail, locale, timezone, workflowDefaults, sessionTimeoutHours, theme
    } = req.body ?? {};
    if (Object.keys(req.body ?? {}).length === 0) {
      res.status(400).json({ error: "Provide at least one organization setting to update." });
      return;
    }
    if (name !== undefined && !stringField(name, 2, 120)) {
      res.status(400).json({ error: "Company name must be between 2 and 120 characters." });
      return;
    }
    if (theme !== undefined && !validTheme(theme)) {
      res.status(400).json({ error: "Theme settings are outside the supported accessible range." });
      return;
    }
    if (tagline !== undefined && !stringField(tagline, 0, 160)) {
      res.status(400).json({ error: "Tagline must be 160 characters or fewer." });
      return;
    }
    if (website !== undefined) {
      let validWebsite = typeof website === "string" && website === "";
      if (typeof website === "string" && website !== "") {
        try {
          const parsed = new URL(website);
          validWebsite = ["http:", "https:"].includes(parsed.protocol);
        } catch {
          validWebsite = false;
        }
      }
      if (typeof website !== "string" || website.length > 200 || !validWebsite) {
        res.status(400).json({ error: "Enter a valid company website starting with https://." });
        return;
      }
    }
    if (supportEmail !== undefined && supportEmail !== "" && !validEmail(supportEmail)) {
      res.status(400).json({ error: "Enter a valid support email address." });
      return;
    }
    if (locale !== undefined && !["en-US", "en-GB", "fr-FR", "de-DE", "es-ES"].includes(locale)) {
      res.status(400).json({ error: "Choose a supported workspace locale." });
      return;
    }
    if (timezone !== undefined) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: timezone });
      } catch {
        res.status(400).json({ error: "Choose a valid time zone." });
        return;
      }
    }
    if (workflowDefaults !== undefined && !validWorkflowDefaults(workflowDefaults)) {
      res.status(400).json({ error: "Choose valid task and project workflow defaults." });
      return;
    }
    if (sessionTimeoutHours !== undefined && ![8, 24, 72, 168].includes(sessionTimeoutHours)) {
      res.status(400).json({ error: "Choose a supported session timeout." });
      return;
    }
    const { rows } = await pool.query(
      `UPDATE organizations
          SET name = COALESCE($1, name),
              tagline = COALESCE($2, tagline),
              website = COALESCE($3, website),
              support_email = COALESCE($4, support_email),
              locale = COALESCE($5, locale),
              timezone = COALESCE($6, timezone),
              workflow_defaults = COALESCE($7, workflow_defaults),
              theme = COALESCE($8, theme),
              previous_theme = CASE WHEN $8 IS NOT NULL THEN theme ELSE previous_theme END,
              session_timeout_hours = COALESCE($9, session_timeout_hours)
        WHERE id = $10
        RETURNING name, tagline, website, support_email AS "supportEmail",
                  locale, timezone, workflow_defaults AS "workflowDefaults",
                  session_timeout_hours AS "sessionTimeoutHours",
                  theme, previous_theme AS "previousTheme"`,
      [
        name?.trim() ?? null, tagline?.trim() ?? null, website ?? null,
        supportEmail?.trim() ?? null, locale ?? null, timezone ?? null,
        workflowDefaults ?? null, theme ?? null, sessionTimeoutHours ?? null,
        req.user!.organizationId
      ]
    );
    await writeAudit(req.user!.organizationId, req.user!.id, "organization.settings_updated", {
      fields: Object.keys(req.body).filter((field) =>
        ["name", "tagline", "website", "supportEmail", "locale", "timezone", "workflowDefaults", "sessionTimeoutHours", "theme"].includes(field)
      )
    });
    res.json({ settings: rows[0] });
  })
);

app.post(
  "/api/settings/theme/restore",
  ...authenticatedMutation,
  requirePermission("settings", "edit"),
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE organizations
          SET theme = previous_theme, previous_theme = theme
        WHERE id = $1 AND previous_theme IS NOT NULL
        RETURNING name, tagline, website, support_email AS "supportEmail",
                  locale, timezone, workflow_defaults AS "workflowDefaults",
                  session_timeout_hours AS "sessionTimeoutHours",
                  theme, previous_theme AS "previousTheme"`,
      [req.user!.organizationId]
    );
    if (!rows[0]) {
      res.status(409).json({ error: "There is no saved theme to restore." });
      return;
    }
    await writeAudit(req.user!.organizationId, req.user!.id, "organization.theme_restored");
    res.json({ settings: rows[0] });
  })
);

if (production) {
  const frontendDirectory = resolve(__dirname, "../../frontend/dist");
  if (!existsSync(frontendDirectory)) {
    throw new Error(`Built frontend assets were not found at ${frontendDirectory}.`);
  }
  app.use(express.static(frontendDirectory, { index: false }));
  app.get("*", (req, res, next) => {
    if (req.path === "/api" || req.path.startsWith("/api/")) {
      next();
      return;
    }
    res.sendFile(resolve(frontendDirectory, "index.html"), (error) => {
      if (error) next(error);
    });
  });
}

const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  console.error("Unhandled API error:", error);
  if (res.headersSent) return;
  res.status(500).json({ error: "Something went wrong. Please try again." });
};
app.use(errorHandler);

const server = app.listen(port, host, () => {
  console.log(`CONVO TASK API listening on http://localhost:${port}`);
});

const shutdown = () => {
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
