-- UV CampusMarket schema for Cloudflare D1 (SQLite).
-- Converted from the XAMPP phpMyAdmin dump: MySQL INT UNSIGNED -> INTEGER,
-- ENUM columns -> TEXT with CHECK constraints, AUTO_INCREMENT -> AUTOINCREMENT,
-- TIMESTAMP -> TEXT holding "YYYY-MM-DD HH:MM:SS" in UTC.
-- Applied automatically by the Worker on first request (see src/lib/sql.js).

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  student_no TEXT NOT NULL,
  program TEXT NOT NULL,
  bio TEXT,
  contact TEXT,
  email TEXT,
  password_hash TEXT NOT NULL,
  student_id_path TEXT,
  profile_image_path TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  is_disabled INTEGER NOT NULL DEFAULT 0 CHECK (is_disabled IN (0, 1)),
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_student_no ON users (student_no);
CREATE INDEX IF NOT EXISTS idx_users_status ON users (status);

CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('books', 'electronics', 'uniforms', 'food')),
  price REAL NOT NULL DEFAULT 0,
  description TEXT,
  contact_method TEXT NOT NULL CHECK (contact_method IN ('Messenger', 'Phone', 'Email')),
  contact_details TEXT NOT NULL,
  image_path TEXT,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'sold', 'removed')),
  is_flagged INTEGER NOT NULL DEFAULT 0 CHECK (is_flagged IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_listings_status_created ON listings (status, created_at);
CREATE INDEX IF NOT EXISTS idx_listings_seller ON listings (seller_id);
CREATE INDEX IF NOT EXISTS idx_listings_category ON listings (category);

CREATE TABLE IF NOT EXISTS listing_extra_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  image_path TEXT NOT NULL,
  sort_order INTEGER NOT NULL CHECK (sort_order BETWEEN 2 AND 5),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_listing_extra_images_order
  ON listing_extra_images (listing_id, sort_order);

CREATE TABLE IF NOT EXISTS listing_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  reviewer_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_listing_reviews_listing_reviewer
  ON listing_reviews (listing_id, reviewer_id);
CREATE INDEX IF NOT EXISTS idx_listing_reviews_reviewer ON listing_reviews (reviewer_id);

CREATE TABLE IF NOT EXISTS user_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reviewer_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_reviews_target_reviewer
  ON user_reviews (target_user_id, reviewer_id);
CREATE INDEX IF NOT EXISTS idx_user_reviews_reviewer ON user_reviews (reviewer_id);

CREATE TABLE IF NOT EXISTS password_resets (
  user_id INTEGER NOT NULL PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  code_hash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_password_resets_token_hash ON password_resets (token_hash);
CREATE INDEX IF NOT EXISTS idx_password_resets_expires_at ON password_resets (expires_at);

CREATE TABLE IF NOT EXISTS admin_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN (
    'approve_user', 'reject_user', 'disable_user', 'enable_user',
    'reset_password', 'flag_listing', 'unflag_listing', 'remove_listing'
  )),
  target_user_id INTEGER,
  target_listing_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_actions_admin ON admin_actions (admin_id);
