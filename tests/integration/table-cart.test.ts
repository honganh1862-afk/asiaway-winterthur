import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestContext } from '../helpers/db';
import { dailyResets, menuItems, restaurantTables, tableCarts } from '../../src/server/db/schema';
import { applyShippedMenu, loadShippedMenu } from '../../src/server/menu/sync-menu';
import { RESTAURANT_PROFILES } from '../../src/config/restaurant';
import {
  CLEARED_AT_MIDNIGHT,
  clearAtMidnight,
  sendOrder,
  setWaiterCall,
  confirmOrder,
  setTableNote,
  clearAllTables,
  setTableMenus,
  addMissingTables,
  changeCartLine,
  setAllAtOnce,
  clearTable,
  createTable,
  getTableCart,
  listTables,
  updateTable,
} from '../../src/server/services/table-cart-service';
import type { AppDatabase } from '../../src/server/db/client';

let ctx: TestContext;
let db: AppDatabase;
let springRolls: string;
let pho: string;
let cola: string;

beforeAll(async () => {
  ctx = await createTestDatabase();
  db = ctx.db as unknown as AppDatabase;
  await applyShippedMenu(db, loadShippedMenu(resolve(process.cwd(), 'data'), RESTAURANT_PROFILES.winterthur));
  const items = await db.select().from(menuItems);
  springRolls = items.find((i) => i.dishNumber === '10')!.id;
  pho = items.find((i) => i.dishNumber?.startsWith('40'))!.id;
  cola = items.find((i) => i.nameEn === 'Coca Cola')!.id;
  await createTable(db, { tableNumber: '220', area: 'INSIDE' });
  await createTable(db, { tableNumber: '310' });
});

afterAll(async () => {
  await ctx.close();
});

describe('one shared cart per table', () => {
  it('starts empty, and two phones at the table add to the same list', async () => {
    expect((await getTableCart(db, '220', 'en')).lines).toEqual([]);

    await changeCartLine(db, '220', { menuItemId: springRolls, delta: 1 }, 'guest');
    await changeCartLine(db, '220', { menuItemId: springRolls, delta: 1 }, 'guest');
    await changeCartLine(db, '220', { menuItemId: pho, delta: 1 }, 'guest');

    const cart = await getTableCart(db, '220', 'de');
    expect(cart.lines.map((l) => [l.dishNumber, l.quantity])).toEqual([
      ['10', 2],
      [expect.stringMatching(/^40/), 1],
    ]);
    expect(cart.lines[0]!.name).toBe('Vegetarische Frühlingsrollen');
    expect(cart.count).toBe(3);
  });

  it('counts taps made at the same moment, rather than losing one', async () => {
    await Promise.all(
      Array.from({ length: 5 }, () => changeCartLine(db, '310', { menuItemId: pho, delta: 1 }, 'guest')),
    );
    expect((await getTableCart(db, '310', 'en')).lines[0]!.quantity).toBe(5);
  });

  it('lets staff add for a guest ordering from the printed card, and records who', async () => {
    await changeCartLine(db, '220', { menuItemId: pho, quantity: 3 }, { staff: 'Xuan' });
    const line = (await getTableCart(db, '220', 'en')).lines.find((l) => l.menuItemId === pho)!;
    expect(line).toMatchObject({ quantity: 3, changedBy: 'Xuan' });
  });

  it('removes a line taken down to nothing', async () => {
    // The staff's dish is theirs to take away (a guest cannot: see "sending the order").
    await changeCartLine(db, '220', { menuItemId: pho, delta: -3 }, { staff: 'Xuan' });
    expect((await getTableCart(db, '220', 'en')).lines.map((l) => l.menuItemId)).toEqual([springRolls]);
    // Taking away what is not there changes nothing.
    await changeCartLine(db, '220', { menuItemId: pho, delta: -1 }, 'guest');
    expect((await getTableCart(db, '220', 'en')).count).toBe(2);
  });

  it('stops a guest adding a sold-out dish, but not the staff', async () => {
    await db.update(menuItems).set({ isAvailable: false }).where(eq(menuItems.id, pho));
    await expect(changeCartLine(db, '220', { menuItemId: pho, delta: 1 }, 'guest')).rejects.toMatchObject({
      code: 'ITEMS_UNAVAILABLE',
    });
    await changeCartLine(db, '220', { menuItemId: pho, delta: 1 }, { staff: 'Edmond' });
    await changeCartLine(db, '220', { menuItemId: pho, quantity: 0 }, { staff: 'Edmond' });
    await db.update(menuItems).set({ isAvailable: true }).where(eq(menuItems.id, pho));
  });

  it('refuses a table that does not exist', async () => {
    await expect(getTableCart(db, '999', 'en')).rejects.toMatchObject({ code: 'TABLE_NOT_FOUND' });
    await expect(
      changeCartLine(db, '999', { menuItemId: pho, delta: 1 }, 'guest'),
    ).rejects.toMatchObject({ code: 'TABLE_NOT_FOUND' });
  });

  it('shows the staff which tables have dishes waiting', async () => {
    const tables = await listTables(db);
    expect(tables.find((t) => t.tableNumber === '220')!.cart).toMatchObject({ count: 2 });
    expect(tables.find((t) => t.tableNumber === '310')!.cart).toMatchObject({ count: 5 });
  });

  it('clears a table after paying: its next guests start an empty cart, and who cleared it is kept', async () => {
    expect(await clearTable(db, '220', 'Tami')).toBe(true);
    expect((await getTableCart(db, '220', 'en')).lines).toEqual([]);
    expect((await listTables(db)).find((t) => t.tableNumber === '220')!.cart).toBeNull();

    const closed = await db.select().from(tableCarts);
    expect(closed.find((c) => c.clearedBy === 'Tami')).toBeTruthy();

    await changeCartLine(db, '220', { menuItemId: springRolls, delta: 1 }, 'guest');
    expect((await getTableCart(db, '220', 'en')).count).toBe(1);
    expect(await clearTable(db, '220', 'Tami')).toBe(true);
    expect(await clearTable(db, '220', 'Tami')).toBe(false);
  });
});

describe('1. Gang and 2. Gang', () => {
  it('starts every dish in the first course, and keeps the same dish in both apart', async () => {
    await createTable(db, { tableNumber: '230' });
    await changeCartLine(db, '230', { menuItemId: springRolls, delta: 2 }, 'guest');
    await changeCartLine(db, '230', { menuItemId: springRolls, delta: 1, course: 2 }, 'guest');
    const lines = (await getTableCart(db, '230', 'en')).lines;
    expect(lines.map((l) => [l.course, l.quantity])).toEqual([
      [1, 2],
      [2, 1],
    ]);
  });

  it('moves a dish, all of it, to the other course, joining what is there', async () => {
    await changeCartLine(db, '230', { menuItemId: springRolls, from: 1, to: 2 }, 'guest');
    expect((await getTableCart(db, '230', 'en')).lines.map((l) => [l.course, l.quantity])).toEqual([[2, 3]]);
    await changeCartLine(db, '230', { menuItemId: springRolls, quantity: 1, course: 2 }, { staff: 'Viet' });
    expect((await getTableCart(db, '230', 'en')).lines[0]).toMatchObject({ course: 2, quantity: 1, changedBy: 'Viet' });
  });

  it('keeps drinks in the first course: they are served at once', async () => {
    await changeCartLine(db, '230', { menuItemId: cola, delta: 1, course: 2 }, 'guest');
    await changeCartLine(db, '230', { menuItemId: cola, from: 1, to: 2 }, 'guest');
    const drink = (await getTableCart(db, '230', 'en')).lines.find((l) => l.menuItemId === cola)!;
    expect(drink).toMatchObject({ course: 1, kind: 'DRINK', quantity: 1 });
  });

  it('lets a table ask for everything at once, and back, keeping each dish\'s course', async () => {
    await setAllAtOnce(db, '230', true);
    expect((await getTableCart(db, '230', 'en')).allAtOnce).toBe(true);
    expect((await listTables(db)).find((t) => t.tableNumber === '230')!.cart!.allAtOnce).toBe(true);
    await setAllAtOnce(db, '230', false);
    const cart = await getTableCart(db, '230', 'en');
    expect(cart.allAtOnce).toBe(false);
    expect(cart.lines.map((l) => [l.menuItemId === cola ? 'cola' : 'rolls', l.course])).toEqual([
      ['cola', 1],
      ['rolls', 2],
    ]);
  });

  it('starts the next guests with courses again', async () => {
    await setAllAtOnce(db, '230', true);
    await clearTable(db, '230', 'April');
    expect((await getTableCart(db, '230', 'en')).allAtOnce).toBe(false);
  });
});

describe('managing the tables', () => {
  it('adds a table, and refuses one already in service', async () => {
    await createTable(db, { tableNumber: '140', area: 'OUTSIDE' });
    expect((await listTables(db)).find((t) => t.tableNumber === '140')).toMatchObject({
      area: 'OUTSIDE',
      isActive: true,
    });
    await expect(createTable(db, { tableNumber: '140' })).rejects.toMatchObject({ code: 'TABLE_EXISTS' });
    await expect(createTable(db, { tableNumber: 'not a table!' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('changes a table, and will not remove one with dishes on it', async () => {
    await updateTable(db, '140', { area: 'INSIDE' });
    expect((await listTables(db)).find((t) => t.tableNumber === '140')!.area).toBe('INSIDE');

    await expect(updateTable(db, '310', { isActive: false })).rejects.toMatchObject({ code: 'TABLE_IN_USE' });
    await clearTable(db, '310', 'Yen');
    await updateTable(db, '310', { isActive: false });
    await expect(getTableCart(db, '310', 'en')).rejects.toMatchObject({ code: 'TABLE_NOT_FOUND' });
  });

  it('brings a removed table back under its number', async () => {
    await createTable(db, { tableNumber: '310' });
    expect((await listTables(db)).find((t) => t.tableNumber === '310')!.isActive).toBe(true);
  });
});

describe('tables from the restaurant\'s list', () => {
  it('adds a listed table the database has never seen, and leaves a removed one removed', async () => {
    await createTable(db, { tableNumber: '77' });
    await updateTable(db, '77', { isActive: false });

    const added = await addMissingTables(db, [
      { tableNumber: '33', area: 'OUTSIDE' },
      { tableNumber: '54', area: 'INSIDE' },
      { tableNumber: '77' },
      { tableNumber: '220' },
    ]);
    expect(added).toEqual(['33', '54']);

    const tables = await listTables(db);
    expect(tables.find((t) => t.tableNumber === '33')).toMatchObject({ area: 'OUTSIDE', isActive: true });
    expect(tables.find((t) => t.tableNumber === '77')!.isActive).toBe(false);
    expect(await addMissingTables(db, [{ tableNumber: '33' }])).toEqual([]);
  });

  it('gives Oerlikon the staff screen too, with its own staff', () => {
    expect(RESTAURANT_PROFILES.oerlikon.staff).toEqual(['Belle']);
    expect(RESTAURANT_PROFILES.winterthur.staff).toEqual(
      expect.arrayContaining(['Edmond', 'Belle', 'Hong Anh']),
    );
  });
});

describe('which menu a table gets', () => {
  // 10 November 2026 is a Tuesday, the 15th a Sunday (noon in Zurich).
  const schedule = RESTAURANT_PROFILES.winterthur.menuSchedule;
  const tuesday = { now: new Date('2026-11-10T11:00:00Z'), schedule };
  const sunday = { now: new Date('2026-11-15T11:00:00Z'), schedule };

  it('follows the day\'s schedule', async () => {
    await createTable(db, { tableNumber: '320' });
    expect(await getTableCart(db, '320', 'en', tuesday)).toMatchObject({ menus: 'THAI', menuOverride: null });
    expect((await getTableCart(db, '220', 'en', tuesday)).menus).toBe('BOTH');
    expect((await getTableCart(db, '220', 'en', sunday)).menus).toBe('THAI');
  });

  it('lets the staff set a table otherwise, until the table is cleared', async () => {
    await setTableMenus(db, '320', 'VIETNAMESE');
    expect(await getTableCart(db, '320', 'en', tuesday)).toMatchObject({
      menus: 'VIETNAMESE',
      scheduledMenus: 'THAI',
      menuOverride: 'VIETNAMESE',
    });

    await changeCartLine(db, '320', { menuItemId: springRolls, delta: 1 }, 'guest');
    await clearTable(db, '320', 'Mersi');
    expect(await getTableCart(db, '320', 'en', tuesday)).toMatchObject({ menus: 'THAI', menuOverride: null });
  });

  it('goes back to the schedule when the staff say so', async () => {
    await setTableMenus(db, '320', 'BOTH');
    await setTableMenus(db, '320', null);
    expect((await getTableCart(db, '320', 'en', tuesday)).menus).toBe('THAI');
  });
});

describe('end of the day', () => {
  it('clears every table at once, keeps who did it, and resets staff menu choices', async () => {
    await changeCartLine(db, '220', { menuItemId: springRolls, delta: 1 }, 'guest');
    await changeCartLine(db, '320', { menuItemId: pho, delta: 2 }, 'guest');
    await setTableMenus(db, '320', 'BOTH');

    expect(await clearAllTables(db, 'Edmond')).toEqual(expect.arrayContaining(['220', '320']));
    expect((await listTables(db)).filter((t) => t.cart)).toEqual([]);
    expect((await getTableCart(db, '320', 'en')).menuOverride).toBeNull();
    const closed = await db.select().from(tableCarts);
    expect(closed.filter((c) => c.clearedBy === 'Edmond').length).toBeGreaterThanOrEqual(2);

    expect(await clearAllTables(db, 'Edmond')).toEqual([]);
  });
});

describe('courses, confirmation and special requests', () => {
  let dessert: string;
  beforeAll(async () => {
    dessert = (await db.select().from(menuItems)).find((i) => i.dishNumber === '130')!.id;
    await createTable(db, { tableNumber: '240' });
  });

  it('starts a starter as a starter, a main dish as a main course, a dessert as a dessert', async () => {
    await changeCartLine(db, '240', { menuItemId: springRolls, delta: 1 }, 'guest');
    await changeCartLine(db, '240', { menuItemId: pho, delta: 1 }, 'guest');
    await changeCartLine(db, '240', { menuItemId: dessert, delta: 2 }, 'guest');
    await changeCartLine(db, '240', { menuItemId: cola, delta: 1 }, 'guest');
    const lines = (await getTableCart(db, '240', 'en')).lines;
    const courseOf = (id: string) => lines.find((l) => l.menuItemId === id)!.course;
    expect([courseOf(springRolls), courseOf(pho), courseOf(dessert), courseOf(cola)]).toEqual([1, 2, 3, 1]);
  });

  it('lets a guest move a dish to another course and add a request to it', async () => {
    await changeCartLine(db, '240', { menuItemId: pho, from: 2, to: 1 }, 'guest');
    await changeCartLine(db, '240', { menuItemId: pho, course: 1, note: '  no   coriander  ' }, 'guest');
    await setTableNote(db, '240', 'One guest is allergic to peanuts');
    const cart = await getTableCart(db, '240', 'en');
    expect(cart.lines.find((l) => l.menuItemId === pho)).toMatchObject({ course: 1, note: 'no coriander' });
    expect(cart.note).toBe('One guest is allergic to peanuts');
    // 5 items and the table's request wait for the staff.
    expect(cart.pending).toBe(6);
    expect((await listTables(db)).find((t) => t.tableNumber === '240')!.cart).toMatchObject({
      pending: 6,
      confirmed: false,
    });
  });

  it('confirms the order: nothing waits, and who confirmed it is kept', async () => {
    expect(await confirmOrder(db, '240', 'Hong Anh')).toBe(5);
    const cart = await getTableCart(db, '240', 'en');
    expect(cart).toMatchObject({ pending: 0, confirmedBy: 'Hong Anh' });
    expect(cart.lines.every((l) => l.confirmedQuantity === l.quantity)).toBe(true);
  });

  it('stops a guest changing what is confirmed, but lets them add more, which waits again', async () => {
    await changeCartLine(db, '240', { menuItemId: dessert, delta: -2 }, 'guest');
    await changeCartLine(db, '240', { menuItemId: dessert, quantity: 0, course: 3 }, 'guest');
    expect((await getTableCart(db, '240', 'en')).lines.find((l) => l.menuItemId === dessert)!.quantity).toBe(2);
    await expect(
      changeCartLine(db, '240', { menuItemId: pho, from: 1, to: 2 }, 'guest'),
    ).rejects.toMatchObject({ code: 'LINE_CONFIRMED' });
    await expect(
      changeCartLine(db, '240', { menuItemId: pho, course: 1, note: 'extra spicy' }, 'guest'),
    ).rejects.toMatchObject({ code: 'LINE_CONFIRMED' });

    await changeCartLine(db, '240', { menuItemId: dessert, delta: 1 }, 'guest');
    const cart = await getTableCart(db, '240', 'en');
    expect(cart.lines.find((l) => l.menuItemId === dessert)).toMatchObject({ quantity: 3, confirmedQuantity: 2 });
    expect(cart.pending).toBe(1);
    // The guest can take back what is not yet confirmed.
    await changeCartLine(db, '240', { menuItemId: dessert, delta: -1, course: 3 }, 'guest');
    expect((await getTableCart(db, '240', 'en')).pending).toBe(0);
  });

  it('lets the staff change anything, confirmed or not', async () => {
    await changeCartLine(db, '240', { menuItemId: pho, course: 1, note: 'extra spicy' }, { staff: 'Belle' });
    await changeCartLine(db, '240', { menuItemId: pho, from: 1, to: 2 }, { staff: 'Belle' });
    await changeCartLine(db, '240', { menuItemId: dessert, quantity: 1, course: 3 }, { staff: 'Belle' });
    const lines = (await getTableCart(db, '240', 'en')).lines;
    expect(lines.find((l) => l.menuItemId === pho)).toMatchObject({ course: 2, note: 'extra spicy', confirmedQuantity: 1 });
    expect(lines.find((l) => l.menuItemId === dessert)).toMatchObject({ quantity: 1, confirmedQuantity: 1 });
  });

  it('counts a new table request as waiting until it is confirmed', async () => {
    await setTableNote(db, '240', 'Birthday: candle on the dessert');
    expect((await getTableCart(db, '240', 'en')).pending).toBe(1);
    await confirmOrder(db, '240', 'Belle');
    expect((await getTableCart(db, '240', 'en')).pending).toBe(0);
  });
});

describe('sending the order', () => {
  beforeAll(async () => {
    await createTable(db, { tableNumber: '250' });
  });
  const cart = () => getTableCart(db, '250', 'en');
  const board = async () => (await listTables(db)).find((t) => t.tableNumber === '250')!;

  it('keeps what the guests choose unsent until they send it', async () => {
    await changeCartLine(db, '250', { menuItemId: springRolls, delta: 2 }, 'guest');
    await changeCartLine(db, '250', { menuItemId: pho, delta: 1 }, 'guest');
    await setTableNote(db, '250', 'No peanuts at all');
    // 3 dishes and the table's request.
    expect(await cart()).toMatchObject({ unsent: 4, toConfirm: 0, sentAt: null, requestToConfirm: null });
    expect((await board()).cart).toMatchObject({ unsent: 4, toConfirm: 0, sentAt: null });
  });

  it('sends everything to the staff, who see it waiting for them', async () => {
    expect(await sendOrder(db, '250')).toBe(4);
    const sent = await cart();
    expect(sent).toMatchObject({ unsent: 0, toConfirm: 4, requestToConfirm: 'No peanuts at all' });
    expect(sent.sentAt).not.toBeNull();
    expect(sent.lines.every((l) => l.sentQuantity === l.quantity && l.confirmedQuantity === 0)).toBe(true);
    expect((await board()).cart).toMatchObject({ unsent: 0, toConfirm: 4, sentAt: sent.sentAt });
  });

  it('changes nothing when there is nothing new to send', async () => {
    const before = (await cart()).sentAt;
    expect(await sendOrder(db, '250', new Date(Date.now() + 60_000))).toBe(0);
    expect((await cart()).sentAt).toBe(before);
  });

  it('stops a guest changing what was sent, but lets them add more, which waits to be sent', async () => {
    await changeCartLine(db, '250', { menuItemId: springRolls, delta: -1 }, 'guest');
    await changeCartLine(db, '250', { menuItemId: springRolls, quantity: 0 }, 'guest');
    expect((await cart()).lines.find((l) => l.menuItemId === springRolls)!.quantity).toBe(2);
    await expect(
      changeCartLine(db, '250', { menuItemId: pho, from: 2, to: 1 }, 'guest'),
    ).rejects.toMatchObject({ code: 'LINE_SENT' });
    await expect(
      changeCartLine(db, '250', { menuItemId: pho, course: 2, note: 'extra spicy' }, 'guest'),
    ).rejects.toMatchObject({ code: 'LINE_SENT' });

    await changeCartLine(db, '250', { menuItemId: springRolls, delta: 1 }, 'guest');
    expect(await cart()).toMatchObject({ unsent: 1, toConfirm: 4 });
    // What is not yet sent, the guest can still take back.
    await changeCartLine(db, '250', { menuItemId: springRolls, delta: -1 }, 'guest');
    expect(await cart()).toMatchObject({ unsent: 0, toConfirm: 4 });
    await changeCartLine(db, '250', { menuItemId: cola, delta: 1 }, 'guest');
  });

  it('lets the staff confirm what was sent, leaving what the guests are still choosing', async () => {
    // Three dishes (the request is confirmed with them, but is not a dish).
    expect(await confirmOrder(db, '250', 'Viet', 'sent')).toBe(3);
    const confirmed = await cart();
    expect(confirmed).toMatchObject({ toConfirm: 0, unsent: 1, confirmedBy: 'Viet', requestToConfirm: null });
    expect(confirmed.lines.find((l) => l.menuItemId === cola)).toMatchObject({ quantity: 1, sentQuantity: 0, confirmedQuantity: 0 });
    expect(confirmed.lines.find((l) => l.menuItemId === pho)).toMatchObject({ quantity: 1, confirmedQuantity: 1 });
  });

  it('lets the staff confirm the whole list with the guests at the table', async () => {
    expect(await confirmOrder(db, '250', 'Viet', 'all')).toBe(1);
    const all = await cart();
    expect(all).toMatchObject({ toConfirm: 0, unsent: 0, pending: 0 });
    expect(all.lines.every((l) => l.confirmedQuantity === l.quantity && l.sentQuantity === l.quantity)).toBe(true);
  });

  it('counts what the staff add as sent: theirs to confirm, not the guests\' to take away', async () => {
    await changeCartLine(db, '250', { menuItemId: pho, delta: 1 }, { staff: 'Xuan' });
    await changeCartLine(db, '250', { menuItemId: cola, quantity: 3 }, { staff: 'Xuan' });
    expect(await cart()).toMatchObject({ toConfirm: 3, unsent: 0 });
    await changeCartLine(db, '250', { menuItemId: pho, delta: -1 }, 'guest');
    expect((await cart()).lines.find((l) => l.menuItemId === pho)!.quantity).toBe(2);
    // The staff can take it back down, below what was sent and confirmed.
    await changeCartLine(db, '250', { menuItemId: cola, quantity: 0 }, { staff: 'Xuan' });
    expect((await cart()).lines.find((l) => l.menuItemId === cola)).toBeUndefined();
    expect(await cart()).toMatchObject({ toConfirm: 1 });
    await confirmOrder(db, '250', 'Xuan', 'sent');
  });

  it('waits for the guests to send a changed request, then for the staff to confirm it', async () => {
    await setTableNote(db, '250', 'No peanuts, and a candle on the dessert');
    expect(await cart()).toMatchObject({ unsent: 1, toConfirm: 0 });
    expect(await sendOrder(db, '250')).toBe(1);
    expect(await cart()).toMatchObject({ unsent: 0, toConfirm: 1 });
    await confirmOrder(db, '250', 'Yen', 'sent');
    expect(await cart()).toMatchObject({ unsent: 0, toConfirm: 0, pending: 0 });
    // A request the staff type is theirs: sent, and waiting for confirmation.
    await setTableNote(db, '250', 'Table moved to 251', { staff: 'Yen' });
    expect(await cart()).toMatchObject({ unsent: 0, toConfirm: 1 });
    await clearTable(db, '250', 'Yen');
  });
});

describe('ordering again', () => {
  beforeAll(async () => {
    await createTable(db, { tableNumber: '255' });
  });
  const cart = () => getTableCart(db, '255', 'en');
  const toType = async () =>
    (await cart()).lines
      .filter((l) => l.sentQuantity > l.confirmedQuantity)
      .map((l) => [l.menuItemId, l.sentQuantity - l.confirmedQuantity]);

  it('shows each new round apart: only what is new since the last confirmation', async () => {
    await changeCartLine(db, '255', { menuItemId: springRolls, delta: 2 }, 'guest');
    await sendOrder(db, '255');
    await confirmOrder(db, '255', 'Viet', 'sent');
    expect(await toType()).toEqual([]);

    // The guests order again: one more spring roll and two colas.
    await changeCartLine(db, '255', { menuItemId: springRolls, delta: 1 }, 'guest');
    await changeCartLine(db, '255', { menuItemId: cola, delta: 2 }, 'guest');
    await setTableNote(db, '255', 'One cola without ice');
    expect(await sendOrder(db, '255')).toBe(4);
    expect(await toType()).toEqual([
      [springRolls, 1],
      [cola, 2],
    ]);
    expect(await cart()).toMatchObject({ toConfirm: 4, requestToConfirm: 'One cola without ice' });

    expect(await confirmOrder(db, '255', 'Viet', 'sent')).toBe(3);
    expect(await toType()).toEqual([]);
    expect(await cart()).toMatchObject({ toConfirm: 0, requestToConfirm: null });
  });
});

describe('ordering with a waiter', () => {
  beforeAll(async () => {
    await createTable(db, { tableNumber: '260' });
  });
  const board = async () => (await listTables(db)).find((t) => t.tableNumber === '260')!;

  it('shows the staff a table that asks for a waiter, even with nothing chosen', async () => {
    await setWaiterCall(db, '260', true);
    const called = await board();
    expect(called.waiterCalledAt).not.toBeNull();
    expect(called.cart).toBeNull();
    expect((await getTableCart(db, '260', 'en')).waiterCalledAt).toBe(called.waiterCalledAt);
    // Asking again keeps the first time.
    await setWaiterCall(db, '260', true);
    expect((await board()).waiterCalledAt).toBe(called.waiterCalledAt);
  });

  it('is answered by a member of staff', async () => {
    await setWaiterCall(db, '260', false);
    expect((await board()).waiterCalledAt).toBeNull();
  });

  it('is answered by sending the order, or by the staff confirming it', async () => {
    await changeCartLine(db, '260', { menuItemId: pho, delta: 1 }, 'guest');
    await setWaiterCall(db, '260', true);
    await sendOrder(db, '260');
    expect((await board()).waiterCalledAt).toBeNull();

    await changeCartLine(db, '260', { menuItemId: springRolls, delta: 1 }, 'guest');
    await setWaiterCall(db, '260', true);
    expect((await board()).cart).toMatchObject({ unsent: 1, toConfirm: 1 });
    await confirmOrder(db, '260', 'Trung', 'all');
    expect((await board()).waiterCalledAt).toBeNull();
    expect((await board()).cart).toMatchObject({ unsent: 0, toConfirm: 0 });
  });

  it('goes with the table when it is cleared', async () => {
    await setWaiterCall(db, '260', true);
    await clearTable(db, '260', 'Trung');
    expect((await board()).waiterCalledAt).toBeNull();
  });
});

describe('midnight', () => {
  // Zurich is UTC+1 in January: 23:30 there is 22:30 UTC, 00:10 is 23:10 UTC, the same UTC day.
  const lateEvening = new Date('2030-01-01T22:30:00Z');
  const justAfterMidnight = new Date('2030-01-01T23:10:00Z');
  const nextMidnight = new Date('2030-01-02T23:05:00Z');

  beforeAll(async () => {
    await createTable(db, { tableNumber: '270' });
    await createTable(db, { tableNumber: '271' });
    await createTable(db, { tableNumber: '272' });
  });

  it('clears every table still open from the day before, once, and resets staff menu choices', async () => {
    await clearAllTables(db, 'Edmond');
    await changeCartLine(db, '270', { menuItemId: pho, delta: 1 }, 'guest');
    await changeCartLine(db, '271', { menuItemId: pho, delta: 1 }, 'guest');
    await setWaiterCall(db, '272', true);
    await setTableMenus(db, '310', 'THAI');
    // 270 and 272 were opened late in the evening; 271 just after midnight.
    const opened = async (table: string, at: Date) => {
      const [t] = await db.select().from(restaurantTables).where(eq(restaurantTables.tableNumber, table));
      await db.update(tableCarts).set({ openedAt: at }).where(eq(tableCarts.tableId, t!.id));
    };
    await opened('270', lateEvening);
    await opened('272', lateEvening);
    await opened('271', new Date(justAfterMidnight.getTime() - 5 * 60_000));

    // Two phones asking at the same moment: one clears, the other finds it done.
    const [a, b] = await Promise.all([
      clearAtMidnight(db, justAfterMidnight),
      clearAtMidnight(db, justAfterMidnight),
    ]);
    expect([a, b].sort((x, y) => y.length - x.length)).toEqual([['270', '272'], []]);

    const tables = await listTables(db);
    expect(tables.find((t) => t.tableNumber === '270')!.cart).toBeNull();
    expect(tables.find((t) => t.tableNumber === '272')!.waiterCalledAt).toBeNull();
    expect(tables.find((t) => t.tableNumber === '271')!.cart).toMatchObject({ count: 1 });
    expect((await getTableCart(db, '310', 'en')).menuOverride).toBeNull();
    const closed = await db.select().from(tableCarts);
    expect(closed.filter((c) => c.clearedBy === CLEARED_AT_MIDNIGHT)).toHaveLength(2);

    // Later the same day: nothing more is cleared.
    await setTableMenus(db, '310', 'THAI');
    expect(await clearAtMidnight(db, new Date('2030-01-02T12:00:00Z'))).toEqual([]);
    expect((await getTableCart(db, '310', 'en')).menuOverride).toBe('THAI');
  });

  it('clears again the next midnight, and keeps a record of each', async () => {
    expect(await clearAtMidnight(db, nextMidnight)).toEqual(['271']);
    expect((await getTableCart(db, '310', 'en')).menuOverride).toBeNull();
    const days = await db.select().from(dailyResets);
    expect(days.filter((d) => d.day >= '2030-01-02').map((d) => [d.day, d.tablesCleared])).toEqual([
      ['2030-01-02', 2],
      ['2030-01-03', 1],
    ]);
  });
});
