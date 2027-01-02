// The login page's "Need an account?" / "Have an account?" switch. A new form starts with no error.
export type LoginMode = 'login' | 'register';

export function switchLoginMode(mode: LoginMode): { mode: LoginMode; error: '' } {
  return { mode: mode === 'login' ? 'register' : 'login', error: '' };
}
