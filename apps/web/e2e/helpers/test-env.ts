export const E2E_API_PORT = Number(process.env.E2E_API_PORT ?? '4000');
export const E2E_WEB_PORT = Number(process.env.E2E_WEB_PORT ?? '3000');
export const E2E_API_URL = `http://localhost:${E2E_API_PORT}`;
export const E2E_WEB_URL = `http://localhost:${E2E_WEB_PORT}`;

export function createUniqueUserCredentials(prefix = 'e2e'): {
  name: string;
  email: string;
  password: string;
} {
  const unique = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  return {
    name: `HookLab ${prefix}`,
    email: `${prefix}-${unique}@hooklab.local`,
    password: 'e2e-password-1234',
  };
}
