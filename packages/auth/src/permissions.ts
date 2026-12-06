/** Modules of the central admin. "users" = managing admin users and reading the audit. */
export const MODULES = ["ic_teams", "waidcup", "persons", "helfer", "users"] as const;
export type Module = (typeof MODULES)[number];
export type Level = "read" | "write";
export type Permissions = Partial<Record<Module, Level>>;

/** write includes read. */
export function allows(permissions: Permissions, module: Module, level: Level): boolean {
  const have = permissions[module];
  return have === "write" || (have === "read" && level === "read");
}

/** Validates untrusted input such as {"ic_teams": "write"}. */
export function parsePermissions(input: unknown): Permissions | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const result: Permissions = {};
  for (const [module, level] of Object.entries(input)) {
    if (!(MODULES as readonly string[]).includes(module) || (level !== "read" && level !== "write")) return null;
    result[module as Module] = level;
  }
  return result;
}
