// Where the browser's auth client sends requests: <API base>/api/auth.
// The full path goes in baseURL because Better Auth ignores basePath whenever
// baseURL already has a path, as the Supabase one does (…/functions/v1).
// Without this, the hosted site posted to …/functions/v1/sign-up/email (404).
export const authBaseURL = (apiBase: string, origin: string) => `${(apiBase || origin).replace(/\/+$/, '')}/api/auth`;
