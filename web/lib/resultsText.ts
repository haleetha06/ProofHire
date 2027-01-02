// The results page prints its own bold "Decision support only." before the API's label, which starts with the
// same sentence; this drops the repeat.
export function decisionNote(label: string | undefined): string {
  return (label ?? '').replace(/^\s*Decision support only\.\s*/, '');
}
