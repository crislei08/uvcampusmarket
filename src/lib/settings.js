// Site-wide settings that should be visible and auditable in the database.
// They live in public.site_settings (key/value, with updated_at/updated_by) and
// are read/written through the service role key, so only the Worker touches them.
const SETTING_KEY = 'auto_approve_signups';

function rest(env, path, init = {}) {
  return fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SECRET_KEY,
      Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
      ...(init.headers || {}),
    },
  });
}

/** True when new student signups are approved without waiting in the queue. */
export async function isAutoApproveOn(env) {
  try {
    const res = await rest(env, `site_settings?key=eq.${SETTING_KEY}&select=value`);
    if (!res.ok) {
      console.error('Unable to read the auto-approve setting.', res.status, await res.text().catch(() => ''));
      return false;
    }
    const rows = await res.json();
    return Array.isArray(rows) && rows.length > 0 && rows[0].value === 'true';
  } catch (error) {
    console.error('Unable to read the auto-approve setting.', error);
    return false;
  }
}

export async function setAutoApprove(env, on, updatedBy) {
  const body = {
    key: SETTING_KEY,
    value: on ? 'true' : 'false',
    updated_at: new Date().toISOString(),
    updated_by: updatedBy ?? null,
  };
  const res = await rest(env, 'site_settings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Could not save the auto-approve setting (${res.status}): ${text}. If this is a 403/42501, run in the Supabase SQL editor: grant all on table public.site_settings to service_role;`);
  }
  // Best-effort cleanup of the old R2 marker so the setting lives in one place.
  try {
    await env.FILES.delete('settings/auto-approve');
  } catch (error) {
    console.error('Unable to remove the legacy auto-approve marker.', error);
  }
}
