// Turns an API error body into plain sentences for people. The API validates with zod and sends its issues as
// `details`; those used to be shown raw ("password Too small: expected string to have >=8 characters").

type Issue = {
  path?: (string | number)[];
  message: string;
  code?: string;
  origin?: string;
  format?: string;
  minimum?: number | string;
  maximum?: number | string;
};
type ErrorBody = { error?: string; details?: Issue[] };

const FIELD: Record<string, string> = {
  email: 'Email', password: 'Password', title: 'Title', description: 'Description', name: 'Name',
  skills: 'Skills', instructions: 'Instructions', time_limit_minutes: 'Time limit', rubric: 'The rubric',
  weight: 'weight', reason: 'Reason', score: 'Score', status: 'Decision', text: 'Your answer', answer: 'Your answer',
  expires_in_days: 'Link lifetime', evidence: 'Evidence', send_email: 'The email option',
};
const UNIT: Record<string, string> = { time_limit_minutes: 'minutes', expires_in_days: 'days' };

/** rubric.1.weight -> "Criterion 2 weight"; rubric.0.anchors.3 -> "Criterion 1, score 3 description". */
function label(path: (string | number)[]): string {
  const p = path.map(String);
  if (p[0] === 'rubric' && p.length > 1) {
    const n = Number(p[1]) + 1;
    if (p[2] === 'anchors') return p[3] ? `Criterion ${n}, score ${p[3]} description` : `Criterion ${n} score descriptions`;
    if (p[2] === 'name') return `Criterion ${n} name`;
    if (p[2]) return `Criterion ${n} ${FIELD[p[2]] ?? p[2].replace(/_/g, ' ')}`;
    return `Criterion ${n}`;
  }
  if (p[0] === 'skills' && p.length > 1) return `Skill ${Number(p[1]) + 1}`;
  if (p[0] === 'task' && p[1] === 'title') return 'Task title';
  const last = p[p.length - 1];
  if (!last) return 'This field';
  return FIELD[last] ?? last.charAt(0).toUpperCase() + last.slice(1).replace(/_/g, ' ');
}

// zod's built-in wording; anything else was written by the API for people and is kept as it is.
const ZOD_DEFAULT = /^(Too (small|big)|Invalid (input|email|option|format|string|number)|Expected )/;

function sentence(i: Issue): string {
  if (i.message && !ZOD_DEFAULT.test(i.message)) return i.message.replace(/\.?$/, '.');
  const path = i.path ?? [];
  const field = path.map(String).pop() ?? '';
  const L = label(path);
  const listOf = path.length === 1 && field === 'rubric' ? 'criteria' : field === 'skills' ? 'skills' : 'items';
  switch (i.code) {
    case 'too_small':
    case 'too_big': {
      const n = i.code === 'too_small' ? i.minimum : i.maximum;
      const least = i.code === 'too_small';
      if (i.origin === 'array') {
        if (path.length === 1 && field === 'rubric') return `The rubric needs ${least ? 'at least' : 'at most'} ${n} criteria.`;
        return `${L} needs ${least ? 'at least' : 'at most'} ${n} ${listOf}.`;
      }
      if (i.origin === 'string') {
        if (least && Number(n) === 1) return `${L} can't be empty.`;
        return `${L} must be ${least ? 'at least' : 'at most'} ${n} characters.`;
      }
      const unit = UNIT[field] ? ` ${UNIT[field]}` : '';
      return `${L} must be ${least ? 'at least' : 'at most'} ${n}${unit}.`;
    }
    case 'invalid_format':
      return i.format === 'email' ? 'Enter a valid email address.' : `${L} isn't in the right format.`;
    case 'invalid_type':
      return /received undefined/.test(i.message) ? `${L} is required.` : `${L} isn't valid.`;
    case 'invalid_value':
      return `Choose a valid ${L.toLowerCase()}.`;
    default:
      return `${L} isn't valid.`;
  }
}

export function friendlyApiError(body: ErrorBody, status: number): string {
  if (Array.isArray(body.details) && body.details.length) {
    return [...new Set(body.details.map(sentence))].join(' ');
  }
  if (body.error === 'Invalid request') return 'Some of the details are not valid. Check the form and try again.';
  if (body.error) return body.error;
  if (status >= 500) return `Something went wrong on our side (error ${status}). Please try again.`;
  return `The request failed (error ${status}).`;
}
