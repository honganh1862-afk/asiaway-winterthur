import { NextResponse } from 'next/server';
import { apiError, handleApiError } from '../../../../../../server/http/api';
import {
  CartChangeBody,
  NO_STORE,
  cartDb,
  invalidBody,
  notServedHere,
} from '../../../../../../server/http/table-cart-api';
import { requireStaff } from '../../../../../../server/staff/auth';
import {
  changeCartLine,
  getTableCart,
  setAllAtOnce,
  setTableNote,
  setWaiterCall,
} from '../../../../../../server/services/table-cart-service';
import { parseLocale } from '../../../../../../i18n/locales';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ number: string }> }) {
  const off = notServedHere();
  if (off) return off;
  try {
    requireStaff(request);
    const { number } = await params;
    const locale = parseLocale(new URL(request.url).searchParams.get('lang'));
    return NextResponse.json(await getTableCart(await cartDb(), number, locale), { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Staff add, change or remove a dish (a guest ordering from the printed card,
 * or a correction), type a request, or answer a call for a waiter
 * (`{ "waiter": false }`). Sending the order is the guests' step, not theirs.
 */
export async function POST(request: Request, { params }: { params: Promise<{ number: string }> }) {
  const off = notServedHere();
  if (off) return off;
  try {
    const staff = requireStaff(request);
    const { number } = await params;
    const body = CartChangeBody.safeParse(await request.json().catch(() => null));
    if (!body.success) return invalidBody(body.error);
    const change = body.data;
    if ('send' in change || ('waiter' in change && change.waiter)) {
      return apiError('VALIDATION_FAILED', 'Staff confirm the order; sending it is the guests\' step');
    }
    const database = await cartDb();
    if ('waiter' in change) await setWaiterCall(database, number, false);
    else if ('allAtOnce' in change) await setAllAtOnce(database, number, change.allAtOnce);
    else if ('tableNote' in change) await setTableNote(database, number, change.tableNote, { staff });
    else await changeCartLine(database, number, change, { staff });
    const locale = parseLocale(new URL(request.url).searchParams.get('lang'));
    return NextResponse.json(await getTableCart(database, number, locale), { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error);
  }
}
