import { Type } from 'class-transformer';
import {ArrayMaxSize, ArrayMinSize, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested,} from 'class-validator';

export class CheckoutItemDto {
  @IsInt() productId!: number;
  @IsInt() @Min(1) @Max(99) qty!: number;
  @IsInt() @Min(0) seenPriceCents!: number;
}

export class CheckoutDto {
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CheckoutItemDto)
  items!: CheckoutItemDto[];

  @IsOptional() @IsString() @MaxLength(40) promoCode?: string;
}