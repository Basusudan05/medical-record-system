import { createClient } from '@supabase/supabase-js';
import { config } from './env.js';

/**
 * Supabase admin client — uses the service-role key.
 * Bypasses RLS. NEVER expose this to the frontend.
 *
 * The backend is started with `node --use-system-ca` which makes Node
 * trust the Windows system certificate store. This correctly handles
 * environments where HTTPS traffic is intercepted by security software
 * (e.g. Avast Web Shield) that installs its own CA into Windows.
 */
if (!config.supabaseUrl || !config.supabaseServiceKey) {
  console.error('[supabaseAdmin] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env');
}

export const supabaseAdmin = createClient(
  config.supabaseUrl,
  config.supabaseServiceKey,
  {
    auth: {
      autoRefreshToken:   false,
      persistSession:     false,
      detectSessionInUrl: false,
    },
  }
);
