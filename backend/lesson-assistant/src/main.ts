import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import type { NextFunction, Request, Response } from 'express'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { AppModule } from './app.module.js'
import { paths } from './core/paths.js'

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule)
  // 生产形态（Q3=A）：43130 同时托管前端 dist；非 /api 的 GET 回退 index.html（SPA 路由）
  if (existsSync(paths.frontendDist)) {
    app.useStaticAssets(paths.frontendDist)
    const instance = app.getHttpAdapter().getInstance() as {
      use: (fn: (req: Request, res: Response, next: NextFunction) => void) => unknown
    }
    instance.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/')) {
        res.sendFile(join(paths.frontendDist, 'index.html'))
        return
      }
      next()
    })
  }
  const port = Number(process.env.PORT ?? 43130)
  await app.listen(port)
  console.log('course-assistant backend listening on http://127.0.0.1:' + port)
}

void bootstrap()
