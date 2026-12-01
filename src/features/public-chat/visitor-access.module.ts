import { Module } from '@nestjs/common';
import { VisitorAccess } from './visitor-access.service';
@Module({ providers: [VisitorAccess], exports: [VisitorAccess] })
export class VisitorAccessModule {}
