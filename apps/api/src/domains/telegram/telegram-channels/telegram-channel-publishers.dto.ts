import { ArrayMaxSize, ArrayUnique, IsArray, IsString } from 'class-validator';

export class SetChannelPublishersDto {
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  botSourceIds!: string[];
}
