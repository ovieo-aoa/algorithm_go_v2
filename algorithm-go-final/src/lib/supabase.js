import { createClient } from '@supabase/supabase-js';

const cleanEnv = (val) =>
  typeof val === 'string' ? val.trim().replace(/^["']|["']$/g, '') : '';

const rawUrl = cleanEnv(import.meta.env.VITE_SUPABASE_URL).replace(/\/+$/, '');
const supabaseAnonKey = cleanEnv(import.meta.env.VITE_SUPABASE_ANON_KEY);

const isValidHttpUrl = /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(rawUrl);

if (rawUrl && !isValidHttpUrl) {
  console.error(
    `[Supabase Config Error] VITE_SUPABASE_URL is malformed: "${rawUrl}". It must start with https://`
  );
}

export const isSupabaseConfigured = Boolean(isValidHttpUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured
  ? createClient(rawUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    })
  : null;
