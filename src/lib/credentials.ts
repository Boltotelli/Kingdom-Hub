export const USERNAME = /^[a-z0-9][a-z0-9_.-]{2,31}$/;

// Supabase Auth needs an address. This one can never receive mail, people only ever see their username.
export const loginEmail = (username: string) => `${username.trim().toLowerCase()}@accounts.kingdom-hub.invalid`;

export function passwordProblem(password: unknown, username: string): string | null {
  if (typeof password !== 'string' || password.length < 10) return 'password_short';
  if (password.length > 72) return 'password_long';
  if (password.toLowerCase().includes(username.toLowerCase())) return 'password_has_username';
  return null;
}
