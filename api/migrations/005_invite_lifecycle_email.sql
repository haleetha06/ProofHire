-- Invite lifecycle: links expire if never opened, recruiters can revoke or resend them, and email deliveries are logged.

-- NULL = no expiry (invites created before this migration keep working).
ALTER TABLE invites ADD COLUMN expires_at TIMESTAMPTZ;
ALTER TABLE invites ADD COLUMN revoked_at TIMESTAMPTZ;

-- One row per email attempt. The invite LINK is never stored here: it contains the secret token, and only its
-- hash is ever kept (invites.token_hash).
CREATE TABLE email_log (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_id  UUID NOT NULL REFERENCES invites(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('invite', 'resend')),
  to_email   TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'logged')),
  provider   TEXT NOT NULL,
  error      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX email_log_invite_idx ON email_log (invite_id, created_at DESC);
