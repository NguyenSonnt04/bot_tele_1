import { createHash } from 'node:crypto';

export const adminAudience = 'bot-admin';

export function jwtSigningSecret(secret: string | undefined): string {
  if (!secret || secret.trim().length < 32 || /^dev-change-me/i.test(secret.trim())) {
    throw new Error('Set a unique JWT_SECRET of at least 32 random characters. See docs/admin-access.md.');
  }
  return secret;
}

// Deny the original published bootstrap password even on pre-upgrade databases.
export function isPublishedPassword(password: string) {
  return createHash('sha256').update(password).digest('hex') ===
    'ad89b64d66caa8e30e5d5ce4a9763f4ecc205814c412175f3e2c50027471426d';
}

export function passwordChangeError(password: string): string | undefined {
  if (password.length < 6) return 'Mật khẩu mới tối thiểu 6 ký tự.';
  if (Buffer.byteLength(password) > 72) return 'Mật khẩu mới tối đa 72 byte.';
  if (isPublishedPassword(password)) return 'Mật khẩu mẫu đã bị chặn. Hãy chọn mật khẩu riêng.';
}

export function seedPassword(value?: string): string {
  if (!value || value.trim().length < 16 || value !== value.trim() || Buffer.byteLength(value) > 72 || isPublishedPassword(value)) {
    throw new Error('Set SEED_ADMIN_PASSWORD to a unique password (16–72 bytes). See docs/admin-access.md.');
  }
  return value;
}
