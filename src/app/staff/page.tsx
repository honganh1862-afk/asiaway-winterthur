'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCustomer } from '../../components/customer/CustomerProvider';
import { SignIn } from '../../components/staff/SignIn';
import { StaffShell } from '../../components/staff/StaffShell';
import {
  minutesAgo,
  staffFetch,
  usePolling,
  useStaffSession,
  type TableOverview,
} from '../../components/staff/useStaff';
import { formatMoney } from '../../lib/format';
import { RESTAURANT } from '../../config/restaurant';

/** The tab's title without the count of new orders in front. */
const plainTitle = () => document.title.replace(/^\(\d+\) /, '');

/**
 * The staff overview. At the top, new orders: tables whose guests sent their
 * list or asked for a waiter, oldest first, with a beep when one comes in.
 * Then every other table with something in its cart, and every table to open
 * (also to take an order from the printed menu). Read again every few seconds.
 */
export default function StaffHomePage() {
  const { session, reload } = useStaffSession();
  if (!session) return <StaffShell name={null}>{null}</StaffShell>;
  if (!session.name) {
    return (
      <StaffShell name={null}>
        <SignIn session={session} onSignedIn={reload} />
      </StaffShell>
    );
  }
  return (
    <StaffShell name={session.name}>
      <Board />
    </StaffShell>
  );
}

/** A table whose guests sent an order or asked for a waiter: the staff's next job. */
function isNew(table: TableOverview): boolean {
  return Boolean(table.waiterCalledAt) || Boolean(table.cart && table.cart.toConfirm > 0 && table.cart.sentAt);
}

/** Since when the table has been waiting for the staff. */
function waitingSince(table: TableOverview): string {
  const times = [table.waiterCalledAt, table.cart && table.cart.toConfirm > 0 ? table.cart.sentAt : null];
  return times.filter((x): x is string => Boolean(x)).sort()[0] ?? table.cart?.updatedAt ?? '';
}

/** A short beep and a buzz, as best the device allows: a screen in a pocket still tells. */
function alertStaff() {
  try {
    const Context =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Context) {
      const audio = new Context();
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.frequency.value = 880;
      volume.gain.value = 0.2;
      tone.connect(volume).connect(audio.destination);
      tone.start();
      tone.stop(audio.currentTime + 0.3);
      tone.onended = () => void audio.close();
    }
  } catch {
    // No sound allowed yet (nothing tapped on this screen): the list still shows it.
  }
  navigator.vibrate?.([200, 100, 200]);
}

function Board() {
  const { t } = useCustomer();
  const [tables, setTables] = useState<TableOverview[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const seen = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    const data = await staffFetch<{ tables: TableOverview[] }>('/api/staff/tables');
    setTables(data.tables);
    setTick((n) => n + 1);
  }, []);
  usePolling(load);

  const active = useMemo(() => (tables ?? []).filter((x) => x.isActive), [tables]);
  // New orders and calls for a waiter, oldest first: answered in turn.
  const fresh = useMemo(
    () => active.filter(isNew).sort((a, b) => waitingSince(a).localeCompare(waitingSince(b))),
    [active],
  );

  // Something new since the last look: beep, and count it in the tab's title.
  useEffect(() => {
    if (!tables) return;
    const now = new Set(fresh.map((x) => `${x.tableNumber}:${x.waiterCalledAt}:${x.cart?.sentAt}`));
    if (seen.current && [...now].some((key) => !seen.current!.has(key))) alertStaff();
    seen.current = now;
    document.title = fresh.length > 0 ? `(${fresh.length}) ${plainTitle()}` : plainTitle();
  }, [tables, fresh]);
  useEffect(() => () => void (document.title = plainTitle()), []);

  if (!tables) return <p className="text-sm text-ink-muted">{t('common.loading')}</p>;

  const waiting = active
    .filter((x) => x.cart && !isNew(x))
    // Dishes added by staff and not confirmed yet first, then the most recent change.
    .sort(
      (a, b) =>
        Number(b.cart!.toConfirm > 0) - Number(a.cart!.toConfirm > 0) ||
        b.cart!.updatedAt.localeCompare(a.cart!.updatedAt),
    );
  const open = active.filter((x) => x.cart || x.waiterCalledAt);

  return (
    <>
      {fresh.length > 0 && (
        <section className="space-y-2">
          <h1 className="h-label text-brand-700">
            {t('staff.board.new')} · {fresh.length}
          </h1>
          <ul className="space-y-2">
            {fresh.map((table) => {
              const ago = minutesAgo(waitingSince(table));
              const sent = table.cart && table.cart.toConfirm > 0 && table.cart.sentAt;
              return (
                <li key={table.tableNumber}>
                  <Link
                    href={`/staff/table/${encodeURIComponent(table.tableNumber)}`}
                    className="card flex items-center gap-4 border-l-4 border-brand-600 bg-brand-50 p-4"
                  >
                    <span className="font-display text-3xl font-bold text-brand-600">{table.tableNumber}</span>
                    <span className="min-w-0 flex-1">
                      {sent && (
                        <span className="block font-semibold">
                          {t(table.cart!.confirmed ? 'staff.board.again' : 'staff.board.sent', {
                            count: table.cart!.toConfirm,
                          })}
                        </span>
                      )}
                      {table.waiterCalledAt && (
                        <span className="block font-semibold text-warn-500">{t('staff.board.waiter')}</span>
                      )}
                      <span className="block text-sm text-ink-muted">
                        {ago === 0 ? t('staff.ago.now') : t('staff.ago.minutes', { n: ago })}
                        {table.cart && (
                          <>
                            {' · '}
                            {t('staff.board.dishes', {
                              count: table.cart.count,
                              total: formatMoney(table.cart.totalCents),
                            })}
                          </>
                        )}
                      </span>
                    </span>
                    <span aria-hidden="true" className="text-2xl text-ink-muted">
                      ›
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(waiting.length > 0 || fresh.length === 0) && (
        <section className="space-y-2">
          <h2 className="h-label">{t('staff.board.waiting')}</h2>
          {waiting.length === 0 ? (
            <p className="card p-4 text-sm text-ink-muted">{t('staff.board.none')}</p>
          ) : (
            <ul className="space-y-2">
              {waiting.map((table) => {
                const ago = minutesAgo(table.cart!.updatedAt);
                return (
                  <li key={table.tableNumber}>
                    <Link
                      href={`/staff/table/${encodeURIComponent(table.tableNumber)}`}
                      className="card flex items-center gap-4 border-l-4 border-ink/20 p-4"
                    >
                      <span className="font-display text-3xl font-bold text-brand-600">
                        {table.tableNumber}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">
                          {t('staff.board.dishes', {
                            count: table.cart!.count,
                            total: formatMoney(table.cart!.totalCents),
                          })}
                        </span>
                        <span className="block text-sm text-ink-muted">
                          {ago === 0 ? t('staff.ago.now') : t('staff.ago.minutes', { n: ago })}
                          {table.cart!.allAtOnce && (
                            <span className="ml-2 font-semibold text-brand-700">· {t('cart.serve.allAtOnce')}</span>
                          )}
                        </span>
                      </span>
                      {table.cart!.toConfirm > 0 ? (
                        <span className="shrink-0 rounded-xl bg-brand-600 px-2 py-1 text-center text-xs font-bold text-white">
                          {t('staff.board.toConfirm', { count: table.cart!.toConfirm })}
                        </span>
                      ) : table.cart!.unsent > 0 ? (
                        <span className="shrink-0 rounded-xl bg-surface-sunken px-2 py-1 text-center text-xs font-bold text-ink-muted">
                          {t('staff.board.choosing', { count: table.cart!.unsent })}
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-xl bg-ok-50 px-2 py-1 text-xs font-bold text-ok-500">
                          ✓ {t('staff.board.confirmed')}
                        </span>
                      )}
                      <span aria-hidden="true" className="text-2xl text-ink-muted">
                        ›
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="h-label">{t('staff.board.all')}</h2>
        <p className="text-sm text-ink-muted">{t('staff.board.allHint')}</p>
        <div className="grid grid-cols-4 gap-2">
          {active.map((table) => (
            <Link
              key={table.tableNumber}
              href={`/staff/table/${encodeURIComponent(table.tableNumber)}`}
              className={`flex min-h-tap items-center justify-center rounded-xl border py-3 font-display text-lg font-bold ${
                table.cart || table.waiterCalledAt
                  ? 'border-brand-600 bg-brand-600 text-white'
                  : 'border-ink/15 bg-surface text-ink'
              }`}
            >
              {table.tableNumber}
            </Link>
          ))}
        </div>
      </section>

      <Link href="/staff/tables" className="btn-secondary w-full">
        {t('staff.board.manage')}
      </Link>

      {/* End of the day: every table at once, instead of one by one. */}
      {open.length > 0 && (
        <button
          type="button"
          className="min-h-tap w-full rounded-xl border-2 border-danger-500 px-4 py-3 font-semibold text-danger-500"
          onClick={async () => {
            if (!window.confirm(t('staff.board.clearAll.confirm', { count: open.length }))) return;
            const result = await staffFetch<{ cleared: string[]; tables: TableOverview[] }>(
              '/api/staff/tables/clear-all',
              { method: 'POST' },
            );
            setTables(result.tables);
            setNotice(t('staff.board.clearAll.done', { tables: result.cleared.join(', ') || '–' }));
          }}
        >
          {t('staff.board.clearAll')}
        </button>
      )}
      {RESTAURANT.clearAtMidnight && (
        <p className="text-center text-xs text-ink-muted">{t('staff.board.midnight')}</p>
      )}
      {notice && (
        <p role="status" className="text-center text-sm font-semibold text-ink-muted">
          {notice}
        </p>
      )}
    </>
  );
}
