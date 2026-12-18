/**
 * The sign-in email.
 *
 * Deliberately plain: no tracking, no images, no marketing furniture.
 * A link in this message grants full access to the dashboard, so the
 * mail itself should look like exactly what it is and nothing else.
 */

const API = "https://api.resend.com/emails";

export async function sendAdminLoginLink(
  email: string,
  link: string,
  ip: string
): Promise<void> {
  const key = process.env.RESEND_API_KEY;

  // A separate sender from the customer-facing order mail. A sign-in
  // link arriving from "orders@" reads like phishing, which is the
  // wrong instinct to train in the people holding the keys.
  // Falls back to EMAIL_FROM so a missing variable can't break login.
  const from =
    process.env.ADMIN_EMAIL_FROM ||
    process.env.EMAIL_FROM;

  if (!key || !from) {
    console.error("RESEND_API_KEY or a sender address is not set — cannot send sign-in link");
    throw new Error("email not configured");
  }

  const text = [
    "Sign in to the Bill W. Conscious Contact dashboard",
    "",
    "Open this link to sign in:",
    link,
    "",
    "The link works once and expires in 15 minutes.",
    "",
    `Requested from ${ip}.`,
    "If that wasn't you, ignore this email — nobody can sign in without",
    "opening the link above, and it will expire on its own.",
  ].join("\n");

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f4f2ed;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f2ed;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:520px;background:#fff;border-radius:6px;overflow:hidden;font-family:Helvetica,Arial,sans-serif;">
        <tr><td style="background:#141414;padding:24px 32px;text-align:center;">
          <div style="color:#d8bd86;font-size:17px;letter-spacing:.06em;font-family:Georgia,serif;">Bill W. Conscious Contact</div>
        </td></tr>
        <tr><td style="padding:32px;">
          <h1 style="margin:0 0 14px;font-size:19px;color:#1a1a1a;font-weight:600;">Sign in to the dashboard</h1>
          <p style="margin:0 0 22px;color:#555;font-size:15px;line-height:1.6;">
            Click the button below. The link works once and expires in 15 minutes.
          </p>
          <div style="margin:0 0 24px;">
            <a href="${link}"
               style="display:inline-block;background:#1a1a1a;color:#f5e6c8;text-decoration:none;padding:12px 26px;border-radius:3px;font-size:15px;">
              Sign in
            </a>
          </div>
          <p style="margin:0;color:#777;font-size:13px;line-height:1.6;">
            Requested from ${ip}. If that wasn&rsquo;t you, ignore this email &mdash;
            nobody can sign in without opening the link, and it expires on its own.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  const res = await fetch(API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: "Your sign-in link",
      html,
      text,
    }),
  });

  if (!res.ok) {
    const body: any = await res.json().catch(() => null);
    throw new Error(`Resend ${res.status}: ${body?.message ?? "unknown error"}`);
  }
}
