export function internalAdminUsername(): string | undefined {
  return process.env.INTERNAL_ADMIN_USERNAME?.trim() || undefined;
}
