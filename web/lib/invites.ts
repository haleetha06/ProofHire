// Wording and rules for revoking and restoring invites (components/Invites.tsx). Pure, so they can be tested.

export type InviteState = {
  name: string;
  started_at: string | null;
  deadline: string | null;
  submitted_at: string | null;
  revoked_at: string | null;
  expired: boolean;
};

const clock = (d: string) => new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** The confirmation shown before revoking. Someone mid-task gets a clear warning about what they lose. */
export function revokeWarning(i: InviteState, nowMs = Date.now()): string {
  if (i.started_at && i.deadline && !i.expired) {
    const minsLeft = Math.max(0, Math.round((new Date(i.deadline).getTime() - nowMs) / 60_000));
    return (
      `${i.name} has already STARTED the task and has about ${minsLeft} minute${minsLeft === 1 ? '' : 's'} left ` +
      `(deadline ${clock(i.deadline)}).\n\n` +
      'Revoking locks them out of their session right away. Their saved draft is kept but not submitted.\n\n' +
      'You can restore the session later, but the deadline does not move, so any time they are locked out is lost.\n\n' +
      'Revoke anyway?'
    );
  }
  return `Revoke ${i.name}'s invite? Their link will stop working. You can restore it later.`;
}

/** Restore is offered for a revoked invite with no submission. */
export const canRestore = (i: InviteState) => !!i.revoked_at && !i.submitted_at;

/** What restoring will do, for the confirmation. */
export function restoreNote(i: InviteState, nowMs = Date.now()): string {
  if (i.started_at && i.deadline) {
    const over = new Date(i.deadline).getTime() <= nowMs;
    return over
      ? `Restore ${i.name}'s session? Their time is already up, so their saved draft will be submitted for review.`
      : `Restore ${i.name}'s session? Their original link works again. The deadline stays at ${clock(i.deadline)}.`;
  }
  return `Restore ${i.name}'s invite? Their original link works again.`;
}
