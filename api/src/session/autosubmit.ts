// When a candidate's time runs out without them clicking Submit, their last autosaved draft becomes the submission.
// Before this, the work was silently lost: the session just showed "expired" and the recruiter never saw it.
//
// It runs lazily (whenever the candidate page or the recruiter's invite/results views are loaded) and from the
// periodic sweep in server.ts. The UNIQUE(invite_id) constraint makes it safe to run concurrently with a manual submit.
import { withTransaction } from '../db/pool';
import { config } from '../config';
import { enqueueEvaluation, kickEvaluation } from '../evaluation/store';

type Scope = { inviteId: string } | { tokenHash: string } | { jobId: string } | { all: true };

function where(scope: Scope): [string, unknown[]] {
  if ('inviteId' in scope) return ['i.id = $2', [scope.inviteId]];
  if ('tokenHash' in scope) return ['i.token_hash = $2', [scope.tokenHash]];
  if ('jobId' in scope) return ['a.job_id = $2', [scope.jobId]];
  return ['TRUE', []];
}

/** Returns the ids of submissions it created. */
export async function autoSubmitExpired(scope: Scope): Promise<string[]> {
  const [filter, params] = where(scope);
  const created = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO submissions (invite_id, answer_text, auto_submitted, submitted_at)
       SELECT i.id, i.draft_text, true, COALESCE(i.draft_saved_at, i.deadline)
         FROM invites i
         JOIN assessments a ON a.id = i.assessment_id
        WHERE ${filter}
          AND i.started_at IS NOT NULL
          AND i.revoked_at IS NULL -- the recruiter withdrew this invite
          AND now() > i.deadline + $1::interval
          -- At least one non-whitespace character. (btrim only strips spaces, so a draft of blank lines used to be
          -- auto-submitted and graded as a real answer.)
          AND COALESCE(i.draft_text, '') ~ '[^[:space:]]'
       ON CONFLICT (invite_id) DO NOTHING
       RETURNING id`,
      [`${config.submitGraceSeconds} seconds`, ...params],
    );
    for (const r of rows) await enqueueEvaluation(db, r.id);
    return rows.map((r) => r.id as string);
  });
  created.forEach(kickEvaluation);
  return created;
}
