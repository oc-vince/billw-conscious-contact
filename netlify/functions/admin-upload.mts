import type { Config, Context } from "@netlify/functions";
import { requireAdmin, audit, clientIp, NO_STORE } from "./_shared/admin-auth.mts";
import { uploadToBucket } from "./_shared/supabase.mts";

/**
 * POST /api/admin/upload   multipart/form-data, field "file"
 *
 * Accepts an image from a signed-in editor and puts it in the public
 * `press` bucket, returning its URL.
 *
 * ─── WHY THE CHECKS LOOK PARANOID ──────────────────────────────────
 * An upload endpoint is the one place where an editor's browser can
 * put a *file* on our origin. The rules:
 *
 *   1. The stored extension comes from the SNIFFED magic bytes, never
 *      from the filename and never from the browser's Content-Type.
 *      Both are attacker-controlled; the bytes are what a browser will
 *      actually act on.
 *   2. SVG is refused outright. An SVG is a document that can carry
 *      script, and the bucket is served from our Supabase origin.
 *   3. The stored name is generated here. Nothing of the user's
 *      filename reaches the path, so there is no traversal, no
 *      overwrite of someone else's file, no "x.php".
 */

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: NO_STORE });

const MAX_BYTES = 5 * 1024 * 1024; // matches the bucket's own limit

/** Identify the file from its leading bytes, not from what it claims. */
function sniff(buf: Uint8Array): { ext: string; mime: string } | null {
  const b = buf;
  if (b.length < 12) return null;

  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) {
    return { ext: "png", mime: "image/png" };
  }
  // GIF: "GIF8"
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
    return { ext: "gif", mime: "image/gif" };
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
}

export default async (req: Request, _ctx: Context) => {
  const admin = await requireAdmin(req);
  if (!admin) return json(401, { error: "Not signed in" });

  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  let file: File | null = null;
  try {
    const form = await req.formData();
    const f = form.get("file");
    if (f instanceof File) file = f;
  } catch {
    return json(400, { error: "Invalid upload" });
  }
  if (!file) return json(400, { error: "No file received" });

  if (file.size > MAX_BYTES) {
    return json(413, { error: "That image is larger than 5 MB. Please resize it first." });
  }
  if (file.size === 0) return json(400, { error: "That file is empty" });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniff(bytes);
  if (!kind) {
    // Deliberately does not say which types are allowed by name in a
    // way that invites probing — but does tell an editor what to do.
    return json(415, { error: "Only JPG, PNG, GIF or WebP images can be uploaded." });
  }

  // Name generated entirely here: date folder + random stem.
  const now = new Date();
  const folder = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const stem = crypto.randomUUID();
  const path = `${folder}/${stem}.${kind.ext}`;

  try {
    const url = await uploadToBucket("press", path, bytes, kind.mime);
    await audit({
      actor: admin.email,
      action: "upload",
      entityType: "image",
      entityId: path,
      after: { path, bytes: file.size, mime: kind.mime },
      ip: clientIp(req),
    });
    return json(200, { url, path });
  } catch (err: any) {
    console.error("admin-upload failed:", err?.message ?? err);
    return json(502, { error: "Upload failed. Please try again." });
  }
};

export const config: Config = {
  path: "/api/admin/upload",
};
