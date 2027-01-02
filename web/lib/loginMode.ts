// The login page's "Need an account?" / "Have an account?" switch. A new form starts with no error.
export type LoginMode = 'login' | 'register';

export function switchLoginMode(mode: LoginMode): { mode: LoginMode; error: '' } {
  return { mode: mode === 'login' ? 'register' : 'login', error: '' };
}

/** The login form's values, read from the form itself when it is submitted. */
export function readLoginForm(form: FormData): { email: string; password: string } {
  return { email: String(form.get('email') ?? '').trim(), password: String(form.get('password') ?? '') };
}
