import { NextResponse } from 'next/server';
import { handleApiError } from '../../../../../server/http/api';
import {
  CartChangeBody,
  NO_STORE,
  cartDb,
  invalidBody,
  notServedHere,
} from '../../../../../server/http/table-cart-api';
import {
  changeCartLine,
  getTableCart,
  sendOrder,
  setAllAtOnce,
  setTableNote,
  setWaiterCall,
} from '../../../../../server/services/table-cart-service';
import { parseLocale } from '../../../../../i18n/locales';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The table's shared cart, as every phone at the table sees it. Open: the table
 * card's link is the only key. The guests send their order from here, or ask
 * for a waiter to order with; nothing reaches the kitchen until the staff
 * confirm it.
 */
export async function GET(request: Request, { params }: { params: Promise<{ number: string }> }) {
  const off = notServedHere();
  if (off) return off;
  try {
    const { number } = await params;
    const locale = parseLocale(new URL(request.url).searchParams.get('lang'));
    return NextResponse.json(await getTableCart(await cartDb(), number, locale), { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ number: string }> }) {
  const off = notServedHere();
  if (off) return off;
  try {
    const { number } = await params;
    const body = CartChangeBody.safeParse(await request.json().catch(() => null));
    if (!body.success) return invalidBody(body.error);
    const database = await cartDb();
    const change = body.data;
    if ('send' in change) await sendOrder(database, number);
    else if ('waiter' in change) await setWaiterCall(database, number, change.waiter);
    else if ('allAtOnce' in change) await setAllAtOnce(database, number, change.allAtOnce);
    else if ('tableNote' in change) await setTableNote(database, number, change.tableNote, 'guest');
    else await changeCartLine(database, number, change, 'guest');
    const locale = parseLocale(new URL(request.url).searchParams.get('lang'));
    return NextResponse.json(await getTableCart(database, number, locale), { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error);
  }
}
