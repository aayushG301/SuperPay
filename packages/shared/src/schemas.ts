import { z } from 'zod';
import { MAX_TOPUP_AMOUNT, MIN_TRANSFER_AMOUNT } from './constants.js';
import { normalizePhone } from './phone.js';
import { isValidPin } from './pin.js';

export const phoneSchema = z
  .string()
  .trim()
  .min(8)
  .max(20)
  .transform((val, ctx) => {
    const normalized = normalizePhone(val);
    if (!normalized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid phone number',
      });
      return z.NEVER;
    }
    return normalized;
  });

export const pinSchema = z
  .string()
  .refine(isValidPin, {
    message: 'PIN must be 6 digits and cannot be all-same or sequential',
  });

export const rawPinInputSchema = z.string().regex(/^[0-9]{6}$/, 'PIN must be 6 digits');

export const amountSchema = z
  .number()
  .int('Amount must be a whole number in rupees')
  .min(MIN_TRANSFER_AMOUNT, 'Amount must be at least ₹1')
  .max(1_000_000_000, 'Amount exceeds safe bounds');

export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,128}$/, 'Idempotency-Key must be 8-128 chars of [A-Za-z0-9_-]');

export const registerSchema = z
  .object({
    phone: phoneSchema,
    name: z.string().trim().min(1).max(100),
    role: z.enum(['USER', 'MERCHANT']),
    business_name: z.string().trim().min(1).max(120).optional(),
    pin: pinSchema,
    transaction_pin: pinSchema,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.role === 'MERCHANT' && !data.business_name) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['business_name'],
        message: 'business_name is required for MERCHANT registration',
      });
    }
    if (data.pin === data.transaction_pin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['transaction_pin'],
        message: 'Transaction PIN must differ from login PIN',
      });
    }
  });

export const loginSchema = z
  .object({
    phone: phoneSchema,
    pin: rawPinInputSchema,
  })
  .strict();

export const changePinSchema = z
  .object({
    current_pin: rawPinInputSchema,
    new_pin: pinSchema,
  })
  .strict();

export const createTransferSchema = z
  .object({
    to_account_id: z.string().uuid(),
    amount: amountSchema,
    transaction_pin: rawPinInputSchema,
    reference: z.string().trim().max(100).optional(),
    checkout_session_id: z.string().uuid().optional(),
    webauthn_response: z.record(z.unknown()).optional(),
  })
  .strict();

export const adminTopUpSchema = z
  .object({
    target_account_id: z.string().uuid(),
    amount: z.number().int().min(MIN_TRANSFER_AMOUNT).max(MAX_TOPUP_AMOUNT),
    transaction_pin: rawPinInputSchema,
    reference: z.string().trim().max(100).optional(),
    nonce: z.string().min(8).max(128).optional(),
    webauthn_response: z.record(z.unknown()).optional(),
  })
  .strict();

export const adminTopUpChallengeSchema = z
  .object({
    target_account_id: z.string().uuid(),
    amount: z.number().int().min(MIN_TRANSFER_AMOUNT).max(MAX_TOPUP_AMOUNT),
    idempotency_key: idempotencyKeySchema,
  })
  .strict();

export const blockAccountSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const updateLimitSchema = z
  .object({
    daily_send_limit: z.number().int().positive().max(1_000_000_000).nullable(),
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateTransferInput = z.infer<typeof createTransferSchema>;
export type AdminTopUpInput = z.infer<typeof adminTopUpSchema>;

