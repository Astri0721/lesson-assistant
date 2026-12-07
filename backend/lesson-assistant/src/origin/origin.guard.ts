import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import type { Request } from 'express'

/** 与旧 web/server.mjs originAllowed 一致：无 origin 放行；否则只允许本机 HTTP 来源。 */
export function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true
  return /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)
}

@Injectable()
export class OriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>()
    if (!originAllowed(request.headers.origin)) {
      throw new ForbiddenException({ ok: false, error: '拒绝跨站写入' })
    }
    return true
  }
}
