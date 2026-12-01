import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class WorkspaceNameDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  name!: string;
}
export class MemberRoleDto {
  @ApiProperty({ enum: ['editor', 'viewer'] }) @IsIn(['editor', 'viewer']) role!:
    'editor' | 'viewer';
}
export class AddWorkspaceMemberDto extends MemberRoleDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  email!: string;
}
export class TransferWorkspaceDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() userId!: string;
}
