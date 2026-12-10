-- Guests send their order to the staff, who confirm it; or they ask for a
-- waiter and order with them. And every table clears itself at midnight.
--
-- A line's sent_quantity is how much of it the guests have sent (or the staff
-- added themselves); what is above it is still being chosen. Always
-- confirmed_quantity <= sent_quantity <= quantity: once sent, a dish is the
-- staff's to change, as a confirmed one already was.
ALTER TABLE table_cart_lines
  ADD COLUMN IF NOT EXISTS sent_quantity integer NOT NULL DEFAULT 0;
-- What the staff have already confirmed was, in effect, sent.
UPDATE table_cart_lines SET sent_quantity = confirmed_quantity WHERE sent_quantity < confirmed_quantity;
ALTER TABLE table_cart_lines
  DROP CONSTRAINT IF EXISTS table_cart_lines_sent_valid;
ALTER TABLE table_cart_lines
  ADD CONSTRAINT table_cart_lines_sent_valid CHECK (sent_quantity BETWEEN 0 AND 99);

-- The table's request as the guests last sent it, when they last sent their
-- order, and when they asked for a waiter to order with (until a member of
-- staff answers, or the order is sent or confirmed).
ALTER TABLE table_carts
  ADD COLUMN IF NOT EXISTS sent_note text,
  ADD COLUMN IF NOT EXISTS sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS waiter_called_at timestamptz;
UPDATE table_carts SET sent_note = confirmed_note WHERE sent_note IS NULL AND confirmed_note IS NOT NULL;

-- One row per day on which the tables were cleared at midnight. The primary key
-- makes it happen once a day, however many phones ask at the stroke of midnight.
CREATE TABLE IF NOT EXISTS daily_resets (
  day date PRIMARY KEY,
  done_at timestamptz NOT NULL DEFAULT now(),
  tables_cleared integer NOT NULL DEFAULT 0
);
