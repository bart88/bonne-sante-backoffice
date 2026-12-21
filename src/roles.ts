/** Role -> permission patterns. "orders:*" matches every orders permission; "*" matches everything. */
export const ROLES: Record<string, string[]> = {
  owner: ["*"],
  manager: [
    "orders:*", "production:*", "printing:*", "messaging:*", "audit:read", "users:read",
  ],
  staff: [
    "orders:read", "orders:write", "orders:pay", "orders:complete", "orders:pack",
    "production:read", "production:write",
    "printing:use", "messaging:use",
  ],
  packer: ["orders:read", "orders:pack", "production:read", "printing:use"],
};

export type Role = keyof typeof ROLES;

export function permissionsFor(role: string): string[] {
  return ROLES[role] ?? [];
}

export function can(role: string, permission: string): boolean {
  for (const pat of permissionsFor(role)) {
    if (pat === "*" || pat === permission) return true;
    if (pat.endsWith(":*") && permission.startsWith(pat.slice(0, -1))) return true;
  }
  return false;
}
