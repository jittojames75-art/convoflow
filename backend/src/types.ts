import type { Request } from "express";

export type PermissionModule = "overview" | "tasks" | "projects" | "people" | "settings";
export type ModulePermission = { view: boolean; edit: boolean };
export type UserPermissions = Record<PermissionModule, ModulePermission>;

export interface AuthenticatedUser {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "member";
  permissions: UserPermissions;
}

declare module "express-session" {
  interface SessionData {
    userId?: string;
    organizationId?: string;
    csrfToken?: string;
    authenticatedAt?: number;
  }
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export type AppRequest = Request;
