import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsString, MaxLength, ValidateIf } from 'class-validator';
import { productNoticeTypes, type ProductNotice, type ProductNoticeType } from '@bot/shared';

export class RestockOptionsDto {
  // Keep implicit conversion from turning the string "false" into a broadcast.
  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  notifyRestock?: boolean;

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  notifyChannel?: boolean;
}

export class ProductNoticeDto extends RestockOptionsDto implements ProductNotice {
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(productNoticeTypes)
  noticeType?: ProductNoticeType;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['Mua ngay', 'Xem sản phẩm'])
  buttonLabel?: 'Mua ngay' | 'Xem sản phẩm';

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  quantity?: number;

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  salePriceVnd?: number;

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(100)
  title?: string;

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(2000)
  message?: string;
}
