// Small site settings that do not belong to a single row. They live as marker
// objects in the FILES bucket, so each environment keeps its own values and no
// schema change is needed to flip them.
const AUTO_APPROVE_KEY = 'settings/auto-approve';

/** True when new student signups are approved without waiting in the queue. */
export async function isAutoApproveOn(env) {
  try {
    return Boolean(await env.FILES.head(AUTO_APPROVE_KEY));
  } catch (error) {
    console.error('Unable to read the auto-approve setting.', error);
    return false;
  }
}

export async function setAutoApprove(env, on) {
  if (on) await env.FILES.put(AUTO_APPROVE_KEY, 'on');
  else await env.FILES.delete(AUTO_APPROVE_KEY);
}
