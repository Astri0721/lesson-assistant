import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { AppModule } from '../src/app.module.js'

describe('AppController (e2e)', () => {
  let app: INestApplication

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleFixture.createNestApplication()
    await app.init()
  })

  afterEach(async () => {
    await app.close()
  })

  it('/api/health 返回 ok', () => {
    return request(app.getHttpServer()).get('/api/health').expect(200).expect((res) => {
      expect(res.body.ok).toBe(true)
      expect(res.body.version).toBe(1)
    })
  })
})
