-- Pick Pack Quick warehouse database, from "Pick Pack Quick: Database Template" (Appendix A: tables,
-- Appendix B: views and functions). Everything goes into its own schema "ppq", so it never touches the
-- shop's tables in "public" (its users, products and orders are different tables with the same names).
-- Only adds: no table, column or row of ours is changed or removed. No sample data (Appendix C).
CREATE SCHEMA IF NOT EXISTS ppq;
--> statement-breakpoint
COMMENT ON SCHEMA ppq IS 'Pick Pack Quick warehouse (Database Template document). Separate from the shop tables in public.';
--> statement-breakpoint
SELECT set_config('ppq.saved_search_path', current_setting('search_path'), false);
--> statement-breakpoint
SELECT set_config('search_path', 'ppq, public', false);
--> statement-breakpoint
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pgcrypto;
EXCEPTION WHEN others THEN
  RAISE NOTICE 'pgcrypto is not available here: ppq.sign_in() needs it to check passwords';
END $$;
--> statement-breakpoint
CREATE TABLE users (
id            serial PRIMARY KEY,
username      text NOT NULL CHECK (btrim(username) <> ''),
email         text NOT NULL CHECK (btrim(email) <> ''),
password_hash text NOT NULL,
first_name    text NOT NULL,
last_name     text NOT NULL,
is_active     boolean NOT NULL DEFAULT true,
created_at    timestamptz NOT NULL DEFAULT now(),
last_login_at timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX users_username_key ON users (lower(username));
--> statement-breakpoint
CREATE UNIQUE INDEX users_email_key ON users (lower(email));
--> statement-breakpoint
CREATE TABLE printers (
id        serial PRIMARY KEY,
name      text NOT NULL UNIQUE,
kind      text NOT NULL CHECK (kind IN ('thermal', 'laser', 'pdf')),
is_active boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
CREATE TABLE user_settings (
user_id            integer PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
theme_mode         text NOT NULL DEFAULT 'light' CHECK (theme_mode IN ('light', 'dark', 'system')),
scan_input_mode    text NOT NULL DEFAULT 'hardwareScanner' CHECK (scan_input_mode IN ('camera', 'hardwareScanner')),
barcode_validation boolean NOT NULL DEFAULT true,
auto_submit_scan   boolean NOT NULL DEFAULT true,
pack_scan_mode     text NOT NULL DEFAULT 'barcode' CHECK (pack_scan_mode IN ('orderNumber', 'barcode', 'bayLocation')),
label_printer_id   integer REFERENCES printers (id) ON DELETE SET NULL,
label_test_mode    boolean NOT NULL DEFAULT true,
show_label_preview boolean NOT NULL DEFAULT true,
updated_at         timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE warehouses (
id   smallint PRIMARY KEY,
code text NOT NULL UNIQUE,
name text NOT NULL
);
--> statement-breakpoint
CREATE TABLE products (
id           serial PRIMARY KEY,
sku          text NOT NULL CHECK (btrim(sku) <> ''),
title        text NOT NULL,
category     text NOT NULL CHECK (category IN ('kitchen', 'garden', 'stationery', 'outdoor', 'home', 'pet')),
barcode      text UNIQUE CHECK (btrim(barcode) <> ''),
retail_price numeric(10, 2) CHECK (retail_price > 0),
web_price    numeric(10, 2) CHECK (web_price > 0),
location     text NOT NULL CHECK (btrim(location) <> '' AND location = upper(location)),
weight_grams integer NOT NULL DEFAULT 250 CHECK (weight_grams > 0),
has_image    boolean NOT NULL DEFAULT true,
created_at   timestamptz NOT NULL DEFAULT now(),
updated_at   timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX products_sku_key ON products (upper(sku));
--> statement-breakpoint
CREATE TABLE product_stock (
product_id   integer NOT NULL REFERENCES products (id) ON DELETE CASCADE,
warehouse_id smallint NOT NULL REFERENCES warehouses (id),
qty          integer NOT NULL DEFAULT 0 CHECK (qty >= 0),
updated_at   timestamptz NOT NULL DEFAULT now(),
PRIMARY KEY (product_id, warehouse_id)
);
--> statement-breakpoint
CREATE TABLE stock_movements (
id                serial PRIMARY KEY,
product_id        integer NOT NULL REFERENCES products (id) ON DELETE CASCADE,
kind              text NOT NULL CHECK (kind IN ('set', 'transfer')),
from_warehouse_id smallint REFERENCES warehouses (id),
to_warehouse_id   smallint NOT NULL REFERENCES warehouses (id),
qty               integer NOT NULL CHECK (qty >= 0),
qty_before        integer,
user_id           integer REFERENCES users (id),
created_at        timestamptz NOT NULL DEFAULT now(),
CHECK (kind = 'set' OR (from_warehouse_id IS NOT NULL AND from_warehouse_id <> to_warehouse_id AND qty > 0))
);
--> statement-breakpoint
CREATE TABLE channels (
id   smallserial PRIMARY KEY,
name text NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE TABLE carriers (
id   smallserial PRIMARY KEY,
name text NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE TABLE shipping_services (
id         smallserial PRIMARY KEY,
carrier_id smallint NOT NULL REFERENCES carriers (id),
name       text NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE TABLE mail_classes (
id               smallserial PRIMARY KEY,
name             text NOT NULL UNIQUE,
max_weight_grams integer
);
--> statement-breakpoint
CREATE TABLE package_types (
id               smallserial PRIMARY KEY,
name             text NOT NULL UNIQUE,
max_weight_grams integer
);
--> statement-breakpoint
CREATE TABLE bays (
code      text PRIMARY KEY CHECK (code LIKE 'BAY-%' AND code = upper(code)),
is_active boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
CREATE SEQUENCE picklist_number_seq START 1036;
--> statement-breakpoint
CREATE SEQUENCE tracking_number_seq START 990001;
--> statement-breakpoint
CREATE TABLE picklists (
id         text PRIMARY KEY,
type       text NOT NULL CHECK (type IN ('SIW', 'SSMQW', 'MSMQW')),
tag        text CHECK (tag IS NULL OR (tag = btrim(tag) AND tag <> '')),
validated  boolean NOT NULL DEFAULT false,
parent_id  text REFERENCES picklists (id),
root_id    text NOT NULL REFERENCES picklists (id),
split_away boolean NOT NULL DEFAULT false,
created_by integer REFERENCES users (id),
created_at timestamptz NOT NULL DEFAULT now(),
CHECK (parent_id IS NOT NULL OR root_id = id)
);
--> statement-breakpoint
CREATE TABLE orders (
number            text PRIMARY KEY,
channel_id        smallint NOT NULL REFERENCES channels (id),
customer_name     text NOT NULL,
ship_address_line text NOT NULL,
ship_town         text NOT NULL,
ship_postcode     text NOT NULL,
service_id        smallint NOT NULL REFERENCES shipping_services (id),
package_type_id   smallint NOT NULL REFERENCES package_types (id),
mail_class_id     smallint NOT NULL REFERENCES mail_classes (id),
picklist_id       text REFERENCES picklists (id),
bay_code          text REFERENCES bays (code),
label_error       text,
label_printed     boolean NOT NULL DEFAULT false,
tracking_number   text UNIQUE,
shipped_at        timestamptz,
created_at        timestamptz NOT NULL DEFAULT now(),
CHECK (label_printed = (shipped_at IS NOT NULL)),
CHECK (NOT label_printed OR tracking_number IS NOT NULL),
CHECK (NOT label_printed OR bay_code IS NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX orders_one_open_order_per_bay ON orders (bay_code) WHERE bay_code IS NOT NULL AND NOT label_printed;
--> statement-breakpoint
CREATE INDEX orders_picklist_idx ON orders (picklist_id);
--> statement-breakpoint
CREATE INDEX orders_shipped_at_idx ON orders (shipped_at);
--> statement-breakpoint
CREATE TABLE order_lines (
id               serial PRIMARY KEY,
order_number     text NOT NULL REFERENCES orders (number) ON DELETE CASCADE,
line_no          smallint NOT NULL,
product_id       integer NOT NULL REFERENCES products (id),
sku              text NOT NULL,
title            text NOT NULL,
barcode          text,
qty              integer NOT NULL CHECK (qty > 0),
location         text NOT NULL,
unit_price       numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
picked           boolean NOT NULL DEFAULT false,
picked_by        integer REFERENCES users (id),
picked_at        timestamptz,
held             boolean NOT NULL DEFAULT false,
oversized        boolean NOT NULL DEFAULT false,
consolidated_qty integer NOT NULL DEFAULT 0 CHECK (consolidated_qty >= 0 AND consolidated_qty <= qty),
UNIQUE (order_number, line_no),
CHECK (NOT (picked AND held))
);
--> statement-breakpoint
CREATE INDEX order_lines_barcode_idx ON order_lines (lower(barcode));
--> statement-breakpoint
CREATE INDEX order_lines_sku_idx ON order_lines (lower(sku));
--> statement-breakpoint
CREATE TABLE consolidation_scans (
id            serial PRIMARY KEY,
order_number  text NOT NULL REFERENCES orders (number) ON DELETE CASCADE,
order_line_id integer NOT NULL REFERENCES order_lines (id) ON DELETE CASCADE,
bay_code      text NOT NULL REFERENCES bays (code),
barcode       text,
sku           text NOT NULL,
qty           integer NOT NULL CHECK (qty > 0),
manual        boolean NOT NULL DEFAULT false,
scanned_by    integer REFERENCES users (id),
scanned_at    timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX consolidation_scans_order_idx ON consolidation_scans (order_number);
--> statement-breakpoint
CREATE TABLE label_events (
id           serial PRIMARY KEY,
order_number text NOT NULL REFERENCES orders (number) ON DELETE CASCADE,
scan_number  smallint NOT NULL CHECK (scan_number > 0),
action       text NOT NULL,
mail_class   text NOT NULL,
printer_id   integer REFERENCES printers (id),
user_id      integer REFERENCES users (id),
printed_at   timestamptz NOT NULL DEFAULT now(),
UNIQUE (order_number, scan_number)
);
--> statement-breakpoint
CREATE INDEX label_events_printed_at_idx ON label_events (printed_at);
--> statement-breakpoint
CREATE VIEW v_orders AS
SELECT
o.number,
c.name AS channel,
o.customer_name,
o.ship_address_line,
o.ship_town,
o.ship_postcode,
s.name AS service,
cr.name AS carrier,
pt.name AS package_type,
mc.name AS mail_class,
CASE
WHEN count(l.id) > 1 THEN 'MSMQW'
WHEN max(l.qty) > 1 THEN 'SSMQW'
ELSE 'SIW'
END AS type,
sum(l.qty)::int AS units,
sum(l.unit_price * l.qty)::numeric(10, 2) AS value,
sum(l.consolidated_qty)::int AS consolidated_units,
CASE
WHEN bool_and(l.consolidated_qty >= l.qty) THEN 'Complete'
WHEN bool_or(l.consolidated_qty > 0) THEN 'In Progress'
ELSE 'Not Started'
END AS consolidation_status,
bool_and(l.consolidated_qty >= l.qty) AS is_consolidated,
bool_and(l.picked) AS fully_picked,
bool_or(l.oversized) AS oversized,
o.picklist_id,
o.bay_code,
o.label_printed,
o.label_error,
o.tracking_number,
o.shipped_at,
o.created_at
FROM orders o
JOIN channels c ON c.id = o.channel_id
JOIN shipping_services s ON s.id = o.service_id
JOIN carriers cr ON cr.id = s.carrier_id
JOIN package_types pt ON pt.id = o.package_type_id
JOIN mail_classes mc ON mc.id = o.mail_class_id
JOIN order_lines l ON l.order_number = o.number
GROUP BY o.number, c.name, s.name, cr.name, pt.name, mc.name;
--> statement-breakpoint
CREATE VIEW v_picklist_items AS
WITH entries AS (
SELECT o.picklist_id, l.*, o.created_at AS order_created_at
FROM orders o
JOIN order_lines l ON l.order_number = o.number
WHERE o.picklist_id IS NOT NULL
),
agg AS (
SELECT
picklist_id,
sku,
(array_agg(title ORDER BY order_created_at, order_number, line_no))[1] AS title,
(array_agg(barcode ORDER BY order_created_at, order_number, line_no))[1] AS barcode,
(array_agg(location ORDER BY order_created_at, order_number, line_no))[1] AS location,
(array_agg(unit_price ORDER BY order_created_at, order_number, line_no))[1] AS price,
(array_agg(product_id ORDER BY order_created_at, order_number, line_no))[1] AS product_id,
count(*)::int AS entries,
count(*) FILTER (WHERE picked)::int AS picked_entries,
count(*) FILTER (WHERE held AND NOT picked)::int AS held_entries,
coalesce(sum(qty) FILTER (WHERE NOT picked AND NOT held), 0)::int AS qty_to_pick,
coalesce(sum(qty) FILTER (WHERE picked), 0)::int AS qty_picked,
coalesce(sum(qty) FILTER (WHERE held AND NOT picked), 0)::int AS qty_on_hold,
bool_or(oversized) AS oversized
FROM entries
GROUP BY picklist_id, sku
)
SELECT
a.*,
a.entries - a.picked_entries - a.held_entries AS open_entries,
(a.picked_entries = 0 AND a.held_entries = 0) AS in_not_picked,
(a.entries - a.picked_entries - a.held_entries > 0 AND a.picked_entries + a.held_entries > 0) AS in_partially_not_picked,
(a.picked_entries > 0 AND a.picked_entries < a.entries) AS in_partially_picked,
(a.picked_entries = a.entries) AS in_picked,
(a.held_entries = a.entries) AS in_on_hold,
(a.held_entries > 0 AND a.held_entries < a.entries) AS in_partially_on_hold
FROM agg a;
--> statement-breakpoint
CREATE VIEW v_picklist_progress AS
SELECT
p.id,
p.type,
p.tag,
p.validated,
p.parent_id,
p.root_id,
p.created_at,
coalesce(o.total_orders, 0) AS total_orders,
coalesce(o.unshipped_orders, 0) AS unshipped_orders,
coalesce(i.skus_not_picked, 0) AS skus_not_picked,
coalesce(i.skus_partially_not_picked, 0) AS skus_partially_not_picked,
coalesce(i.skus_partially_picked, 0) AS skus_partially_picked,
coalesce(i.skus_picked, 0) AS skus_picked,
coalesce(i.skus_on_hold, 0) AS skus_on_hold,
coalesce(i.skus_partially_on_hold, 0) AS skus_partially_on_hold,
CASE
WHEN coalesce(l.lines, 0) = 0 THEN 'Processing'
WHEN l.lines = l.picked THEN 'Complete'
WHEN l.touched = 0 THEN 'Not Started'
ELSE 'In Progress'
END AS status
FROM picklists p
LEFT JOIN (
SELECT picklist_id, count(*)::int AS total_orders, count(*) FILTER (WHERE NOT label_printed)::int AS unshipped_orders
FROM orders WHERE picklist_id IS NOT NULL GROUP BY picklist_id
) o ON o.picklist_id = p.id
LEFT JOIN (
SELECT o.picklist_id,
count(*)::int AS lines,
count(*) FILTER (WHERE l.picked)::int AS picked,
count(*) FILTER (WHERE l.picked OR l.held)::int AS touched
FROM orders o JOIN order_lines l ON l.order_number = o.number
WHERE o.picklist_id IS NOT NULL GROUP BY o.picklist_id
) l ON l.picklist_id = p.id
LEFT JOIN (
SELECT picklist_id,
count(*) FILTER (WHERE in_not_picked)::int AS skus_not_picked,
count(*) FILTER (WHERE in_partially_not_picked)::int AS skus_partially_not_picked,
count(*) FILTER (WHERE in_partially_picked)::int AS skus_partially_picked,
count(*) FILTER (WHERE in_picked)::int AS skus_picked,
count(*) FILTER (WHERE in_on_hold)::int AS skus_on_hold,
count(*) FILTER (WHERE in_partially_on_hold)::int AS skus_partially_on_hold
FROM v_picklist_items GROUP BY picklist_id
) i ON i.picklist_id = p.id
WHERE NOT p.split_away;
--> statement-breakpoint
CREATE VIEW v_daily_shipments AS
SELECT
(o.shipped_at)::date AS day,
count(*)::int AS orders_shipped,
count(*) FILTER (WHERE o.type = 'SIW')::int AS siw,
count(*) FILTER (WHERE o.type = 'SSMQW')::int AS ssmqw,
count(*) FILTER (WHERE o.type = 'MSMQW')::int AS msmqw
FROM v_orders o
WHERE o.label_printed
GROUP BY 1;
--> statement-breakpoint
-- Log in
CREATE FUNCTION sign_in(p_login text, p_password text) RETURNS users
LANGUAGE plpgsql AS $$
DECLARE u users;
BEGIN
SELECT * INTO u FROM users
WHERE is_active AND (lower(username) = lower(btrim(p_login)) OR lower(email) = lower(btrim(p_login)));
IF u.id IS NULL OR u.password_hash <> crypt(p_password, u.password_hash) THEN
RETURN NULL;
END IF;
UPDATE users SET last_login_at = now() WHERE id = u.id RETURNING * INTO u;
RETURN u;
END $$;
--> statement-breakpoint
-- Products
CREATE FUNCTION search_products(p_query text) RETURNS SETOF products
LANGUAGE plpgsql STABLE AS $$
DECLARE
q text := lower(btrim(coalesce(p_query, '')));
digits boolean := q ~ '^[0-9]+$';
BEGIN
IF q = '' THEN RETURN; END IF;
IF digits AND length(q) >= 8 AND EXISTS (SELECT 1 FROM products WHERE barcode = q) THEN
RETURN QUERY SELECT * FROM products WHERE barcode = q;
RETURN;
END IF;
RETURN QUERY
SELECT * FROM products p
WHERE strpos(lower(p.sku), q) > 0
OR strpos(coalesce(p.barcode, ''), q) > 0
OR (NOT (digits AND length(q) >= 5) AND strpos(lower(p.title), q) > 0)
ORDER BY p.id
LIMIT 20;
END $$;
--> statement-breakpoint
CREATE FUNCTION product_by_barcode(p_code text) RETURNS products
LANGUAGE sql STABLE AS $$
SELECT * FROM products WHERE barcode = btrim(p_code) AND btrim(p_code) <> '';
$$;
--> statement-breakpoint
CREATE FUNCTION product_by_sku(p_sku text) RETURNS products
LANGUAGE sql STABLE AS $$
SELECT * FROM products WHERE upper(sku) = upper(btrim(p_sku));
$$;
--> statement-breakpoint
CREATE FUNCTION set_product_price(p_product integer, p_which text, p_price numeric) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
IF p_which = 'retail' THEN
UPDATE products SET retail_price = p_price, updated_at = now() WHERE id = p_product;
ELSIF p_which = 'web' THEN
UPDATE products SET web_price = p_price, updated_at = now() WHERE id = p_product;
ELSE
RAISE EXCEPTION 'price must be retail or web';
END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION set_product_location(p_product integer, p_location text) RETURNS void
LANGUAGE sql AS $$
UPDATE products SET location = upper(btrim(p_location)), updated_at = now() WHERE id = p_product;
$$;
--> statement-breakpoint
CREATE FUNCTION set_product_barcode(p_product integer, p_barcode text) RETURNS void
LANGUAGE sql AS $$
UPDATE products SET barcode = nullif(btrim(p_barcode), ''), updated_at = now() WHERE id = p_product;
$$;
--> statement-breakpoint
CREATE FUNCTION set_stock(p_product integer, p_warehouse smallint, p_qty integer, p_user integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE before integer;
BEGIN
IF p_qty < 0 THEN RAISE EXCEPTION 'quantity cannot be negative'; END IF;
SELECT qty INTO before FROM product_stock WHERE product_id = p_product AND warehouse_id = p_warehouse;
INSERT INTO product_stock (product_id, warehouse_id, qty) VALUES (p_product, p_warehouse, p_qty)
ON CONFLICT (product_id, warehouse_id) DO UPDATE SET qty = EXCLUDED.qty, updated_at = now();
INSERT INTO stock_movements (product_id, kind, to_warehouse_id, qty, qty_before, user_id)
VALUES (p_product, 'set', p_warehouse, p_qty, coalesce(before, 0), p_user);
END $$;
--> statement-breakpoint
CREATE FUNCTION transfer_stock(p_product integer, p_from smallint, p_to smallint, p_qty integer, p_user integer) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE available integer;
BEGIN
IF p_qty IS NULL OR p_qty <= 0 OR p_from = p_to THEN RETURN false; END IF;
SELECT qty INTO available FROM product_stock WHERE product_id = p_product AND warehouse_id = p_from FOR UPDATE;
IF coalesce(available, 0) < p_qty THEN RETURN false; END IF;
UPDATE product_stock SET qty = qty - p_qty, updated_at = now() WHERE product_id = p_product AND warehouse_id = p_from;
INSERT INTO product_stock (product_id, warehouse_id, qty) VALUES (p_product, p_to, p_qty)
ON CONFLICT (product_id, warehouse_id) DO UPDATE SET qty = product_stock.qty + EXCLUDED.qty, updated_at = now();
INSERT INTO stock_movements (product_id, kind, from_warehouse_id, to_warehouse_id, qty, qty_before, user_id)
VALUES (p_product, 'transfer', p_from, p_to, p_qty, available, p_user);
RETURN true;
END $$;
--> statement-breakpoint
-- Orders and Pack & Scan
CREATE FUNCTION order_by_number(p_number text) RETURNS orders
LANGUAGE sql STABLE AS $$
SELECT * FROM orders WHERE number = regexp_replace(btrim(p_number), '#', '');
$$;
--> statement-breakpoint
CREATE FUNCTION line_matches(l order_lines, p_code text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
SELECT (l.barcode IS NOT NULL AND lower(l.barcode) = lower(btrim(p_code))) OR lower(l.sku) = lower(btrim(p_code));
$$;
--> statement-breakpoint
CREATE FUNCTION next_siw_for_barcode(p_code text) RETURNS TABLE (order_number text, skipped jsonb)
LANGUAGE plpgsql STABLE AS $$
DECLARE
r record;
s jsonb := '{}'::jsonb;
BEGIN
FOR r IN
SELECT v.number, v.label_error
FROM v_orders v
JOIN order_lines l ON l.order_number = v.number
WHERE v.type = 'SIW' AND NOT v.label_printed AND line_matches(l, p_code)
ORDER BY v.created_at, v.number
LOOP
IF r.label_error IS NOT NULL THEN
s := s || jsonb_build_object(r.number, r.label_error);
CONTINUE;
END IF;
order_number := r.number;
skipped := s;
RETURN NEXT;
RETURN;
END LOOP;
order_number := NULL;
skipped := s;
RETURN NEXT;
END $$;
--> statement-breakpoint
CREATE FUNCTION order_in_bay(p_bay text) RETURNS orders
LANGUAGE sql STABLE AS $$
SELECT * FROM orders WHERE NOT label_printed AND bay_code = upper(btrim(p_bay));
$$;
--> statement-breakpoint
CREATE FUNCTION print_label(p_order text, p_user integer, p_printer integer, p_action text DEFAULT 'Original Label') RETURNS label_events
LANGUAGE plpgsql AS $$
DECLARE
o orders;
e label_events;
BEGIN
SELECT * INTO o FROM orders WHERE number = p_order FOR UPDATE;
IF o.number IS NULL THEN RAISE EXCEPTION 'order % not found', p_order; END IF;
INSERT INTO label_events (order_number, scan_number, action, mail_class, printer_id, user_id)
SELECT o.number,
coalesce((SELECT max(scan_number) FROM label_events WHERE order_number = o.number), 0) + 1,
p_action,
(SELECT name FROM mail_classes WHERE id = o.mail_class_id),
p_printer,
p_user
RETURNING * INTO e;
IF NOT o.label_printed THEN
UPDATE orders
SET label_printed = true,
shipped_at = e.printed_at,
tracking_number = 'MK' || nextval('tracking_number_seq') || 'GB',
bay_code = NULL
WHERE number = o.number;
UPDATE order_lines
SET picked = true, held = false, picked_by = p_user, picked_at = e.printed_at
WHERE order_number = o.number AND NOT picked;
END IF;
RETURN e;
END $$;
--> statement-breakpoint
CREATE FUNCTION reprint_options(p_order text) RETURNS text[]
LANGUAGE sql STABLE AS $$
SELECT CASE mc.name
WHEN 'Parcel' THEN ARRAY['Reprint Current Label', 'Parcel to Letter', 'Parcel to Large Letter']
WHEN 'Small Parcel' THEN ARRAY['Reprint Current Label', 'Parcel to Letter', 'Parcel to Large Letter']
WHEN 'Letter' THEN ARRAY['Reprint Current Label', 'Letter to Parcel', 'Letter to Large Letter']
WHEN 'Large Letter' THEN ARRAY['Reprint Current Label', 'Large Letter to Parcel', 'Large Letter to Letter']
ELSE ARRAY['Reprint Current Label', 'Parcel to Letter', 'Parcel to Large Letter', 'Letter to Parcel',
'Letter to Large Letter', 'Large Letter to Parcel', 'Large Letter to Letter']
END
FROM orders o JOIN mail_classes mc ON mc.id = o.mail_class_id
WHERE o.number = p_order;
$$;
--> statement-breakpoint
CREATE FUNCTION reprint_label(p_order text, p_option text, p_user integer, p_printer integer) RETURNS label_events
LANGUAGE plpgsql AS $$
DECLARE target text;
BEGIN
IF NOT (SELECT label_printed FROM orders WHERE number = p_order) THEN
RAISE EXCEPTION 'order % has no label to reprint', p_order;
END IF;
IF NOT p_option = ANY (reprint_options(p_order)) THEN
RAISE EXCEPTION 'option % is not allowed for order %', p_option, p_order;
END IF;
IF strpos(p_option, ' to ') > 0 THEN
target := split_part(p_option, ' to ', 2);
UPDATE orders SET mail_class_id = (SELECT id FROM mail_classes WHERE name = target) WHERE number = p_order;
END IF;
RETURN print_label(p_order, p_user, p_printer,
CASE WHEN p_option = 'Reprint Current Label' THEN 'Reprint' ELSE p_option END);
END $$;
--> statement-breakpoint
-- Picklists
CREATE FUNCTION available_for_new_picklist(p_type text) RETURNS integer
LANGUAGE sql STABLE AS $$
SELECT count(*)::int FROM v_orders WHERE picklist_id IS NULL AND NOT label_printed AND type = p_type;
$$;
--> statement-breakpoint
CREATE FUNCTION create_picklist(p_type text, p_user integer) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE new_id text;
BEGIN
IF available_for_new_picklist(p_type) = 0 THEN RETURN NULL; END IF;
new_id := p_type || '-' || nextval('picklist_number_seq');
INSERT INTO picklists (id, type, root_id, created_by) VALUES (new_id, p_type, new_id, p_user);
UPDATE orders SET picklist_id = new_id
WHERE number IN (
SELECT number FROM v_orders
WHERE picklist_id IS NULL AND NOT label_printed AND type = p_type
ORDER BY created_at, number
LIMIT 15
);
RETURN new_id;
END $$;
--> statement-breakpoint
CREATE FUNCTION split_key(p_order text, p_kind text) RETURNS text
LANGUAGE sql STABLE AS $$
SELECT CASE p_kind
WHEN 'location' THEN 'Aisle ' || split_part((SELECT location FROM order_lines WHERE order_number = p_order ORDER BY line_no LIMIT 1), '-', 1)
WHEN 'shippingClass' THEN (SELECT s.name FROM orders o JOIN shipping_services s ON s.id = o.service_id WHERE o.number = p_order)
END;
$$;
--> statement-breakpoint
CREATE FUNCTION split_options(p_picklist text, p_kind text) RETURNS TABLE (name text, units integer)
LANGUAGE sql STABLE AS $$
SELECT split_key(v.number, p_kind), sum(v.units)::int
FROM v_orders v
WHERE v.picklist_id = p_picklist AND NOT v.label_printed
GROUP BY 1
ORDER BY 1;
$$;
--> statement-breakpoint
CREATE FUNCTION split_picklist(p_parent text, p_kind text, p_names text[], p_user integer) RETURNS SETOF text
LANGUAGE plpgsql AS $$
DECLARE
parent picklists;
name text;
n integer := 1;
child_id text;
BEGIN
SELECT * INTO parent FROM picklists WHERE id = p_parent FOR UPDATE;
IF parent.id IS NULL THEN RAISE EXCEPTION 'picklist % not found', p_parent; END IF;
IF p_kind NOT IN ('location', 'shippingClass') THEN RAISE EXCEPTION 'split must be location or shippingClass'; END IF;
FOR name IN SELECT DISTINCT x FROM unnest(p_names) AS x ORDER BY x LOOP
IF NOT EXISTS (
SELECT 1 FROM orders o
WHERE o.picklist_id = parent.id AND NOT o.label_printed AND split_key(o.number, p_kind) = name
) THEN
CONTINUE;
END IF;
child_id := parent.id || '-' || n;
WHILE EXISTS (SELECT 1 FROM picklists WHERE id = child_id) LOOP
n := n + 1;
child_id := parent.id || '-' || n;
END LOOP;
n := n + 1;
INSERT INTO picklists (id, type, tag, parent_id, root_id, created_by)
VALUES (child_id, parent.type, name, parent.id, parent.root_id, p_user);
UPDATE orders SET picklist_id = child_id
WHERE picklist_id = parent.id AND NOT label_printed AND split_key(number, p_kind) = name;
RETURN NEXT child_id;
END LOOP;
UPDATE picklists SET split_away = true
WHERE id = parent.id AND NOT EXISTS (SELECT 1 FROM orders WHERE picklist_id = parent.id);
END $$;
--> statement-breakpoint
CREATE FUNCTION pick_lines(p_lines integer[], p_user integer) RETURNS integer
LANGUAGE sql AS $$
WITH u AS (
UPDATE order_lines SET picked = true, held = false, picked_by = p_user, picked_at = now()
WHERE id = ANY (p_lines) AND NOT picked
RETURNING 1
)
SELECT count(*)::int FROM u;
$$;
--> statement-breakpoint
CREATE FUNCTION hold_lines(p_lines integer[]) RETURNS integer
LANGUAGE sql AS $$
WITH u AS (
UPDATE order_lines SET held = true
WHERE id = ANY (p_lines) AND NOT picked
RETURNING 1
)
SELECT count(*)::int FROM u;
$$;
--> statement-breakpoint
CREATE FUNCTION mark_oversized(p_picklist text, p_sku text) RETURNS integer
LANGUAGE sql AS $$
WITH u AS (
UPDATE order_lines l SET oversized = true
FROM orders o
WHERE o.number = l.order_number AND o.picklist_id = p_picklist AND l.sku = p_sku
RETURNING 1
)
SELECT count(*)::int FROM u;
$$;
--> statement-breakpoint
CREATE FUNCTION set_picklist_tag(p_picklist text, p_tag text) RETURNS void
LANGUAGE sql AS $$
UPDATE picklists SET tag = nullif(btrim(p_tag), '') WHERE id = p_picklist;
$$;
--> statement-breakpoint
CREATE FUNCTION validate_picklist(p_picklist text) RETURNS void
LANGUAGE sql AS $$
UPDATE picklists SET validated = true WHERE id = p_picklist;
$$;
--> statement-breakpoint
CREATE FUNCTION check_consolidation_selection(p_picklists text[]) RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE
roots text[];
group_size integer;
BEGIN
IF coalesce(array_length(p_picklists, 1), 0) <= 1 THEN RETURN 'ok'; END IF;
SELECT array_agg(DISTINCT root_id) INTO roots FROM picklists WHERE id = ANY (p_picklists);
IF array_length(roots, 1) > 1 THEN RETURN 'differentGroups'; END IF;
SELECT count(*) INTO group_size FROM picklists WHERE root_id = roots[1] AND NOT split_away;
IF group_size <= 1 THEN RETURN 'notSplitGroup'; END IF;
IF group_size <> array_length(p_picklists, 1) THEN RETURN 'incompleteGroup'; END IF;
RETURN 'ok';
END $$;
--> statement-breakpoint
-- Consolidation
CREATE FUNCTION consolidation_orders(p_scope text[]) RETURNS SETOF v_orders
LANGUAGE sql STABLE AS $$
SELECT * FROM v_orders
WHERE type = 'MSMQW' AND NOT label_printed AND picklist_id IS NOT NULL
AND (p_scope IS NULL OR picklist_id = ANY (p_scope));
$$;
--> statement-breakpoint
CREATE FUNCTION consolidation_lookup(p_code text, p_scope text[])
RETURNS TABLE (result text, order_number text, order_line_id integer, qty integer)
LANGUAGE plpgsql STABLE AS $$
BEGIN
IF NOT EXISTS (
SELECT 1 FROM consolidation_orders(p_scope) c
JOIN order_lines l ON l.order_number = c.number
WHERE line_matches(l, p_code)
) THEN
RETURN QUERY SELECT 'productNotInScope'::text, NULL::text, NULL::integer, NULL::integer;
RETURN;
END IF;
RETURN QUERY
SELECT 'candidate'::text, c.number, l.id, l.qty - l.consolidated_qty
FROM consolidation_orders(p_scope) c
JOIN order_lines l ON l.order_number = c.number
WHERE line_matches(l, p_code) AND NOT c.is_consolidated AND l.consolidated_qty < l.qty
ORDER BY c.units, c.number
LIMIT 1;
IF NOT FOUND THEN
RETURN QUERY SELECT 'noMoreOrders'::text, NULL::text, NULL::integer, NULL::integer;
END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION record_scan(p_order text, p_line integer, p_bay text, p_qty integer, p_manual boolean, p_user integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE l order_lines;
BEGIN
UPDATE orders SET bay_code = p_bay WHERE number = p_order;
UPDATE order_lines
SET picked = true,
held = false,
picked_by = coalesce(picked_by, p_user),
picked_at = coalesce(picked_at, now()),
consolidated_qty = least(consolidated_qty + p_qty, qty)
WHERE id = p_line AND order_number = p_order
RETURNING * INTO l;
IF l.id IS NULL THEN RAISE EXCEPTION 'line % is not on order %', p_line, p_order; END IF;
INSERT INTO consolidation_scans (order_number, order_line_id, bay_code, barcode, sku, qty, manual, scanned_by)
VALUES (p_order, p_line, p_bay, l.barcode, l.sku, p_qty, p_manual, p_user);
END $$;
--> statement-breakpoint
CREATE FUNCTION place_in_bay(p_order text, p_line integer, p_bay text, p_qty integer, p_manual boolean, p_user integer)
RETURNS TABLE (outcome text, other_order text)
LANGUAGE plpgsql AS $$
DECLARE
b text := upper(btrim(p_bay));
current_bay text;
other text;
BEGIN
IF b NOT LIKE 'BAY-%' OR NOT EXISTS (SELECT 1 FROM bays WHERE code = b AND is_active) THEN
RETURN QUERY SELECT 'notABay'::text, NULL::text;
RETURN;
END IF;
SELECT bay_code INTO current_bay FROM orders WHERE number = p_order FOR UPDATE;
IF current_bay IS NOT NULL AND current_bay <> b THEN
RETURN QUERY SELECT 'wrongBay'::text, NULL::text;
RETURN;
END IF;
IF current_bay IS NULL THEN
SELECT number INTO other FROM orders WHERE bay_code = b AND NOT label_printed AND number <> p_order;
IF other IS NOT NULL THEN
RETURN QUERY SELECT 'bayInUse'::text, other;
RETURN;
END IF;
END IF;
PERFORM record_scan(p_order, p_line, b, p_qty, p_manual, p_user);
RETURN QUERY
SELECT CASE WHEN v.is_consolidated THEN 'orderComplete' ELSE 'assigned' END, NULL::text
FROM v_orders v WHERE v.number = p_order;
END $$;
--> statement-breakpoint
CREATE FUNCTION mark_packed(p_line integer, p_user integer) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE
l order_lines;
b text;
BEGIN
SELECT * INTO l FROM order_lines WHERE id = p_line;
SELECT bay_code INTO b FROM orders WHERE number = l.order_number;
IF b IS NULL OR l.consolidated_qty >= l.qty THEN RETURN false; END IF;
PERFORM record_scan(l.order_number, l.id, b, l.qty - l.consolidated_qty, true, p_user);
RETURN true;
END $$;
--> statement-breakpoint
CREATE FUNCTION scans_for(p_scope text[]) RETURNS SETOF consolidation_scans
LANGUAGE sql STABLE AS $$
SELECT s.* FROM consolidation_scans s
WHERE s.order_number IN (SELECT number FROM consolidation_orders(p_scope))
ORDER BY s.scanned_at DESC, s.id DESC;
$$;
--> statement-breakpoint
CREATE FUNCTION clear_scans(p_scans integer[]) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
s consolidation_scans;
n integer := 0;
BEGIN
FOR s IN SELECT * FROM consolidation_scans WHERE id = ANY (p_scans) LOOP
UPDATE order_lines SET consolidated_qty = greatest(consolidated_qty - s.qty, 0) WHERE id = s.order_line_id;
DELETE FROM consolidation_scans WHERE id = s.id;
n := n + 1;
END LOOP;
UPDATE orders o SET bay_code = NULL
WHERE o.bay_code IS NOT NULL AND NOT o.label_printed
AND NOT EXISTS (SELECT 1 FROM order_lines l WHERE l.order_number = o.number AND l.consolidated_qty > 0);
RETURN n;
END $$;
--> statement-breakpoint
-- Dashboard
CREATE FUNCTION dashboard_stats(p_range_days integer, p_today date DEFAULT current_date) RETURNS jsonb
LANGUAGE sql STABLE AS $$
WITH bounds AS (SELECT (p_today - (p_range_days - 1))::timestamptz AS from_ts),
shipped AS (SELECT v.* FROM v_orders v, bounds b WHERE v.shipped_at >= b.from_ts)
SELECT jsonb_build_object(
'ordersShipped', (SELECT count(*) FROM shipped),
'labelsPrinted', (SELECT count(*) FROM label_events e, bounds b WHERE e.printed_at >= b.from_ts),
'outstandingOrders', (SELECT count(*) FROM orders WHERE NOT label_printed),
'itemsPicked', (SELECT coalesce(sum(l.qty), 0) FROM order_lines l, bounds b WHERE l.picked AND l.picked_at >= b.from_ts),
'labelsByType', (SELECT jsonb_object_agg(t.code, (SELECT count(*) FROM shipped s WHERE s.type = t.code))
FROM unnest(ARRAY['SIW', 'SSMQW', 'MSMQW']) AS t (code)),
'labelsByCarrier', (SELECT jsonb_object_agg(c.name, (SELECT count(*) FROM shipped s WHERE s.carrier = c.name))
FROM carriers c)
);
$$;
--> statement-breakpoint
CREATE FUNCTION dashboard_series(p_range_days integer, p_today date DEFAULT current_date)
RETURNS TABLE (label text, day date, orders integer)
LANGUAGE sql STABLE AS $$
WITH daily AS (
SELECT d::date AS day,
coalesce((SELECT orders_shipped FROM v_daily_shipments s WHERE s.day = d::date), 0) AS orders
FROM generate_series(p_today - 90, p_today, interval '1 day') AS d
)
SELECT to_char(day, 'Dy'), day, orders FROM daily
WHERE p_range_days <= 7 AND day > p_today - 7
UNION ALL
SELECT extract(day FROM day)::int || '/' || extract(month FROM day)::int, day, orders FROM daily
WHERE p_range_days > 7 AND p_range_days <= 30 AND day > p_today - 30
UNION ALL
SELECT extract(day FROM w.start)::int || '/' || extract(month FROM w.start)::int, w.start,
(SELECT sum(orders)::int FROM daily WHERE day BETWEEN w.start AND w.start + 6)
FROM (SELECT (p_today - (k * 7 + 6))::date AS start FROM generate_series(0, 12) AS k) w
WHERE p_range_days > 30
ORDER BY 2;
$$;
--> statement-breakpoint
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'ppq'::regnamespace
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = ppq, public', f);
  END LOOP;
END $$;
--> statement-breakpoint
SELECT set_config('search_path', current_setting('ppq.saved_search_path'), false);
