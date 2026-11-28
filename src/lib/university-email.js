// CampusMarket is only for University of Visayas students, so any address that
// is set on an account must be on the campus domain.
export const UNIVERSITY_EMAIL_DOMAIN = 'uv.edu.ph';
export const UNIVERSITY_EMAIL_HINT = `Use your University of Visayas email address (name@${UNIVERSITY_EMAIL_DOMAIN}).`;

const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** True for a well-formed address on the campus domain. */
export function isUniversityEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (email.length === 0 || email.length > 150) return false;
  if (!EMAIL_SHAPE.test(email)) return false;
  return email.endsWith(`@${UNIVERSITY_EMAIL_DOMAIN}`);
}
