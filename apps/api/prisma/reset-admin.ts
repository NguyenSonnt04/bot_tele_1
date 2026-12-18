import { config } from 'dotenv';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { passwordChangeError } from '../src/common/admin-security';

const { parsed: fileEnv } = config({ path: resolve(__dirname, '../../../.env'), quiet: true });

class ResetError extends Error {}

function passwordFromEnv(username: string): string {
  if (!fileEnv?.DATABASE_URL) throw new ResetError('Thiếu DATABASE_URL trong .env ở thư mục gốc.');
  if (fileEnv.DATABASE_URL !== process.env.DATABASE_URL) {
    throw new ResetError('DATABASE_URL trong terminal khác với .env. Kiểm tra lại cơ sở dữ liệu đích.');
  }
  const internal = fileEnv.INTERNAL_ADMIN_USERNAME?.trim();
  if (fileEnv.SEED_ADMIN_USERNAME?.trim() !== username || (internal && internal !== username)) {
    throw new ResetError('Tên đăng nhập không khớp với SEED_ADMIN_USERNAME hoặc INTERNAL_ADMIN_USERNAME trong .env.');
  }
  const password = fileEnv.SEED_ADMIN_PASSWORD;
  if (!password) throw new ResetError('Thiếu SEED_ADMIN_PASSWORD trong .env.');
  if (password !== password.trim()) throw new ResetError('Bỏ khoảng trắng ở hai đầu SEED_ADMIN_PASSWORD.');
  const validationError = passwordChangeError(password);
  if (validationError) throw new ResetError(`SEED_ADMIN_PASSWORD không hợp lệ. ${validationError}`);
  return password;
}

async function reset() {
  const fromEnv = process.argv[2] === '--from-env';
  const username = process.argv[fromEnv ? 3 : 2]?.trim();
  if (!username || process.argv.length !== (fromEnv ? 4 : 3) || (!fromEnv && !process.stdout.isTTY)) {
    throw new ResetError(fromEnv
      ? 'Cú pháp đúng là npm run admin:sync-env -- <username>.'
      : 'Chạy npm run admin:reset -- <username> trong terminal tương tác riêng.');
  }
  const password = fromEnv
    ? passwordFromEnv(username)
    : randomBytes(24).toString('base64url');
  const prisma = new PrismaClient();
  try {
    const passwordHash = await bcrypt.hash(password, 10);
    const revoked = await prisma.$transaction(async tx => {
      const admin = await tx.adminUser.findFirst({
        where: { username, isSuperAdmin: true, isActive: true }, select: { id: true, passwordHash: true },
      });
      if (!admin) throw new ResetError('Không tìm thấy Super Admin đang hoạt động với tên này.');
      await tx.adminUser.update({
        where: { id: admin.id, username, passwordHash: admin.passwordHash, isSuperAdmin: true, isActive: true },
        data: { passwordHash },
      });
      const sessions = await tx.adminSession.updateMany({
        where: { adminUserId: admin.id, revokedAt: null }, data: { revokedAt: new Date() },
      });
      await tx.auditLog.create({ data: {
        action: 'ADMIN_PASSWORD_RESET_LOCAL', targetType: 'admin_users', targetId: String(admin.id),
      } });
      return sessions.count;
    });
    if (fromEnv) console.log(`Đã đồng bộ mật khẩu từ .env và thu hồi ${revoked} phiên.`);
    else console.log('New admin password (shown once):', password);
  } finally {
    await prisma.$disconnect();
  }
}

reset().catch(error => {
  // Do not print raw database errors, URLs or password values.
  if (error instanceof ResetError) console.error(error.message);
  else if ((error?.errorCode ?? error?.code) === 'P1001') {
    console.error('Không kết nối được PostgreSQL. Nếu dùng cơ sở dữ liệu cục bộ, chạy npm run db:start.');
  } else {
    console.error('Không thể đặt mật khẩu. Kiểm tra kết nối và cấu trúc cơ sở dữ liệu theo docs/admin-access.md.');
  }
  process.exitCode = 1;
});
