import crypto from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestInfra, type TestInfra } from './helpers/containers.js';

describe('Phase 1 auth, lockout, CSRF, and RBAC matrix', () => {
  let infra: TestInfra;
  let app: Express;
  const webOrigin = 'http://localhost:3000';

  type ErrBody = { error: { code: string } };
  type UserBody = { user: { account_id: string } };
  type TransferBody = { transfer: { id: string; status: string } };

  beforeAll(async () => {
    infra = await startTestInfra();

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = infra.appUrl;
    process.env.REDIS_URL = infra.redisUrl;
    process.env.WEB_ORIGIN = webOrigin;
    process.env.API_PUBLIC_URL = 'http://localhost:4000';
    process.env.SESSION_COOKIE_NAME = 'superpay_sid';
    process.env.WEBAUTHN_RP_ID = 'localhost';
    process.env.WEBAUTHN_RP_NAME = 'SuperPay';
    process.env.WEBAUTHN_ORIGIN = webOrigin;
    process.env.WEBHOOK_SECRET_ENC_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';
    process.env.API_KEY_PEPPER = 'test_pepper_32_characters_minimum_length_ok';
    process.env.LOG_LEVEL = 'silent';
    process.env.DEV_SKIP_BIOMETRIC = 'true';

    // Create SYSTEM account
    await infra.appPool.query(
      "INSERT INTO accounts (user_id, type, balance, daily_send_limit) VALUES (NULL, 'SYSTEM', 0, NULL)",
    );

    const { createApp } = await import('../../apps/api/src/app.js');
    const { redis } = await import('../../apps/api/src/lib/redis.js');
    if (redis.status === 'wait') {
      await redis.connect();
    }
    app = createApp();
  }, 120_000);

  afterAll(async () => {
    const { pool } = await import('../../apps/api/src/db/pool.js');
    const { redis } = await import('../../apps/api/src/lib/redis.js');
    await Promise.allSettled([pool.end(), redis.quit()]);
    await infra.stop();
  });

  it('rejects state-changing requests missing or mismatched Origin header (CSRF)', async () => {
    const resNoOrigin = await request(app)
      .post('/auth/login')
      .send({ phone: '+919800000010', pin: '246813' });
    expect(resNoOrigin.status).toBe(403);
    expect((resNoOrigin.body as ErrBody).error.code).toBe('FORBIDDEN');

    const resEvilOrigin = await request(app)
      .post('/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ phone: '+919800000010', pin: '246813' });
    expect(resEvilOrigin.status).toBe(403);
  });

  it('locks phone after 5 wrong PIN attempts and returns identical error for unknown phone', async () => {
    const reg = await request(app)
      .post('/auth/register')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.1')
      .send({
        name: 'Lock Test',
        phone: '+919877770001',
        role: 'USER',
        pin: '246813',
        transaction_pin: '357924',
      });
    expect(reg.status).toBe(201);

    // Unknown phone vs wrong PIN return identical INVALID_CREDENTIALS
    const unknownRes = await request(app)
      .post('/auth/login')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.1')
      .send({ phone: '+919877779999', pin: '112233' });
    expect(unknownRes.status).toBe(401);
    expect((unknownRes.body as ErrBody).error.code).toBe('INVALID_CREDENTIALS');

    for (let i = 0; i < 4; i++) {
      const wrong = await request(app)
        .post('/auth/login')
        .set('Origin', webOrigin)
        .set('X-Forwarded-For', '10.0.0.1')
        .send({ phone: '+919877770001', pin: '998877' });
      expect(wrong.status).toBe(401);
      expect((wrong.body as ErrBody).error.code).toBe('INVALID_CREDENTIALS');
    }

    // 5th failure locks account
    const fifth = await request(app)
      .post('/auth/login')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.1')
      .send({ phone: '+919877770001', pin: '998877' });
    expect(fifth.status).toBe(423);
    expect((fifth.body as ErrBody).error.code).toBe('ACCOUNT_LOCKED');

    // Correct PIN still rejected while locked
    const lockedTry = await request(app)
      .post('/auth/login')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.1')
      .send({ phone: '+919877770001', pin: '246813' });
    expect(lockedTry.status).toBe(423);
    expect((lockedTry.body as ErrBody).error.code).toBe('ACCOUNT_LOCKED');
  });

  it('enforces RBAC, resource isolation (404 on other user transfer), and blocked account restrictions', async () => {
    const agentA = request.agent(app);
    const agentB = request.agent(app);
    const agentAdmin = request.agent(app);

    const regA = await agentA
      .post('/auth/register')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.2')
      .send({
        name: 'User A',
        phone: '+919877770002',
        role: 'USER',
        pin: '246813',
        transaction_pin: '357924',
      });
    expect(regA.status).toBe(201);
    const accAId = (regA.body as UserBody).user.account_id;

    const regB = await agentB
      .post('/auth/register')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.3')
      .send({
        name: 'User B',
        phone: '+919877770003',
        role: 'USER',
        pin: '246813',
        transaction_pin: '357924',
      });
    expect(regB.status).toBe(201);
    const accBId = (regB.body as UserBody).user.account_id;

    // Anonymous -> 401
    const anonRes = await request(app).get('/me/account').set('X-Forwarded-For', '10.0.0.4');
    expect(anonRes.status).toBe(401);

    // USER calling /admin/overview -> 403
    const userAdminRes = await agentA
      .get('/admin/overview')
      .set('X-Forwarded-For', '10.0.0.2');
    expect(userAdminRes.status).toBe(403);

    // Create ADMIN in DB and sign in
    const { hashPin } = await import('../../apps/api/src/lib/crypto.js');
    await infra.appPool.query(
      `INSERT INTO users (phone, name, role, pin_hash, transaction_pin_hash, biometric_required)
       VALUES ('+919000000010', 'Admin', 'ADMIN', $1, $2, true)`,
      [await hashPin('847291'), await hashPin('592841')],
    );

    const admLogin = await agentAdmin
      .post('/auth/login')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.5')
      .send({ phone: '+919000000010', pin: '847291' });
    expect(admLogin.status).toBe(200);

    // Admin tops up User A
    const topUp = await agentAdmin
      .post('/admin/top-ups')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.5')
      .set('Idempotency-Key', `topup-${crypto.randomUUID()}`)
      .send({
        target_account_id: accAId,
        amount: 1000,
        transaction_pin: '592841',
      });
    expect(topUp.status).toBe(201);
    const topUpId = (topUp.body as TransferBody).transfer.id;

    // User B cannot view User A's top-up -> 404 (not 403)
    const leakCheck = await agentB
      .get(`/transfers/${topUpId}`)
      .set('X-Forwarded-For', '10.0.0.3');
    expect(leakCheck.status).toBe(404);

    // Admin blocks User A -> User A session fails with ACCOUNT_BLOCKED, login rejected, can still receive from B
    const blockRes = await agentAdmin
      .post(`/admin/accounts/${accAId}/block`)
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.5')
      .send({ reason: 'Suspicious test activity' });
    expect(blockRes.status).toBe(200);

    const blockedMe = await agentA.get('/auth/me').set('X-Forwarded-For', '10.0.0.2');
    expect(blockedMe.status).toBe(403);
    expect((blockedMe.body as ErrBody).error.code).toBe('ACCOUNT_BLOCKED');

    const blockedLogin = await request(app)
      .post('/auth/login')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.6')
      .send({ phone: '+919877770002', pin: '246813' });
    expect(blockedLogin.status).toBe(403);
    expect((blockedLogin.body as ErrBody).error.code).toBe('ACCOUNT_BLOCKED');

    // Top-up B and B sends to blocked A -> succeeds!
    await agentAdmin
      .post('/admin/top-ups')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.5')
      .set('Idempotency-Key', `topup-b-${crypto.randomUUID()}`)
      .send({ target_account_id: accBId, amount: 500, transaction_pin: '592841' });

    const payToBlocked = await agentB
      .post('/transfers')
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', '10.0.0.3')
      .set('Idempotency-Key', `pay-blk-${crypto.randomUUID()}`)
      .send({ to_account_id: accAId, amount: 200, transaction_pin: '357924' });
    expect(payToBlocked.status).toBe(201);
    expect((payToBlocked.body as TransferBody).transfer.status).toBe('SUCCESSFUL');
  });
});
