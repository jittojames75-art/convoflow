import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Activity, AlertCircle, ArrowRight, ArrowUpRight, CalendarDays, Check, CheckCheck, Clock3,
  ChevronDown, Command, Copy, FolderKanban, LayoutDashboard,
  ListTodo, LogOut, Menu, Plus, Search, Settings2, ShieldCheck, Sparkles, UserPlus, Users, X
} from "lucide-react";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { acceptInvitation, api, defaultTheme, initializeSession, signIn, signUp, type PermissionModule, type Project, type Settings, type Task, type Theme, type User, type UserPermissions } from "./api";

type DashboardData = {
  tasks: { total: number; todo: number; inProgress: number; done: number; overdue: number };
  activeProjects: number;
  dueSoon: Task[];
};
type Member = {
  id: string; name: string; email: string; role: "owner" | "admin" | "member";
  isActive: boolean; workStatus: "available" | "focused" | "away" | "offline";
  statusMessage: string; openTasks: number; joinedAt: string; permissions?: UserPermissions;
};
type WorkspaceInfo = { name: string; locale: string; theme: Theme; taskPriority: Task["priority"] };
type Notice = { tone: "success" | "error"; message: string };
type Invitation = { id: string; email: string; role: "admin" | "member"; expiresAt: string };
type AuditEvent = { id: number; action: string; details: Record<string, unknown>; createdAt: string; actorName: string | null; actorEmail: string | null };

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState("");
  const initializationStarted = useRef(false);

  useEffect(() => {
    if (initializationStarted.current) return;
    initializationStarted.current = true;
    initializeSession()
      .then(setUser)
      .catch((error: unknown) => setBootError(error instanceof Error ? error.message : "Could not connect to the workspace."))
      .finally(() => setBooting(false));
  }, []);

  if (booting) return <div className="boot-screen"><div className="brand-mark brand-logo"><img src="/convosis-logo.png" alt="Convosis" /></div><div className="skeleton-line" /></div>;
  if (bootError) return <div className="boot-screen"><GlassCard className="error-card"><h2>Workspace unavailable</h2><p>{bootError}</p><button className="button button-primary" onClick={() => window.location.reload()}>Try again</button></GlassCard></div>;
  if (!user) return <AuthScreen onAuthenticated={setUser} />;

  return <Workspace user={user} onSignedOut={() => setUser(null)} />;
}

function GlassCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`glass-card ${className}`}>{children}</section>;
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: (user: User) => void }) {
  const location = useLocation();
  const inviteToken = new URLSearchParams(location.search).get("invite") ?? "";
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState({ name: "", email: "", password: "", companyName: "" });
  const [invitation, setInvitation] = useState<{ companyName: string; email: string; role: string } | null>(null);

  useEffect(() => {
    if (!inviteToken) return;
    api.get<{ invitation: { companyName: string; email: string; role: string } }>(
      `/api/invitations/preview?token=${encodeURIComponent(inviteToken)}`
    ).then(({ invitation: details }) => {
      setInvitation(details);
      setFields((current) => ({ ...current, email: details.email }));
    }).catch((problem: unknown) => setError(problem instanceof Error ? problem.message : "This invitation link is no longer available."));
  }, [inviteToken]);

  const update = (key: keyof typeof fields, value: string) =>
    setFields((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (mode === "signup") {
        const result = await signUp({ ...fields, inviteToken: inviteToken || undefined });
        onAuthenticated(result.user);
      } else {
        const user = await signIn({ email: fields.email, password: fields.password });
        onAuthenticated(inviteToken ? await acceptInvitation(inviteToken) : user);
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "We couldn't complete your request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-orb auth-orb-one" /><div className="auth-orb auth-orb-two" />
      <div className="auth-brand"><div className="brand-mark brand-logo"><img src="/convosis-logo.png" alt="Convosis" /></div><span>ConvoFlow</span></div>
      <div className="auth-layout">
        <div className="auth-intro">
          <span className="eyebrow"><Sparkles size={14} /> A LITTLE MORE IN FLOW</span>
          <h1>Make room for<br /><em>great work.</em></h1>
          <p>One calm place for your team to see what matters, move work forward, and celebrate the little wins.</p>
          <div className="auth-proof"><div className="proof-mark"><Sparkles size={16} /></div><div><strong>Thoughtfully built for teams.</strong><small>By Convosis Technologies</small></div></div>
        </div>
        <GlassCard className="auth-card">
          <div className="auth-card-head"><span className="eyebrow">{invitation ? "YOU'RE INVITED" : mode === "signup" ? "YOUR NEW WORKSPACE" : "WELCOME BACK"}</span><h2>{invitation ? `Join ${invitation.companyName}.` : mode === "signup" ? "Start with a little clarity." : "Pick up where you left off."}</h2><p>{invitation ? `Invitation for ${invitation.email} · ${invitation.role}` : mode === "signup" ? "Create your company workspace in a minute." : "Sign in to your team's workspace."}</p></div>
          <form onSubmit={submit} className="stack-form">
            {mode === "signup" && <>
              <label>Your name<input autoComplete="name" required minLength={2} maxLength={120} value={fields.name} onChange={(e) => update("name", e.target.value)} placeholder="Alex Morgan" /></label>
              {!invitation && <label>Company name<input required minLength={2} maxLength={120} value={fields.companyName} onChange={(e) => update("companyName", e.target.value)} placeholder="Convosis Technologies" /></label>}
            </>}
            <label>Work email<input type="email" autoComplete="email" required value={fields.email} readOnly={Boolean(invitation)} onChange={(e) => update("email", e.target.value)} placeholder="you@company.com" /></label>
            <label>Password<input type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 10 : 1} maxLength={128} value={fields.password} onChange={(e) => update("password", e.target.value)} placeholder={mode === "signup" ? "At least 10 characters" : "Your password"} /></label>
            {error && <div className="form-error" role="alert">{error}</div>}
            <button type="submit" className="button button-primary auth-submit" disabled={busy}>{busy ? "One moment..." : mode === "signup" ? "Create my workspace" : "Sign in"}<ArrowRight size={17} /></button>
          </form>
          <div className="auth-switch">{mode === "signup" ? "Already have a workspace?" : "New to ConvoFlow?"}<button onClick={() => { setError(""); setMode(mode === "signup" ? "login" : "signup"); }}> {mode === "signup" ? "Sign in" : invitation ? "Create an account" : "Create a workspace"}</button></div>
          <div className="auth-secure"><ShieldCheck size={14} /> Your workspace data stays yours.</div>
        </GlassCard>
      </div>
      <footer className="auth-footer">© 2026 Convosis Technologies <span>Thoughtful work starts here.</span></footer>
    </main>
  );
}

const navItems = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true, module: "overview" as const },
  { to: "/tasks", label: "My tasks", icon: ListTodo, module: "tasks" as const },
  { to: "/projects", label: "Projects", icon: FolderKanban, module: "projects" as const },
  { to: "/team", label: "People", icon: Users, module: "people" as const },
  { to: "/settings", label: "Workspace settings", icon: Settings2, module: "settings" as const }
];

function hasPermission(user: User, module: PermissionModule, level: "view" | "edit" = "view") {
  return user.role === "owner" || user.role === "admin" || user.permissions[module][level];
}

function AccessDenied() {
  return <GlassCard className="error-card"><h2>Access restricted</h2><p>Your workspace administrator has not granted access to this area.</p></GlassCard>;
}

function Workspace({ user, onSignedOut }: { user: User; onSignedOut: () => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [workspaceInfo, setWorkspaceInfo] = useState<WorkspaceInfo | null>(null);
  const [previewTheme, setPreviewTheme] = useState<Theme | null>(null);
  const [taskRefreshKey, setTaskRefreshKey] = useState(0);
  const [mobileNav, setMobileNav] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [search, setSearch] = useState("");
  const [quickCreate, setQuickCreate] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const showNotice = useCallback((next: Notice) => {
    setNotice(next);
    window.setTimeout(() => setNotice(null), 3600);
  }, []);

  useEffect(() => {
    api.get<{ workspace: WorkspaceInfo }>("/api/workspace")
      .then(({ workspace }) => setWorkspaceInfo(workspace))
      .catch((error: unknown) => showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't load workspace details." }));
    if (hasPermission(user, "settings", "view")) {
      api.get<{ settings: Settings }>("/api/settings")
        .then(({ settings: data }) => { setSettings(data); setPreviewTheme(data.theme); })
        .catch((error: unknown) => showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't load workspace settings." }));
    }
  }, [showNotice, user]);

  useEffect(() => {
    setMobileNav(false);
  }, [location.pathname]);

  useEffect(() => {
    if (location.pathname !== "/settings") setPreviewTheme(settings?.theme ?? workspaceInfo?.theme ?? null);
  }, [location.pathname, settings, workspaceInfo]);
  useEffect(() => {
    const locale = settings?.locale ?? workspaceInfo?.locale;
    if (locale) document.documentElement.lang = locale;
  }, [settings?.locale, workspaceInfo?.locale]);

  const pageTitle = navItems.find((item) => item.to === location.pathname)?.label ?? "Overview";
  const visibleNavItems = navItems.filter((item) => hasPermission(user, item.module, "view"));
  const fallbackPath = visibleNavItems[0]?.to ?? "/access-denied";
  const currentTheme = previewTheme ?? settings?.theme ?? workspaceInfo?.theme;
  const orgName = workspaceInfo?.name ?? settings?.name ?? "Your workspace";
  const orgInitials = orgName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const logout = async () => {
    try {
      await api.logout();
      onSignedOut();
      navigate("/");
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Unable to sign out." });
    }
  };

  return (
    <div className={`app-shell theme-${currentTheme?.mode ?? "light"} bg-${currentTheme?.background ?? "mist"} accent-${currentTheme?.accent ?? "lavender"}`} style={currentTheme ? themeVars(currentTheme) : undefined}>
      <div className="ambient ambient-a" /><div className="ambient ambient-b" />
      {mobileNav && <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""} ${currentTheme?.sidebar === "solid" ? "sidebar-solid" : ""}`}>
        <Link className="sidebar-brand" to="/"><div className="brand-mark brand-logo"><img src="/convosis-logo.png" alt="Convosis" /></div><div><strong>ConvoFlow</strong><small>TEAM WORKSPACE</small></div></Link>
        <button className="workspace-switch" onClick={() => navigate(hasPermission(user, "settings", "view") ? "/settings" : fallbackPath)} title="Open workspace settings"><span className="workspace-avatar">{orgInitials}</span><span className="workspace-info"><strong>{orgName}</strong><small>Team workspace</small></span><ChevronDown size={15} /></button>
        <div className="nav-caption">WORKSPACE</div>
        <nav className="side-nav" aria-label="Workspace navigation">{visibleNavItems.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} title={label} className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}><span className="nav-icon"><Icon size={20} strokeWidth={1.8} /></span><span className="nav-label">{label}</span></NavLink>)}</nav>
        <div className="sidebar-bottom"><div className="sidebar-tip"><div className="tip-icon"><Sparkles size={16} /></div><strong>Small steps add up.</strong><span>Keep the next thing moving.</span>{hasPermission(user, "tasks", "view") && <button onClick={() => navigate("/tasks")}>See my tasks <ArrowRight size={13} /></button>}</div><div className="sidebar-user"><div className="avatar avatar-small">{initials(user.name)}</div><div className="sidebar-user-info"><strong>{user.name}</strong><small>{user.role}</small></div><button className="icon-button logout-button" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={16} /></button></div></div>
      </aside>
      <div className="main-column">
        <header className="topbar glass-surface">
          <div className="topbar-leading"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={19} /></button><div className="breadcrumbs"><span>Workspace</span><span className="crumb-slash">/</span><strong>{pageTitle}</strong></div></div>
          <div className="topbar-actions">{hasPermission(user, "tasks", "view") && <label className="search-box"><Search size={16} /><input value={search} onChange={(event) => { setSearch(event.target.value); if (event.target.value && location.pathname !== "/tasks") navigate("/tasks"); }} placeholder="Search tasks..." aria-label="Search tasks" /></label>}{hasPermission(user, "tasks", "edit") && <button className="button button-primary quick-create" onClick={() => setQuickCreate(true)}><Plus size={16} /><span>New task</span></button>}<div className="header-avatar" title={user.name}>{initials(user.name)}</div></div>
        </header>
        <main className="page-content"><Routes>
          <Route path="/" element={hasPermission(user, "overview", "view") ? <Dashboard user={user} showNotice={showNotice} onCreateTask={() => setQuickCreate(true)} refreshKey={taskRefreshKey} canViewTasks={hasPermission(user, "tasks", "view")} canEditTasks={hasPermission(user, "tasks", "edit")} /> : <Navigate to={fallbackPath} replace />} />
          <Route path="/tasks" element={hasPermission(user, "tasks", "view") ? <Tasks search={search} showNotice={showNotice} onCreateTask={() => setQuickCreate(true)} refreshKey={taskRefreshKey} canEdit={hasPermission(user, "tasks", "edit")} /> : <AccessDenied />} />
          <Route path="/projects" element={hasPermission(user, "projects", "view") ? <Projects showNotice={showNotice} canEdit={hasPermission(user, "projects", "edit")} /> : <AccessDenied />} />
          <Route path="/team" element={hasPermission(user, "people", "view") ? <Team showNotice={showNotice} user={user} canEdit={hasPermission(user, "people", "edit")} /> : <AccessDenied />} />
          <Route path="/settings" element={hasPermission(user, "settings", "view") ? <SettingsPage settings={settings} setSettings={setSettings} setPreviewTheme={setPreviewTheme} showNotice={showNotice} user={user} /> : <AccessDenied />} />
          <Route path="/access-denied" element={<AccessDenied />} />
          <Route path="*" element={<Navigate to={fallbackPath} replace />} />
        </Routes></main>
        <footer className="page-footer"><span>Made for good work.</span><span>CONVOFLOW <i>·</i> CONVOSIS TECHNOLOGIES</span></footer>
      </div>
      {quickCreate && hasPermission(user, "tasks", "edit") && <TaskModal canViewProjects={hasPermission(user, "projects", "view")} onClose={() => setQuickCreate(false)} onCreated={() => { setQuickCreate(false); setTaskRefreshKey((current) => current + 1); showNotice({ tone: "success", message: "Task added. Nice and steady." }); }} onError={(message) => showNotice({ tone: "error", message })} />}
      {notice && <div className={`toast toast-${notice.tone}`} role="status">{notice.tone === "success" ? <CheckCheck size={18} /> : <X size={18} />}{notice.message}</div>}
    </div>
  );
}

function Dashboard({ user, showNotice, onCreateTask, refreshKey, canViewTasks, canEditTasks }: { user: User; showNotice: (notice: Notice) => void; onCreateTask: () => void; refreshKey: number; canViewTasks: boolean; canEditTasks: boolean }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    try {
      const [dashboard, taskList] = await Promise.all([
        api.get<DashboardData>("/api/dashboard"),
        canViewTasks ? api.get<{ tasks: Task[] }>("/api/tasks") : Promise.resolve({ tasks: [] as Task[] })
      ]);
      setData(dashboard);
      setTasks(taskList.tasks.slice(0, 5));
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't load your dashboard." });
    } finally {
      setLoading(false);
    }
  }, [canViewTasks, showNotice]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  const completeRate = data?.tasks.total ? Math.round((data.tasks.done / data.tasks.total) * 100) : 0;

  return <div className="page-stack">
    <div className="page-heading"><div><span className="eyebrow">{greeting()}, {user.name.split(" ")[0]}</span><h1>A good day to <em>make progress.</em></h1><p>Here’s the shape of your team’s work today.</p></div>{canEditTasks && <button className="button button-secondary" onClick={onCreateTask}><Plus size={16} /> Add a task</button>}</div>
    {loading ? <div className="metric-grid">{[1, 2, 3, 4].map((item) => <div className="metric-skeleton" key={item} />)}</div> : <div className="metric-grid">
      <MetricCard title="All tasks" value={data?.tasks.total ?? 0} note="Across your workspace" icon={<ListTodo size={18} />} tone="lavender" />
      <MetricCard title="Pending" value={data?.tasks.todo ?? 0} note="Ready when you are" icon={<Clock3 size={18} />} tone="aqua" />
      <MetricCard title="Running" value={data?.tasks.inProgress ?? 0} note="Moving along nicely" icon={<Activity size={18} />} tone="mint" />
      <MetricCard title="Complete" value={data?.tasks.done ?? 0} note={data?.tasks.total ? `${completeRate}% of all tasks` : "Ready for your first win"} icon={<Check size={18} />} tone="peach" />
      <MetricCard title="Overdue" value={data?.tasks.overdue ?? 0} note="A gentle nudge to review" icon={<AlertCircle size={18} />} tone="coral" />
      <MetricCard title="Active projects" value={data?.activeProjects ?? 0} note="A little focus, together" icon={<FolderKanban size={18} />} tone="blue" />
    </div>}
    <div className="dashboard-grid">
      <GlassCard className="focus-panel"><div className="section-heading"><div><span className="eyebrow">YOUR NEXT STEPS</span><h2>Keep the good work going</h2></div>{hasPermission(user, "tasks", "view") && <Link to="/tasks" className="text-link">All tasks <ArrowRight size={14} /></Link>}</div>
        {loading ? <div className="list-skeleton" /> : tasks.length ? <div className="task-preview-list">{tasks.map((task) => <TaskPreview key={task.id} task={task} onUpdated={load} showNotice={showNotice} canEdit={canEditTasks} canViewTasks={canViewTasks} />)}</div> : <EmptyState icon={<Sparkles size={20} />} title="A clear desk, a fresh start." description="Create your first task and get the ball rolling." action={canEditTasks && <button className="button button-secondary" onClick={onCreateTask}><Plus size={15} /> Create a task</button>} />}
      </GlassCard>
      <GlassCard className="progress-panel"><div className="section-heading"><div><span className="eyebrow">A MOMENT TO PAUSE</span><h2>Progress, at a glance</h2></div></div><div className="progress-content"><div className="progress-ring" style={{ "--progress": `${completeRate}%` } as React.CSSProperties}><div><strong>{completeRate}%</strong><span>complete</span></div></div><div className="progress-stats"><div><i className="status-dot dot-done" /><span>Complete</span><strong>{data?.tasks.done ?? 0}</strong></div><div><i className="status-dot dot-progress" /><span>Running</span><strong>{data?.tasks.inProgress ?? 0}</strong></div><div><i className="status-dot dot-todo" /><span>Pending</span><strong>{data?.tasks.todo ?? 0}</strong></div></div></div><div className="progress-note"><Sparkles size={14} /><span>Every small step is still a step forward.</span></div></GlassCard>
    </div>
    <div className="section-heading lower-heading"><div><span className="eyebrow">A LITTLE LOOK AHEAD</span><h2>Coming up this week</h2></div><Link to="/tasks" className="text-link">View your plan <ArrowRight size={14} /></Link></div>
    <GlassCard className="upcoming-panel">{loading ? <div className="list-skeleton" /> : data?.dueSoon.length ? <div className="upcoming-list">{data.dueSoon.map((task) => <div key={task.id} className="upcoming-row"><div className="date-chip"><CalendarDays size={15} /></div><div className="upcoming-title"><strong>{task.title}</strong><small>Due {formatDate(task.dueDate)}</small></div><PriorityBadge priority={task.priority} /><StatusBadge status={task.status} /></div>)}</div> : <EmptyState icon={<CalendarDays size={20} />} title="No deadlines on the horizon." description="Enjoy a little breathing room, or add a due date to a task." action={<Link className="text-link" to="/tasks">See all tasks <ArrowRight size={14} /></Link>} />}</GlassCard>
  </div>;
}

function MetricCard({ title, value, note, icon, tone }: { title: string; value: number; note: string; icon: ReactNode; tone: string }) {
  return <article className={`metric-card metric-${tone}`}><div className="metric-top"><span>{title}</span><div className="metric-icon">{icon}</div></div><div className="metric-value">{value.toLocaleString()}</div><div className="metric-note"><span className="metric-spark">↗</span>{note}</div><div className="metric-shine" /></article>;
}

function Tasks({ search, showNotice, onCreateTask, refreshKey, canEdit }: { search: string; showNotice: (notice: Notice) => void; onCreateTask: () => void; refreshKey: number; canEdit: boolean }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (filter !== "all") query.set("status", filter);
      if (search.trim()) query.set("search", search.trim());
      const result = await api.get<{ tasks: Task[] }>(`/api/tasks?${query.toString()}`);
      setTasks(result.tasks);
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't load tasks." });
    } finally {
      setLoading(false);
    }
  }, [filter, search, showNotice]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  return <div className="page-stack"><div className="page-heading"><div><span className="eyebrow">ONE THING AT A TIME</span><h1>Your <em>tasks.</em></h1><p>Keep the important things close and the next step clear.</p></div>{canEdit && <button className="button button-primary" onClick={onCreateTask}><Plus size={16} /> New task</button>}</div>
    <div className="filter-row">{[["all", "All tasks"], ["todo", "Pending"], ["in_progress", "Running"], ["done", "Complete"]].map(([value, label]) => <button key={value} className={`filter-pill ${filter === value ? "selected" : ""}`} onClick={() => setFilter(value)}>{label}{filter === value && <span>{tasks.length}</span>}</button>)}</div>
    <GlassCard className="table-card"><div className="table-head"><div><span className="eyebrow">YOUR WORKSPACE</span><h2>Task list</h2></div><span className="result-count">{tasks.length} {tasks.length === 1 ? "task" : "tasks"}</span></div>
      {loading ? <div className="list-skeleton" /> : tasks.length ? <div className="task-table-wrap"><table className="task-table"><thead><tr><th>Task</th><th>Status</th><th>Priority</th><th>Project</th><th>Due date</th><th aria-label="Actions" /></tr></thead><tbody>{tasks.map((task) => <tr key={task.id}><td><div className="table-task-title"><span className={`task-check ${task.status === "done" ? "checked" : ""}`}>{task.status === "done" && <Check size={12} />}</span><div><strong className={task.status === "done" ? "completed-title" : ""}>{task.title}</strong>{task.description && <small>{task.description}</small>}</div></div></td><td><StatusSelect task={task} onUpdated={load} showNotice={showNotice} disabled={!canEdit} /></td><td><PriorityBadge priority={task.priority} /></td><td className="muted-cell">{task.projectName ?? "—"}</td><td className="muted-cell">{formatDate(task.dueDate) ?? "—"}</td><td /></tr>)}</tbody></table></div> : <EmptyState icon={<ListTodo size={20} />} title={search ? "No tasks match that search." : "Your task list has room to grow."} description={search ? "Try a different search, or clear the search field." : "Add a task when you're ready to get started."} action={!search && canEdit && <button className="button button-secondary" onClick={onCreateTask}><Plus size={15} /> Create a task</button>} />}</GlassCard>
  </div>;
}

function Projects({ showNotice, canEdit }: { showNotice: (notice: Notice) => void; canEdit: boolean }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await api.get<{ projects: Project[] }>("/api/projects");
      setProjects(result.projects);
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't load projects." });
    } finally {
      setLoading(false);
    }
  }, [showNotice]);
  useEffect(() => { void load(); }, [load]);
  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api.post("/api/projects", { name: form.get("name"), description: form.get("description") });
      setModal(false);
      showNotice({ tone: "success", message: "Project created. A lovely place to begin." });
      await load();
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't create project." });
    }
  }
  return <div className="page-stack"><div className="page-heading"><div><span className="eyebrow">THINGS WE'RE BUILDING</span><h1>Make space for <em>big ideas.</em></h1><p>Give shared goals a home, and let progress take shape.</p></div>{canEdit && <button className="button button-primary" onClick={() => setModal(true)}><Plus size={16} /> New project</button>}</div>
    {loading ? <div className="project-grid">{[1, 2, 3].map((item) => <div className="metric-skeleton project-skeleton" key={item} />)}</div> : projects.length ? <div className="project-grid">{projects.map((project, index) => <ProjectCard key={project.id} project={project} index={index} />)}</div> : <GlassCard className="empty-project"><EmptyState icon={<FolderKanban size={20} />} title="A blank page for your next big thing." description="Create a project to bring a shared goal and its tasks together." action={canEdit && <button className="button button-secondary" onClick={() => setModal(true)}><Plus size={15} /> Create a project</button>} /></GlassCard>}
    {modal && <Modal title="Create a project" subtitle="Give a shared goal a name and a little context." onClose={() => setModal(false)}><form className="stack-form" onSubmit={createProject}><label>Project name<input name="name" required maxLength={120} autoFocus placeholder="A thoughtful project name" /></label><label>Description <span className="optional">Optional</span><textarea name="description" rows={3} maxLength={2000} placeholder="What are you hoping to make happen?" /></label><div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setModal(false)}>Cancel</button><button className="button button-primary" type="submit">Create project <ArrowRight size={15} /></button></div></form></Modal>}
  </div>;
}

function ProjectCard({ project, index }: { project: Project; index: number }) {
  const progress = project.taskCount ? Math.round((project.completedTasks / project.taskCount) * 100) : 0;
  return <article className={`project-card project-tone-${index % 4}`}><div className="project-card-top"><div className="project-icon"><FolderKanban size={19} /></div><span className={`project-state state-${project.status}`}>{project.status.replace("_", " ")}</span></div><h2>{project.name}</h2><p>{project.description || "A little space for this team's shared work."}</p><div className="project-progress-info"><span>Progress</span><strong>{progress}%</strong></div><div className="progress-track"><span style={{ width: `${progress}%` }} /></div><div className="project-card-foot"><span>{project.completedTasks} of {project.taskCount} tasks complete</span><span className="project-arrow"><ArrowUpRight size={16} /></span></div></article>;
}

function Team({ showNotice, user, canEdit }: { showNotice: (notice: Notice) => void; user: User; canEdit: boolean }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [inviteUrl, setInviteUrl] = useState("");
  const [workStatus, setWorkStatus] = useState<Member["workStatus"]>("available");
  const [statusMessage, setStatusMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedMember, setSelectedMember] = useState<Member | null>(null);
  const canManage = canEdit && (user.role === "owner" || user.role === "admin");
  const load = useCallback(async () => {
    try {
      const { members: nextMembers } = await api.get<{ members: Member[] }>("/api/team");
      setMembers(nextMembers);
      const current = nextMembers.find((member) => member.id === user.id);
      if (current) { setWorkStatus(current.workStatus); setStatusMessage(current.statusMessage); }
      if (canEdit) {
        const { invitations: activeInvitations } = await api.get<{ invitations: Invitation[] }>("/api/invitations");
        setInvitations(activeInvitations);
      }
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't load your team." });
    } finally {
      setLoading(false);
    }
  }, [canEdit, canManage, showNotice, user.id]);
  useEffect(() => { void load(); }, [load]);

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api.post<{ invitation: Invitation; inviteUrl: string }>("/api/invitations", { email: inviteEmail, role: inviteRole });
      setInviteUrl(result.inviteUrl);
      setInviteEmail("");
      await load();
      showNotice({ tone: "success", message: "Invitation link created. Share it directly with your teammate." });
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't create invitation." });
    } finally {
      setBusy(false);
    }
  }
  async function updateMember(member: Member, changes: { role?: "admin" | "member"; isActive?: boolean; permissions?: UserPermissions }): Promise<boolean> {
    try {
      await api.patch(`/api/team/${member.id}`, changes);
      await load();
      showNotice({ tone: "success", message: "Member access updated." });
      return true;
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't update member access." });
      return false;
    }
  }
  async function saveAvailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await api.patch("/api/team/me/status", { workStatus, statusMessage });
      await load();
      showNotice({ tone: "success", message: "Your work status is updated." });
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't update your work status." });
    }
  }
  async function revokeInvitation(invitation: Invitation) {
    try {
      await api.patch(`/api/invitations/${invitation.id}/revoke`, {});
      await load();
      showNotice({ tone: "success", message: "Invitation revoked." });
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't revoke invitation." });
    }
  }
  return <div className="page-stack"><div className="page-heading"><div><span className="eyebrow">BETTER, TOGETHER</span><h1>Good work takes <em>a team.</em></h1><p>Meet the people sharing this workspace with you.</p></div><span className="member-count"><Users size={15} /> {members.length} {members.length === 1 ? "person" : "people"}</span></div>
    <GlassCard className="settings-card"><div className="settings-section-head"><div><span className="eyebrow">YOUR WORK RHYTHM</span><h2>Set your availability</h2><p>Let teammates know when you are ready to collaborate.</p></div><div className="settings-section-icon"><Activity size={17} /></div></div><form className="availability-form" onSubmit={saveAvailability}><label>Work status<select value={workStatus} onChange={(event) => setWorkStatus(event.target.value as Member["workStatus"])}><option value="available">Available</option><option value="focused">Focused</option><option value="away">Away</option><option value="offline">Offline</option></select></label><label>Status note<input maxLength={80} value={statusMessage} onChange={(event) => setStatusMessage(event.target.value)} placeholder="Optional, e.g. heads-down until 2pm" /></label><button className="button button-primary">Update status</button></form></GlassCard>
    {canEdit && <GlassCard className="settings-card"><div className="settings-section-head"><div><span className="eyebrow">GROW YOUR TEAM</span><h2>Invite a teammate</h2><p>Invitation links are valid for seven days. Share them directly; no email service is configured.</p></div><div className="settings-section-icon"><UserPlus size={17} /></div></div><form className="invite-form" onSubmit={createInvitation}><label>Work email<input type="email" required maxLength={254} value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="teammate@company.com" /></label><label>Workspace role<select value={inviteRole} disabled={!canManage} onChange={(event) => setInviteRole(event.target.value as "member" | "admin")}><option value="member">Member</option>{user.role === "owner" && <option value="admin">Admin</option>}</select></label><button className="button button-primary" disabled={busy}><UserPlus size={15} />{busy ? "Creating..." : "Create invite link"}</button></form>
      {inviteUrl && <div className="invite-link-result"><span>New invitation link</span><code>{inviteUrl}</code><button className="button button-secondary" type="button" onClick={async () => { try { await navigator.clipboard.writeText(inviteUrl); showNotice({ tone: "success", message: "Invitation link copied." }); } catch { showNotice({ tone: "error", message: "Clipboard access is unavailable. Select and copy the link above." }); } }}><Copy size={14} /> Copy link</button></div>}
      {invitations.length > 0 && <div className="invite-list">{invitations.map((invitation) => <div className="invite-row" key={invitation.id}><div><strong>{invitation.email}</strong><small>{invitation.role} · expires {formatDate(invitation.expiresAt)}</small></div>{(invitation.role === "member" || user.role === "owner") && <button className="button button-quiet" type="button" onClick={() => void revokeInvitation(invitation)}>Revoke</button>}</div>)}</div>}
    </GlassCard>}
    <GlassCard className="table-card"><div className="table-head"><div><span className="eyebrow">YOUR PEOPLE</span><h2>Team directory</h2></div><span className="result-count">Workspace members</span></div>{loading ? <div className="list-skeleton" /> : members.length ? <div className="member-grid">{members.map((member, index) => <article className={`member-card ${member.isActive ? "" : "member-inactive"}`} key={member.id}><div className={`avatar member-avatar member-tone-${index % 5}`}>{initials(member.name)}</div><div className="member-identity"><strong>{member.name}</strong><span>{member.email}</span></div><span className={`role-badge role-${member.role}`}>{member.role}</span><div className="member-work-status"><i className={`availability-dot availability-${member.workStatus}`} /><span>{member.workStatus}</span>{member.statusMessage && <small>{member.statusMessage}</small>}</div><div className="member-foot"><span><ListTodo size={14} /> {member.openTasks} open {member.openTasks === 1 ? "task" : "tasks"}</span><span>Joined {formatDate(member.joinedAt)}</span></div>{canEdit && member.role !== "owner" && <div className="member-admin-controls">{canManage && <select aria-label={`Role for ${member.name}`} value={member.role} disabled={user.role === "admin" && member.role !== "member"} onChange={(event) => void updateMember(member, { role: event.target.value as "admin" | "member" })}><option value="member">Member</option>{user.role === "owner" && <option value="admin">Admin</option>}</select>}{canManage && member.role === "member" && member.permissions && <button className="button button-quiet" type="button" onClick={() => setSelectedMember(member)}>Permissions</button>}{(member.role === "member" || canManage) && <button className="button button-quiet" type="button" onClick={() => void updateMember(member, { isActive: !member.isActive })}>{member.isActive ? "Deactivate" : "Reactivate"}</button>}</div>}</article>)}</div> : <EmptyState icon={<Users size={20} />} title="Every good team starts somewhere." description="Create an invitation link to bring your first teammate in." />}</GlassCard>
    {selectedMember && <PermissionEditor member={selectedMember} onClose={() => setSelectedMember(null)} onSave={async (permissions) => { if (await updateMember(selectedMember, { permissions })) setSelectedMember(null); }} />}
  </div>;
}

const permissionModules: { key: PermissionModule; label: string; editable: boolean }[] = [
  { key: "overview", label: "Overview", editable: false },
  { key: "tasks", label: "Tasks", editable: true },
  { key: "projects", label: "Projects", editable: true },
  { key: "people", label: "People", editable: true },
  { key: "settings", label: "Workspace settings", editable: true }
];

function PermissionEditor({ member, onClose, onSave }: {
  member: Member;
  onClose: () => void;
  onSave: (permissions: UserPermissions) => Promise<void>;
}) {
  const [permissions, setPermissions] = useState<UserPermissions>(() => ({
    ...member.permissions!,
    overview: { ...member.permissions!.overview, edit: false }
  }));
  const [saving, setSaving] = useState(false);
  function updatePermission(module: PermissionModule, level: "view" | "edit", enabled: boolean) {
    setPermissions((current) => ({
      ...current,
      [module]: level === "view"
        ? { view: enabled, edit: enabled && current[module].edit }
        : { view: enabled || current[module].view, edit: enabled }
    }));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSave(permissions);
    } finally {
      setSaving(false);
    }
  }
  return <Modal title={`Access for ${member.name}`} subtitle="Choose which workspace areas this member can view and edit." onClose={onClose}>
    <form className="stack-form" onSubmit={submit}>
      <div style={{ display: "grid", gap: 2 }}>
        {permissionModules.map(({ key, label, editable }) => <div key={key} style={{ display: "grid", gridTemplateColumns: editable ? "minmax(0, 1fr) auto auto" : "minmax(0, 1fr) auto", alignItems: "center", gap: 14, padding: "8px 0", borderBottom: "1px solid rgba(210,218,230,.46)" }}>
          <strong>{label}</strong>
          <label style={{ display: "flex", alignItems: "center", gap: 5 }}><input type="checkbox" aria-label={`${label} view access`} checked={permissions[key].view} onChange={(event) => updatePermission(key, "view", event.target.checked)} /> View</label>
          {editable && <label style={{ display: "flex", alignItems: "center", gap: 5 }}><input type="checkbox" aria-label={`${label} edit access`} checked={permissions[key].edit} disabled={!permissions[key].view} onChange={(event) => updatePermission(key, "edit", event.target.checked)} /> Edit</label>}
        </div>)}
      </div>
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={saving}>{saving ? "Saving..." : "Save access"} <ArrowRight size={15} /></button></div>
    </form>
  </Modal>;
}

function SettingsPage({ settings, setSettings, setPreviewTheme, showNotice, user }: { settings: Settings | null; setSettings: (settings: Settings) => void; setPreviewTheme: (theme: Theme) => void; showNotice: (notice: Notice) => void; user: User }) {
  const [profile, setProfile] = useState({ name: settings?.name ?? "", tagline: settings?.tagline ?? "", website: settings?.website ?? "", supportEmail: settings?.supportEmail ?? "", locale: settings?.locale ?? "en-US", timezone: settings?.timezone ?? "UTC" });
  const [theme, setTheme] = useState<Theme>(settings?.theme ?? defaultTheme);
  const [workflowDefaults, setWorkflowDefaults] = useState<Settings["workflowDefaults"]>(settings?.workflowDefaults ?? { taskStatus: "todo", taskPriority: "medium", projectStatus: "active" });
  const [sessionTimeoutHours, setSessionTimeoutHours] = useState<Settings["sessionTimeoutHours"]>(settings?.sessionTimeoutHours ?? 168);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (settings) {
      setProfile({ name: settings.name, tagline: settings.tagline, website: settings.website, supportEmail: settings.supportEmail, locale: settings.locale, timezone: settings.timezone });
      setTheme(settings.theme);
      setWorkflowDefaults(settings.workflowDefaults);
      setSessionTimeoutHours(settings.sessionTimeoutHours);
    }
  }, [settings]);
  const canEdit = hasPermission(user, "settings", "edit");
  const loadAudit = useCallback(() => {
    if (!canEdit) return;
    api.get<{ events: AuditEvent[] }>("/api/audit")
      .then(({ events }) => setAuditEvents(events))
      .catch((error: unknown) => showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't load the security activity log." }));
  }, [canEdit, showNotice]);
  useEffect(() => { loadAudit(); }, [loadAudit]);

  function updateTheme<K extends keyof Theme>(key: K, value: Theme[K]) {
    const next = { ...theme, [key]: value };
    setTheme(next);
    setPreviewTheme(next);
  }
  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const result = await api.patch<{ settings: Settings }>("/api/settings", { ...profile, theme, workflowDefaults, sessionTimeoutHours });
      setSettings(result.settings);
      setPreviewTheme(result.settings.theme);
      showNotice({ tone: "success", message: "Organization settings saved." });
      loadAudit();
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't save settings." });
    } finally {
      setSaving(false);
    }
  }
  async function restoreTheme() {
    try {
      const result = await api.post<{ settings: Settings }>("/api/settings/theme/restore", {});
      setSettings(result.settings);
      setTheme(result.settings.theme);
      setPreviewTheme(result.settings.theme);
      showNotice({ tone: "success", message: "Previous theme restored." });
    } catch (error) {
      showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't restore the previous theme." });
    }
  }
  if (!settings) return <div className="page-stack"><div className="page-heading"><div><span className="eyebrow">MAKE IT FEEL LIKE YOURS</span><h1>Your workspace, <em>your rhythm.</em></h1></div></div><div className="metric-skeleton" /></div>;
  return <div className="page-stack"><div className="page-heading"><div><span className="eyebrow">A SPACE THAT FEELS LIKE YOURS</span><h1>Settle into <em>your rhythm.</em></h1><p>Give your workspace a look that makes good work feel at home.</p></div></div>
    {!canEdit && <div className="permission-note"><ShieldCheck size={16} /> Organization configuration, security controls, and activity history are visible only to workspace admins.</div>}
    <div className="settings-layout"><form className="settings-form" onSubmit={saveSettings}>
      <GlassCard className="settings-card"><div className="settings-section-head"><div><span className="eyebrow">COMPANY PROFILE & BRAND</span><h2>A familiar name</h2><p>Set the company identity shown throughout this workspace.</p></div><div className="settings-section-icon"><Users size={17} /></div></div><label>Company name<input value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} maxLength={120} minLength={2} required disabled={!canEdit} /></label><label>Company tagline<input value={profile.tagline} onChange={(event) => setProfile({ ...profile, tagline: event.target.value })} maxLength={160} placeholder="A short line about your team" disabled={!canEdit} /></label><div className="form-two"><label>Company website<input type="url" value={profile.website} onChange={(event) => setProfile({ ...profile, website: event.target.value })} maxLength={200} placeholder="https://company.example" disabled={!canEdit} /></label><label>Support email<input type="email" value={profile.supportEmail} onChange={(event) => setProfile({ ...profile, supportEmail: event.target.value })} maxLength={254} placeholder="help@company.example" disabled={!canEdit} /></label></div><div className="account-detail"><span>Signed in as</span><strong>{user.name}</strong><small>{user.email} · {user.role}</small></div></GlassCard>
      <GlassCard className="settings-card"><div className="settings-section-head"><div><span className="eyebrow">LOCALE & REGIONAL PREFERENCES</span><h2>Use your team's conventions</h2><p>Choose date display and the time zone used for security activity.</p></div><div className="settings-section-icon"><CalendarDays size={17} /></div></div><div className="form-two"><label>Workspace locale<select value={profile.locale} onChange={(event) => setProfile({ ...profile, locale: event.target.value })} disabled={!canEdit}><option value="en-US">English · United States</option><option value="en-GB">English · United Kingdom</option><option value="fr-FR">Français · France</option><option value="de-DE">Deutsch · Deutschland</option><option value="es-ES">Español · España</option></select></label><label>Time zone<select value={profile.timezone} onChange={(event) => setProfile({ ...profile, timezone: event.target.value })} disabled={!canEdit}><option value="UTC">UTC</option><option value="America/Los_Angeles">Pacific Time</option><option value="America/Chicago">Central Time</option><option value="America/New_York">Eastern Time</option><option value="Europe/London">London</option><option value="Europe/Paris">Central European Time</option><option value="Asia/Kolkata">India Standard Time</option><option value="Asia/Tokyo">Japan Standard Time</option><option value="Australia/Sydney">Sydney</option></select></label></div></GlassCard>
      <GlassCard className="settings-card"><div className="settings-section-head"><div><span className="eyebrow">WORKFLOW DEFAULTS</span><h2>Start new work your way</h2><p>Defaults apply when a task or project is created without a specific choice.</p></div><div className="settings-section-icon"><ListTodo size={17} /></div></div><div className="form-two"><label>New task status<select value={workflowDefaults.taskStatus} onChange={(event) => setWorkflowDefaults({ ...workflowDefaults, taskStatus: event.target.value as Task["status"] })} disabled={!canEdit}><option value="todo">Pending</option><option value="in_progress">Running</option><option value="done">Complete</option></select></label><label>New task priority<select value={workflowDefaults.taskPriority} onChange={(event) => setWorkflowDefaults({ ...workflowDefaults, taskPriority: event.target.value as Task["priority"] })} disabled={!canEdit}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label></div><label>New project status<select value={workflowDefaults.projectStatus} onChange={(event) => setWorkflowDefaults({ ...workflowDefaults, projectStatus: event.target.value as Project["status"] })} disabled={!canEdit}><option value="active">Active</option><option value="planned">Planned</option><option value="on_hold">On hold</option><option value="completed">Completed</option></select></label></GlassCard>
      <GlassCard className="settings-card"><div className="settings-section-head"><div><span className="eyebrow">SECURITY & SESSIONS</span><h2>Choose a session lifetime</h2><p>When the limit is reached, members must sign in again. Changing this applies to new sessions and is enforced on existing sessions.</p></div><div className="settings-section-icon"><ShieldCheck size={17} /></div></div><label>Session timeout<select value={sessionTimeoutHours} onChange={(event) => setSessionTimeoutHours(Number(event.target.value) as Settings["sessionTimeoutHours"])} disabled={!canEdit}><option value={8}>8 hours</option><option value={24}>24 hours</option><option value={72}>3 days</option><option value={168}>7 days</option></select></label><div className="security-note"><ShieldCheck size={15} /><span>Workspace access is tenant-scoped, protected by secure sessions and CSRF checks. Admin and owner actions are recorded below.</span></div></GlassCard>
      <GlassCard className="settings-card theme-settings"><div className="settings-section-head"><div><span className="eyebrow">YOUR EVERYDAY CANVAS</span><h2>Make it feel like you</h2><p>Personal touches, with the important bits kept clear.</p></div><div className="settings-section-icon"><Sparkles size={17} /></div></div>
        <div className="setting-control"><div><strong>Accent color</strong><small>A gentle highlight for interactive details.</small></div><div className="color-options">{(["lavender", "mint", "peach", "coral", "aqua", "blue"] as Theme["accent"][]).map((color) => <button key={color} type="button" className={`color-swatch swatch-${color} ${theme.accent === color ? "swatch-selected" : ""}`} aria-label={`${color} accent`} aria-pressed={theme.accent === color} onClick={() => updateTheme("accent", color)} />)}</div></div>
        <div className="setting-control setting-select"><div><strong>Background</strong><small>Choose the feeling behind your work.</small></div><select value={theme.background} onChange={(e) => updateTheme("background", e.target.value as Theme["background"])}><option value="mist">Soft mist</option><option value="cloud">Warm cloud</option><option value="dusk">Quiet dusk</option></select></div>
        <div className="setting-control"><div><strong>Glass intensity</strong><small>Glass transparency, kept in an accessible range.</small></div><input type="range" min="20" max="70" value={theme.glassIntensity} onChange={(e) => updateTheme("glassIntensity", Number(e.target.value))} aria-label="Glass intensity" /></div>
        <div className="setting-control"><div><strong>Backdrop blur</strong><small>A softer or clearer surface.</small></div><input type="range" min="0" max="28" value={theme.blur} onChange={(e) => updateTheme("blur", Number(e.target.value))} aria-label="Backdrop blur" /></div>
        <div className="setting-control"><div><strong>Clay shadow</strong><small>Keep the soft depth subtle.</small></div><input type="range" min="0" max="80" value={theme.clayShadows} onChange={(e) => updateTheme("clayShadows", Number(e.target.value))} aria-label="Clay shadow intensity" /></div>
        <div className="setting-control setting-select"><div><strong>Corner radius</strong><small>Round the edges to your liking.</small></div><select value={theme.radius} onChange={(e) => updateTheme("radius", Number(e.target.value))}><option value="14">Soft · 14px</option><option value="18">Rounded · 18px</option><option value="22">Gentle · 22px</option><option value="26">Extra soft · 26px</option><option value="30">Cloud-like · 30px</option></select></div>
        <div className="setting-control setting-select"><div><strong>Sidebar style</strong><small>Choose the feel of your navigation.</small></div><select value={theme.sidebar} onChange={(e) => updateTheme("sidebar", e.target.value as Theme["sidebar"])}><option value="glass">Frosted glass</option><option value="solid">Soft solid</option></select></div>
        <div className="setting-control setting-select"><div><strong>Color mode</strong><small>Light or dark glass surfaces.</small></div><select value={theme.mode} onChange={(e) => updateTheme("mode", e.target.value as Theme["mode"])}><option value="light">Light glass</option><option value="dark">Dark glass</option></select></div>
        <div className="setting-control setting-toggle"><div><strong>Gentle motion</strong><small>Magnification and transition effects.</small></div><input type="checkbox" checked={theme.animation} onChange={(e) => updateTheme("animation", e.target.checked)} aria-label="Enable gentle motion" /></div>
        <div className="settings-actions"><button className="button button-primary" disabled={saving || !canEdit}>{saving ? "Saving..." : "Save organization settings"}</button><button type="button" className="button button-quiet" onClick={() => { setTheme(defaultTheme); setPreviewTheme(defaultTheme); }}>Reset preview</button><button type="button" className="button button-quiet" disabled={!settings.previousTheme || !canEdit} onClick={restoreTheme}>Restore previous</button></div>
      </GlassCard></form>
      <div className="theme-preview-column"><div className="preview-label"><span className="eyebrow">LIVE PREVIEW</span><span>Only you can see unsaved changes</span></div><div className={`theme-preview theme-${theme.mode}`} style={themeVars(theme)}><div className="preview-sidebar"><div className="preview-logo"><Command size={14} /></div><i className="preview-nav-dot active" /><i className="preview-nav-dot" /><i className="preview-nav-dot" /><i className="preview-nav-dot" /></div><div className="preview-content"><div className="preview-topline"><span /><i /></div><div className="preview-greeting">A little progress <em>goes a long way.</em></div><div className="preview-card-row"><div /><div /><div /></div><div className="preview-task"><i /><span /><b /></div><div className="preview-task"><i /><span /><b /></div></div></div><div className="preview-footnote"><Sparkles size={14} /> Your choices respect contrast and readability.</div></div>
    </div>
    {canEdit && <GlassCard className="settings-card audit-card"><div className="settings-section-head"><div><span className="eyebrow">SECURITY ACTIVITY</span><h2>Organization audit log</h2><p>Recent organization changes. Sensitive credentials and invitation tokens are never recorded.</p></div><div className="settings-section-icon"><ShieldCheck size={17} /></div></div>{auditEvents.length ? <div className="audit-list">{auditEvents.map((event) => <div className="audit-row" key={event.id}><div><strong>{event.action.replace(/\./g, " ")}</strong><small>{event.actorName ?? "Former member"}{event.actorEmail ? ` · ${event.actorEmail}` : ""}{event.details && Object.keys(event.details).length ? ` · ${Object.entries(event.details).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`).join(" · ")}` : ""}</small></div><time>{formatTimestamp(event.createdAt, settings.locale, settings.timezone)}</time></div>)}</div> : <p className="audit-empty">No organization activity has been recorded yet.</p>}</GlassCard>}
  </div>;
}

function TaskModal({ canViewProjects, onClose, onCreated, onError }: { canViewProjects: boolean; onClose: () => void; onCreated: () => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [priority, setPriority] = useState<Task["priority"]>("medium");
  useEffect(() => {
    Promise.all([
      canViewProjects ? api.get<{ projects: Project[] }>("/api/projects") : Promise.resolve({ projects: [] as Project[] }),
      api.get<{ workspace: WorkspaceInfo }>("/api/workspace")
    ])
      .then(([projectResult, workspaceResult]) => {
        setProjects(projectResult.projects);
        setPriority(workspaceResult.workspace.taskPriority);
      })
      .catch((error: unknown) => onError(error instanceof Error ? error.message : "Couldn't load projects."));
  }, [canViewProjects, onError]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await api.post("/api/tasks", { title: form.get("title"), description: form.get("description"), priority: form.get("priority"), dueDate: form.get("dueDate") || null, projectId: form.get("projectId") || null });
      onCreated();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Couldn't create this task.");
    } finally {
      setBusy(false);
    }
  }
  return <Modal title="A new next step" subtitle="Start with the task. The rest can follow." onClose={onClose}><form className="stack-form" onSubmit={submit}><label>Task title<input name="title" autoFocus required maxLength={200} placeholder="What needs doing?" /></label><label>A little more context <span className="optional">Optional</span><textarea name="description" rows={3} maxLength={4000} placeholder="Any details that will help?" /></label><label>Project <span className="optional">Optional</span><select name="projectId" defaultValue=""><option value="">No project</option>{projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select></label><div className="form-two"><label>Priority<select name="priority" value={priority} onChange={(event) => setPriority(event.target.value as Task["priority"])}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label><label>Due date <span className="optional">Optional</span><input name="dueDate" type="date" /></label></div><div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? "Adding..." : "Add task"} <ArrowRight size={15} /></button></div></form></Modal>;
}

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal glass-surface" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button className="icon-button modal-close" onClick={onClose} aria-label="Close dialog"><X size={18} /></button><span className="eyebrow">MAKE A LITTLE PROGRESS</span><h2 id="modal-title">{title}</h2><p className="modal-subtitle">{subtitle}</p>{children}</section></div>;
}

function TaskPreview({ task, onUpdated, showNotice, canEdit, canViewTasks }: { task: Task; onUpdated: () => Promise<void>; showNotice: (notice: Notice) => void; canEdit: boolean; canViewTasks: boolean }) {
  return <div className="task-preview-row">{canEdit && <button className={`task-check ${task.status === "done" ? "checked" : ""}`} aria-label={task.status === "done" ? "Mark as not complete" : "Mark complete"} onClick={async () => { try { await api.patch(`/api/tasks/${task.id}`, { status: task.status === "done" ? "todo" : "done" }); await onUpdated(); } catch (error) { showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't update task." }); } }}>{task.status === "done" && <Check size={12} />}</button>}<div className="task-preview-main"><strong className={task.status === "done" ? "completed-title" : ""}>{task.title}</strong><small>{task.projectName ?? "Personal task"}{task.dueDate ? ` · Due ${formatDate(task.dueDate)}` : ""}</small></div><PriorityBadge priority={task.priority} />{canViewTasks && <button className="icon-button row-open" aria-label={`View ${task.title}`} title="Go to task list" onClick={() => window.location.assign("/tasks")}><ArrowUpRight size={15} /></button>}</div>;
}

function StatusSelect({ task, onUpdated, showNotice, disabled = false }: { task: Task; onUpdated: () => Promise<void>; showNotice: (notice: Notice) => void; disabled?: boolean }) {
  const labels = { todo: "Pending", in_progress: "Running", done: "Complete" };
  return <select className={`status-select status-${task.status}`} aria-label={`Status for ${task.title}`} value={task.status} disabled={disabled} onChange={async (event) => { try { await api.patch(`/api/tasks/${task.id}`, { status: event.target.value }); await onUpdated(); showNotice({ tone: "success", message: "Task status updated." }); } catch (error) { showNotice({ tone: "error", message: error instanceof Error ? error.message : "Couldn't update this task." }); } }}>{Object.entries(labels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select>;
}

function StatusBadge({ status }: { status: Task["status"] }) {
  const labels = { todo: "Pending", in_progress: "Running", done: "Complete" };
  return <span className={`status-badge status-${status}`}><i />{labels[status]}</span>;
}

function PriorityBadge({ priority }: { priority: Task["priority"] }) {
  return <span className={`priority-badge priority-${priority}`}><i />{priority}</span>;
}

function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon">{icon}</div><h3>{title}</h3><p>{description}</p>{action}</div>;
}

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "GOOD MORNING";
  if (hour < 18) return "GOOD AFTERNOON";
  return "GOOD EVENING";
}

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(document.documentElement.lang || "en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(date);
}

function formatTimestamp(value: string, locale: string, timezone: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(date);
}

function themeVars(theme: Theme): React.CSSProperties {
  const accentMap = { lavender: "#bba5f5", mint: "#b8e8d5", peach: "#ffd0bb", coral: "#f3a99f", aqua: "#c5e9f0", blue: "#c6d9f5" };
  const bgMap = { mist: "#eef2f7", cloud: "#f4f6f9", dusk: "#e9edf2" };
  return {
    "--accent": accentMap[theme.accent],
    "--glass-alpha": theme.glassIntensity / 100,
    "--blur": `${theme.blur}px`,
    "--clay-shadow": theme.clayShadows / 100,
    "--radius": `${theme.radius}px`,
    "--page-bg": bgMap[theme.background],
    "--motion": theme.animation ? "1" : "0"
  } as React.CSSProperties;
}

export default App;
