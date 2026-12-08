import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed approve/reject links (FR-APR-2, ADR-009): `<payload>.<HMAC-SHA256>`, both base64url.
 * The payload is the approval id (16 bytes) and the expiry (4 bytes, Unix seconds), so the token
 * fits in a URL path segment (~71 chars). The approval row names its approver; the token never
 * signs anyone in. Single use comes from the approval no longer being PENDING once decided.
 */
export interface ApprovalLink {
  approvalId: string;
  expiresAt: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const mac = (key: Buffer, payload: string) =>
  createHmac('sha256', key).update(payload).digest('base64url');

export function signApprovalLink(key: Buffer, link: ApprovalLink): string {
  if (!UUID.test(link.approvalId)) throw new Error('Approval ids are UUIDs');
  const expiry = Buffer.alloc(4);
  expiry.writeUInt32BE(Math.floor(link.expiresAt.getTime() / 1000));
  const payload = Buffer.concat([
    Buffer.from(link.approvalId.replaceAll('-', ''), 'hex'),
    expiry,
  ]).toString('base64url');
  return `${payload}.${mac(key, payload)}`;
}

/** The link's content, or null when the signature is wrong, it is malformed or expired. */
export function verifyApprovalLink(key: Buffer, token: string, now: Date): ApprovalLink | null {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(mac(key, payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const bytes = Buffer.from(payload, 'base64url');
  if (bytes.length !== 20) return null;
  const expiresAt = new Date(bytes.readUInt32BE(16) * 1000);
  if (expiresAt.getTime() <= now.getTime()) return null;
  const hex = bytes.subarray(0, 16).toString('hex');
  const approvalId = [0, 8, 12, 16, 20]
    .map((start, i, all) => hex.slice(start, all[i + 1] ?? 32))
    .join('-');
  return { approvalId, expiresAt };
}
