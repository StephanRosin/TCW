-- 0004: admin users, permissions, sessions, passkeys, tokens, throttling and audit (Phase B6).
--
-- A schema of its own, not core: core hands every new table to tcw_reader (default privileges), and
-- sessions or passkeys must never be readable by the public apps. Here nothing is granted by
-- default; only the admin login (tcw_admin) gets rights, and the audit is append-only for it.
-- Sessions are a language-neutral contract: the cookie holds a random token, the table its sha256.

CREATE SCHEMA auth;
REVOKE ALL ON SCHEMA auth FROM PUBLIC;

CREATE TABLE auth.admin_user (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND email ~ '^[^@\s]+@[^@\s]+$'),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  -- WebAuthn user handle: random, never the email (authenticators may show or sync it).
  webauthn_user_id bytea NOT NULL UNIQUE,
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Modules of the central admin; write includes read. "users" = managing admin users.
CREATE TABLE auth.admin_permission (
  user_id integer NOT NULL REFERENCES auth.admin_user (id) ON DELETE CASCADE,
  module text NOT NULL CHECK (module IN ('ic_teams', 'waidcup', 'persons', 'helfer', 'users')),
  level text NOT NULL CHECK (level IN ('read', 'write')),
  PRIMARY KEY (user_id, module)
);

CREATE TABLE auth.admin_session (
  token_hash bytea PRIMARY KEY CHECK (length(token_hash) = 32),
  user_id integer NOT NULL REFERENCES auth.admin_user (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  ip text,
  user_agent text
);
CREATE INDEX admin_session_user ON auth.admin_session (user_id);

CREATE TABLE auth.admin_passkey (
  credential_id text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES auth.admin_user (id) ON DELETE CASCADE,
  public_key bytea NOT NULL,
  counter bigint NOT NULL DEFAULT 0,
  transports text NOT NULL DEFAULT '',
  device_type text NOT NULL DEFAULT '',
  backed_up boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  last_used_at timestamptz
);
CREATE INDEX admin_passkey_user ON auth.admin_passkey (user_id);

-- One-time tokens: invite (register a passkey) and magic link (log in). Only the sha256 is stored.
CREATE TABLE auth.admin_token (
  token_hash bytea PRIMARY KEY CHECK (length(token_hash) = 32),
  user_id integer NOT NULL REFERENCES auth.admin_user (id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('invite', 'magic_link')),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

-- WebAuthn challenges: single use, short-lived, bound to the browser by the hash of a cookie value.
CREATE TABLE auth.webauthn_challenge (
  binding_hash bytea PRIMARY KEY CHECK (length(binding_hash) = 32),
  purpose text NOT NULL CHECK (purpose IN ('register', 'login')),
  challenge text NOT NULL,
  -- register: the user the passkey is for, and the invite it redeems (null when a logged-in user adds one)
  user_id integer REFERENCES auth.admin_user (id) ON DELETE CASCADE,
  token_hash bytea,
  expires_at timestamptz NOT NULL
);

-- Fixed-window counters (key = what is limited, e.g. "magic:ip:…").
CREATE TABLE auth.throttle (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL,
  PRIMARY KEY (key, window_start)
);

-- Append-only for the app: no UPDATE, DELETE or TRUNCATE. Never holds tokens.
CREATE TABLE auth.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL,
  actor_user_id integer,
  actor text NOT NULL,
  action text NOT NULL,
  target text,
  ip text,
  detail text NOT NULL DEFAULT ''
);

GRANT USAGE ON SCHEMA auth TO tcw_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.admin_user, auth.admin_permission, auth.admin_session,
  auth.admin_passkey, auth.admin_token, auth.webauthn_challenge, auth.throttle TO tcw_admin;
GRANT SELECT, INSERT ON auth.audit TO tcw_admin;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA auth TO tcw_admin;
