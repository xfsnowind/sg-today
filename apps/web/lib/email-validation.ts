/**
 * Minimal email shape + length validation for public form inputs. Not an
 * RFC-5322 parser — just enough to reject obviously malformed values before
 * they are used as a Resend `reply_to` or interpolated into an admin email
 * (L1). Resend's JSON API already blocks classic CRLF header injection; this
 * stops junk / oversized values and unverifiable reply-to addresses.
 */
export function isValidEmail(value: string): boolean {
  if (value.length === 0 || value.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
