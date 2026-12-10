import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { DEFAULT_DAILY_LIMITS, canonicalJson } from '@superpay/shared';
import { pool } from '../../apps/api/src/db/pool.js';
import { hashPin, sha256Hex } from '../../apps/api/src/lib/crypto.js';
import { executeTransfer } from '../../apps/api/src/modules/transfers/execute.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../.env');
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

async function seed(): Promise<void> {
  const adminPhone = process.env.ADMIN_SEED_PHONE ?? '+919000000001';
  const adminPin = process.env.ADMIN_SEED_PIN ?? '847291';
  const adminTxnPin = process.env.ADMIN_SEED_TXN_PIN ?? '592841';

  // 1. Ensure SYSTEM account exists
  let sysAccId: string;
  const existingSys = await pool.query<{ id: string }>(
    "SELECT id FROM accounts WHERE type = 'SYSTEM'",
  );
  if (existingSys.rows[0]) {
    sysAccId = existingSys.rows[0].id;
  } else {
    const insSys = await pool.query<{ id: string }>(
      "INSERT INTO accounts (user_id, type, balance, daily_send_limit) VALUES (NULL, 'SYSTEM', 0, NULL) RETURNING id",
    );
    const created = insSys.rows[0];
    if (!created) throw new Error('Failed creating SYSTEM account');
    sysAccId = created.id;
  }

  // 2. Ensure seed ADMIN exists
  let adminUserId: string;
  const existingAdmin = await pool.query<{ id: string }>('SELECT id FROM users WHERE phone = $1', [
    adminPhone,
  ]);
  if (existingAdmin.rows[0]) {
    adminUserId = existingAdmin.rows[0].id;
  } else {
    const pinHash = await hashPin(adminPin);
    const txnPinHash = await hashPin(adminTxnPin);
    const insAdmin = await pool.query<{ id: string }>(
      `INSERT INTO users (phone, name, role, pin_hash, transaction_pin_hash, biometric_required)
       VALUES ($1, 'SuperPay Admin', 'ADMIN', $2, $3, true)
       RETURNING id`,
      [adminPhone, pinHash, txnPinHash],
    );
    const created = insAdmin.rows[0];
    if (!created) throw new Error('Failed creating ADMIN user');
    adminUserId = created.id;
  }

  // 3. Seed 5 demo users (PIN: 246813, Transaction PIN: 357924)
  const demoUsers = [
    { phone: '+919876543210', name: 'Aarav Sharma', topup: 25000 },
    { phone: '+919876543211', name: 'Diya Patel', topup: 18000 },
    { phone: '+919876543212', name: 'Kabir Verma', topup: 12000 },
    { phone: '+919876543213', name: 'Meera Nair', topup: 9000 },
    { phone: '+919876543214', name: 'Rohan Kulkarni', topup: 5000 },
  ];

  const userPinHash = await hashPin('246813');
  const userTxnPinHash = await hashPin('357924');
  const demoAccounts: Array<{ userId: string; accountId: string; name: string }> = [];

  for (const u of demoUsers) {
    const existing = await pool.query<{ user_id: string; account_id: string }>(
      `SELECT u.id AS user_id, a.id AS account_id
       FROM users u
       JOIN accounts a ON a.user_id = u.id
       WHERE u.phone = $1`,
      [u.phone],
    );

    let userId: string;
    let accountId: string;

    if (existing.rows[0]) {
      userId = existing.rows[0].user_id;
      accountId = existing.rows[0].account_id;
    } else {
      const insUser = await pool.query<{ id: string }>(
        `INSERT INTO users (phone, name, role, pin_hash, transaction_pin_hash)
         VALUES ($1, $2, 'USER', $3, $4)
         RETURNING id`,
        [u.phone, u.name, userPinHash, userTxnPinHash],
      );
      const createdUser = insUser.rows[0];
      if (!createdUser) throw new Error(`Failed creating demo user ${u.name}`);
      userId = createdUser.id;

      const insAcc = await pool.query<{ id: string }>(
        `INSERT INTO accounts (user_id, type, balance, daily_send_limit)
         VALUES ($1, 'USER', 0, $2)
         RETURNING id`,
        [userId, DEFAULT_DAILY_LIMITS.USER],
      );
      const createdAcc = insAcc.rows[0];
      if (!createdAcc) throw new Error(`Failed creating demo account ${u.name}`);
      accountId = createdAcc.id;
    }

    demoAccounts.push({ userId, accountId, name: u.name });

    const topUpKey = `seed-topup-${u.phone.replace('+', '')}`;
    await executeTransfer(
      {
        type: 'TOP_UP',
        fromAccountId: sysAccId,
        toAccountId: accountId,
        amount: u.topup,
        idempotencyKey: topUpKey,
        requestHash: sha256Hex(
          canonicalJson({
            type: 'TOP_UP',
            target_account_id: accountId,
            amount: u.topup,
            reference: 'Initial seed top-up',
          }),
        ),
        initiatedBy: adminUserId,
        actorRole: 'ADMIN',
        reference: 'Initial seed top-up',
      },
      pool,
    );
  }

  // 4. Sample P2P transfers among demo users
  const aarav = demoAccounts[0];
  const diya = demoAccounts[1];
  const kabir = demoAccounts[2];
  if (aarav && diya && kabir) {
    await executeTransfer(
      {
        type: 'P2P',
        fromAccountId: aarav.accountId,
        toAccountId: diya.accountId,
        amount: 1250,
        idempotencyKey: 'seed-p2p-aarav-diya-1',
        requestHash: sha256Hex(
          canonicalJson({
            type: 'P2P',
            to_account_id: diya.accountId,
            amount: 1250,
            reference: 'Dinner split',
            checkout_session_id: null,
          }),
        ),
        initiatedBy: aarav.userId,
        actorRole: 'USER',
        reference: 'Dinner split',
      },
      pool,
    );

    await executeTransfer(
      {
        type: 'P2P',
        fromAccountId: diya.accountId,
        toAccountId: kabir.accountId,
        amount: 450,
        idempotencyKey: 'seed-p2p-diya-kabir-1',
        requestHash: sha256Hex(
          canonicalJson({
            type: 'P2P',
            to_account_id: kabir.accountId,
            amount: 450,
            reference: 'Cab fare',
            checkout_session_id: null,
          }),
        ),
        initiatedBy: diya.userId,
        actorRole: 'USER',
        reference: 'Cab fare',
      },
      pool,
    );
  }

  console.log('Seed completed.');
  console.log(`Admin login: phone=${adminPhone}, pin=${adminPin}, txn_pin=${adminTxnPin}`);
  console.log('Demo users: +919876543210..14, pin=246813, txn_pin=357924');
}

seed()
  .catch((err: unknown) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
