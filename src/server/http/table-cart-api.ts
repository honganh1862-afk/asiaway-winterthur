import { NextResponse } from 'next/server';
import { z } from 'zod';
import { RESTAURANT, hasStaffScreen } from '../../config/restaurant';
import type { AppDatabase } from '../db/client';
import { db } from '../db/index';
import { clearAtMidnight } from '../services/table-cart-service';
import { apiError } from './api';

/** Shared by the guest and the staff cart routes. */
const Course = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const Note = z.string().max(400);

export const CartChangeBody = z.union([
  z.object({ menuItemId: z.string().uuid(), delta: z.number().int().min(-99).max(99), course: Course.optional() }),
  z.object({ menuItemId: z.string().uuid(), quantity: z.number().int().min(0).max(99), course: Course.optional() }),
  z.object({ menuItemId: z.string().uuid(), from: Course, to: Course }),
  z.object({ menuItemId: z.string().uuid(), course: Course, note: Note }),
  z.object({ allAtOnce: z.boolean() }),
  z.object({ tableNote: Note }),
  /** The guests send their order to the staff (guests only). */
  z.object({ send: z.literal(true) }),
  /** The guests ask for a waiter to order with, or no longer; staff answer it with false. */
  z.object({ waiter: z.boolean() }),
]);

/** Live data: never kept by Vercel or the phone. */
export const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * The database, for the table and cart routes: before anything is read, the
 * tables left open from an earlier day are cleared (see clearAtMidnight). That
 * must never cost a guest the menu, so a failure there is logged and the
 * request carries on.
 */
export async function cartDb(): Promise<AppDatabase> {
  const database = await db();
  if (RESTAURANT.clearAtMidnight) {
    try {
      const cleared = await clearAtMidnight(database);
      if (cleared.length > 0) console.info(`[tables] cleared at midnight: ${cleared.join(', ')}`);
    } catch (error) {
      console.error('[tables] clearing at midnight failed; carrying on', error);
    }
  }
  return database;
}

/** Where the restaurant has no staff screen, these routes do not exist. */
export function notServedHere(): NextResponse | null {
  return hasStaffScreen() ? null : apiError('NOT_FOUND', 'Not available', undefined, 404);
}

export function invalidBody(error: z.ZodError): NextResponse {
  return apiError('VALIDATION_FAILED', 'Invalid request', { issues: error.issues.length });
}
