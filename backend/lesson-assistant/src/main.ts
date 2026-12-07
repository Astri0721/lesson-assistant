import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module.js'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  const port = Number(process.env.PORT ?? 43130)
  await app.listen(port)
  console.log('course-assistant backend listening on http://127.0.0.1:' + port)
}

void bootstrap()
