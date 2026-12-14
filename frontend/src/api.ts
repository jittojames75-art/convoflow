let csrfToken = "";

export interface User {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "member";
  permissions: UserPermissions;
}

export type PermissionModule = "overview" | "tasks" | "projects" | "people" | "settings";
export type ModulePermission = { view: boolean; edit: boolean };
export type UserPermissions = Record<PermissionModule, ModulePermission>;

export interface Theme {
  accent: "lavender" | "mint" | "peach" | "coral" | "aqua" | "blue";
  glassIntensity: number;
  blur: number;
  clayShadows: number;
  radius: number;
  background: "mist" | "cloud" | "dusk";
  sidebar: "glass" | "solid";
  animation: boolean;
  mode: "light" | "dark";
}

export interface Task {
  id: string;
  title: string;
  description: string;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
  dueDate: string | null;
  projectName?: string | null;
  assigneeName?: string | null;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  status: "active" | "planned" | "completed" | "on_hold";
  taskCount: number;
  completedTasks: number;
}

export interface Settings {
  name: string;
  tagline: string;
  website: string;
  supportEmail: string;
  locale: string;
  timezone: string;
  workflowDefaults: {
    taskStatus: Task["status"];
    taskPriority: Task["priority"];
    projectStatus: Project["status"];
  };
  sessionTimeoutHours: 8 | 24 | 72 | 168;
  theme: Theme;
  previousTheme: Theme | null;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (init.method && init.method !== "GET") headers.set("X-CSRF-Token", csrfToken);
  const response = await fetch(path, { ...init, headers, credentials: "same-origin" });
  if (response.status === 204) return undefined as T;
  const payload = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "The request could not be completed.");
  return payload;
}

export async function initializeSession(): Promise<User | null> {
  const csrf = await request<{ csrfToken: string }>("/api/auth/csrf");
  csrfToken = csrf.csrfToken;
  const result = await request<{ user: User | null }>("/api/auth/me");
  return result.user;
}

export async function signIn(input: { email: string; password: string }): Promise<User> {
  const csrf = await request<{ csrfToken: string }>("/api/auth/csrf");
  csrfToken = csrf.csrfToken;
  const result = await request<{ user: User; csrfToken: string }>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(input)
  });
  csrfToken = result.csrfToken;
  return result.user;
}

export async function signUp(input: {
  name: string;
  email: string;
  password: string;
  companyName?: string;
  inviteToken?: string;
}): Promise<{ user: User }> {
  const csrf = await request<{ csrfToken: string }>("/api/auth/csrf");
  csrfToken = csrf.csrfToken;
  const result = await request<{ user: User; csrfToken: string }>("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(input)
  });
  csrfToken = result.csrfToken;
  return { user: result.user };
}

export async function acceptInvitation(token: string): Promise<User> {
  const result = await request<{ user: User; csrfToken: string }>("/api/invitations/accept", {
    method: "POST",
    body: JSON.stringify({ token })
  });
  csrfToken = result.csrfToken;
  return result.user;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  logout: async () => {
    await request<void>("/api/auth/logout", { method: "POST" });
    const csrf = await request<{ csrfToken: string }>("/api/auth/csrf");
    csrfToken = csrf.csrfToken;
  }
};

export const defaultTheme: Theme = {
  accent: "lavender",
  glassIntensity: 50,
  blur: 18,
  clayShadows: 50,
  radius: 22,
  background: "mist",
  sidebar: "glass",
  animation: true,
  mode: "light"
};
