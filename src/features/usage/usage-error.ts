import { HttpException } from '@nestjs/common';
export class UsageError extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status = 429,
  ) {
    super({ code, message }, status);
  }
}
