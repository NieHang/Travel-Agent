import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './app.module.js';
import { AccessTokenService } from './auth/access-token.service.js';
import { PrismaService } from './prisma/prisma.service.js';

describe('app HTTP routes', () => {
  let app: INestApplication | undefined;

  const compileApp = () => Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue({})
    .compile();

  beforeEach(() => {
    vi.stubEnv('JWT_ACCESS_SECRET', 'test-access-secret-at-least-32-chars-long');
    vi.stubEnv('LLM_FAKE', '1');
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.unstubAllEnvs();
  });

  async function startApp() {
    const module = await compileApp();
    app = module.createNestApplication();
    await app.init();
    return request(app.getHttpServer());
  }

  it('keeps health public and hello protected', async () => {
    const http = await startApp();
    await http.get('/health').expect(200);
    await http.get('/hello').expect(401);
    const token = await app!.get(AccessTokenService).sign('test-user');
    await http.get('/hello').auth(token, { type: 'bearer' })
      .expect(200, { message: 'Hello World!' });
  });
});
