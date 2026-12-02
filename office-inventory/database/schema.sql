CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL, email VARCHAR(190) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, role VARCHAR(20) NOT NULL CHECK(role IN ('super_admin','admin','staff','viewer')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS categories (
  id BIGSERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL, description TEXT,
  parent_id BIGINT REFERENCES categories(id), is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS items (
  id BIGSERIAL PRIMARY KEY, item_code VARCHAR(40) UNIQUE NOT NULL, name VARCHAR(180) NOT NULL,
  category_id BIGINT NOT NULL REFERENCES categories(id), quantity INTEGER NOT NULL DEFAULT 0 CHECK(quantity>=0),
  damaged_quantity INTEGER NOT NULL DEFAULT 0 CHECK(damaged_quantity>=0),
  condition VARCHAR(40) NOT NULL DEFAULT 'Baik', location VARCHAR(160), description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE items ADD COLUMN IF NOT EXISTS damaged_quantity INTEGER NOT NULL DEFAULT 0 CHECK(damaged_quantity>=0);
CREATE TABLE IF NOT EXISTS transactions (
  id BIGSERIAL PRIMARY KEY, item_id BIGINT NOT NULL REFERENCES items(id),
  user_id BIGINT NOT NULL REFERENCES users(id), type VARCHAR(6) NOT NULL CHECK(type IN ('IN','OUT','RETURN')),
  quantity INTEGER NOT NULL CHECK(quantity>0), recipient VARCHAR(160), purpose VARCHAR(200),
  notes TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE transactions ALTER COLUMN type TYPE VARCHAR(6);
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check CHECK(type IN ('IN','OUT','RETURN'));
CREATE TABLE IF NOT EXISTS activity_logs (
  id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id), action VARCHAR(100) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
CREATE INDEX IF NOT EXISTS idx_transactions_item_date ON transactions(item_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_date ON activity_logs(created_at DESC);
INSERT INTO categories(name,description)
SELECT x.name,x.description FROM (VALUES
 ('Logistik Barang','Furniture dan perlengkapan kantor'),
 ('Logistik Produksi','Peralatan operasional produksi'),
 ('Logistik Hospitality','Perlengkapan hospitality dan layanan kantor'),
 ('Logistik Studio','Perlengkapan dan peralatan studio')
) AS x(name,description)
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.name=x.name AND c.parent_id IS NULL);
