import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { internalAdminUsername } from '../internal-mode';

@Injectable()
export class HostedModeGuard implements CanActivate {
  canActivate(): boolean {
    if (internalAdminUsername()) {
      throw new NotFoundException('Tính năng này đã tắt ở chế độ nội bộ.');
    }
    return true;
  }
}
