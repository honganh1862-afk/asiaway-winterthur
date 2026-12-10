'use client';

import { useState } from 'react';
import { useCustomer } from './CustomerProvider';

/** The table asked for a waiter; until one comes, nothing else needs doing. */
export function WaiterOnTheWay() {
  const { t } = useCustomer();
  return (
    <div className="border-l-4 border-warn-500 bg-warn-50 p-3 text-sm text-ink" role="status">
      <p className="font-semibold">{t('cart.waiterCalled.title')}</p>
      <p className="mt-0.5">{t('cart.waiterCalled.body')}</p>
    </div>
  );
}

/**
 * The other way to order: read the menu as it is and order with a waiter, who
 * sees on the staff screen that this table wants one. Or, once asked, take it
 * back and send the order from the phone after all.
 */
export function WaiterChoice() {
  const { t, waiterCalled, callWaiter } = useCustomer();
  const [busy, setBusy] = useState(false);
  const call = async (value: boolean) => {
    setBusy(true);
    await callWaiter(value);
    setBusy(false);
  };
  return waiterCalled ? (
    <button
      type="button"
      disabled={busy}
      className="min-h-tap w-full text-sm text-ink-muted underline underline-offset-4"
      onClick={() => call(false)}
    >
      {t('cart.waiter.cancel')}
    </button>
  ) : (
    <div className="space-y-1">
      <button type="button" disabled={busy} className="btn-secondary w-full" onClick={() => call(true)}>
        {t('cart.waiter.call')}
      </button>
      <p className="text-center text-xs text-ink-muted">{t('cart.waiter.callHint')}</p>
    </div>
  );
}
