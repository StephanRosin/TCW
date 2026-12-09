/**
 * Break-glass CLI for the admin accounts, for when nobody can log in any more. Runs on a machine
 * with database access as the admin login and bypasses the "at least one user manager" rule.
 * Audit actor: "cli". Invite links are printed here and nowhere else.
 *
 *   DATABASE_URL=… ADMIN_ORIGIN=https://tcwadmin.sterostxc.ch npm -w @tcw/auth run cli -- <command>
 *
 *   user:list
 *   user:add <email> <name> [module=read|write …]   creates the account, prints an invite link
 *   user:invite <email>                             lost device: removes passkeys and sessions, new invite link
 *   user:grant <email> module=read|write …          adds or changes permissions
 *   user:revoke <email> module …                    removes permissions
 *   user:disable <email> | user:enable <email>
 *   sessions:revoke <email>
 *   purge                                           deletes expired sessions, tokens, challenges
 */
import { CLI_ACTOR, openAuthDb, type AuthDb } from "./context.js";
import { MODULES, parsePermissions, type Module, type Permissions } from "./permissions.js";
import { permissionsOf, purgeExpired } from "./sessions.js";
import { createUser, endSessions, findUserByEmail, listUsers, reinvite, replacePermissions, setDisabled } from "./users.js";

const force = { force: true };

function permissionArgs(args: string[]): Permissions {
  const parsed = parsePermissions(Object.fromEntries(args.map((a) => a.split("=") as [string, string])));
  if (!parsed) throw new Error(`Ungültige Berechtigungen: ${args.join(" ")} (erwartet z. B. ic_teams=write)`);
  return parsed;
}

async function userId(db: AuthDb, email: string | undefined): Promise<number> {
  const user = email ? await findUserByEmail(db, email) : null;
  if (!user) throw new Error(`Kein Konto für ${email ?? "(leer)"}.`);
  return user.id;
}

async function run(db: AuthDb, [command, ...args]: string[], origin: string): Promise<void> {
  const now = new Date();
  const link = (token: string): string => `${origin}/login#invite=${token}`;
  switch (command) {
    case "user:list":
      for (const u of await listUsers(db)) {
        const perms = Object.entries(u.permissions).map(([m, l]) => `${m}=${l}`).join(" ");
        console.log(`${u.id}\t${u.email}\t${u.disabled ? "gesperrt" : "aktiv"}\t${u.passkeys} Passkey(s)\t${perms}`);
      }
      return;
    case "user:add": {
      const [email, name, ...perms] = args;
      if (!email || !name) throw new Error("user:add <email> <name> [module=level …]");
      const { inviteToken } = await createUser(db, now, CLI_ACTOR, { email, displayName: name, permissions: permissionArgs(perms) }, force);
      console.log(`Einladung (72 h gültig, nur einmal): ${link(inviteToken)}`);
      return;
    }
    case "user:invite":
      console.log(`Einladung (72 h gültig, nur einmal): ${link(await reinvite(db, now, CLI_ACTOR, await userId(db, args[0]), force))}`);
      return;
    case "user:grant": {
      const id = await userId(db, args[0]);
      await replacePermissions(db, now, CLI_ACTOR, id, { ...(await permissionsOf(db, id)), ...permissionArgs(args.slice(1)) }, force);
      return;
    }
    case "user:revoke": {
      const modules = args.slice(1);
      // A typo would otherwise "succeed" silently and leave the permission in place.
      const unknown = modules.filter((m) => !(MODULES as readonly string[]).includes(m));
      if (modules.length === 0 || unknown.length > 0) {
        throw new Error(`Unbekannte oder fehlende Module: ${unknown.join(" ") || "(keine)"} (erwartet: ${MODULES.join(", ")})`);
      }
      const id = await userId(db, args[0]);
      const permissions = await permissionsOf(db, id);
      for (const module of modules) delete permissions[module as Module];
      await replacePermissions(db, now, CLI_ACTOR, id, permissions, force);
      return;
    }
    case "user:disable":
    case "user:enable":
      await setDisabled(db, now, CLI_ACTOR, await userId(db, args[0]), command === "user:disable", force);
      return;
    case "sessions:revoke":
      await endSessions(db, now, CLI_ACTOR, await userId(db, args[0]));
      return;
    case "purge":
      console.log(`${await purgeExpired(db, now)} Einträge gelöscht.`);
      return;
    default:
      throw new Error("Befehle: user:list, user:add, user:invite, user:grant, user:revoke, user:disable, user:enable, sessions:revoke, purge");
  }
}

const origin = process.env.ADMIN_ORIGIN ?? "";
if (!/^https?:\/\/[^/]+$/.test(origin)) {
  console.error("ADMIN_ORIGIN fehlt (z. B. https://tcwadmin.sterostxc.ch).");
  process.exit(2);
}
const db = openAuthDb(process.env.DATABASE_URL?.trim() ?? "");
try {
  await run(db, process.argv.slice(2), origin);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
