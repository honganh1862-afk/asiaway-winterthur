import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '../../../../../../server/http/api';
import { NO_STORE, cartDb, invalidBody, notServedHere } from '../../../../../../server/http/table-cart-api';
import { requireStaff } from '../../../../../../server/staff/auth';
import { confirmOrder, getTableCart } from '../../../../../../server/services/table-cart-service';
import { parseLocale } from '../../../../../../i18n/locales';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `{ "scope": "sent" }`: what the guests sent (and the staff added) goes to the
 * kitchen, leaving what they are still choosing. `{ "scope": "all" }`, or no
 * body: the whole list, checked with the guests at the table.
 */
const ConfirmBody = z.object({ scope: z.enum(['sent', 'all']).default('all') });

/** Malformed JSON fails validation like any other bad body, rather than as a server error. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ number: string }> }) {
  const off = notServedHere();
  if (off) return off;
  try {
    const staff = requireStaff(request);
    const { number } = await params;
    // No body at all is the whole list, as before there was a choice.
    const text = await request.text();
    const body = ConfirmBody.safeParse(text.trim() ? parseJson(text) : {});
    if (!body.success) return invalidBody(body.error);
    const database = await cartDb();
    await confirmOrder(database, number, staff, body.data.scope);
    const locale = parseLocale(new URL(request.url).searchParams.get('lang'));
    return NextResponse.json(await getTableCart(database, number, locale), { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error);
  }
}
