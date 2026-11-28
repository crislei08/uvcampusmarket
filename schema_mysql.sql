-- UV CampusMarket: MySQL / MariaDB schema (phpMyAdmin)
-- Steps: open phpMyAdmin > click your database on the left > SQL tab > paste > Go

SET NAMES utf8mb4;

-- ========== USERS ==========
CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  full_name VARCHAR(100) NOT NULL,
  student_no VARCHAR(20) NOT NULL,
  program VARCHAR(100) NOT NULL,
  bio VARCHAR(500) DEFAULT NULL,
  contact VARCHAR(150) DEFAULT NULL,
  password_hash VARCHAR(255) NOT NULL,          -- store password_hash() output from PHP, never plain text
  student_id_path VARCHAR(255) DEFAULT NULL,    -- path of uploaded ID photo (kept outside public folder)
  profile_image_path VARCHAR(255) DEFAULT NULL,
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  is_disabled TINYINT(1) NOT NULL DEFAULT 0,
  role ENUM('student','admin') NOT NULL DEFAULT 'student',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_student_no (student_no),
  KEY idx_users_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ========== PASSWORD RESET TOKENS ==========
CREATE TABLE IF NOT EXISTS password_resets (
  user_id INT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_password_resets_token_hash (token_hash),
  KEY idx_password_resets_expires_at (expires_at),
  CONSTRAINT fk_password_resets_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ========== LISTINGS ==========
CREATE TABLE IF NOT EXISTS listings (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  seller_id INT UNSIGNED NOT NULL,
  title VARCHAR(100) NOT NULL,
  category ENUM('books','electronics','uniforms','food') NOT NULL,
  price DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  description TEXT DEFAULT NULL,
  contact_method ENUM('Messenger','Phone','Email') NOT NULL,
  contact_details VARCHAR(150) NOT NULL,
  image_path VARCHAR(255) DEFAULT NULL,
  status ENUM('available','sold','removed') NOT NULL DEFAULT 'available',
  is_flagged TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_listings_status_created (status, created_at),
  KEY idx_listings_seller (seller_id),
  KEY idx_listings_category (category),
  CONSTRAINT fk_listings_seller FOREIGN KEY (seller_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The first listing photo stays in listings.image_path for backward compatibility.
CREATE TABLE IF NOT EXISTS listing_extra_images (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  listing_id INT UNSIGNED NOT NULL,
  image_path VARCHAR(255) NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_listing_extra_images_order (listing_id, sort_order),
  CONSTRAINT chk_listing_extra_images_order CHECK (sort_order BETWEEN 2 AND 5),
  CONSTRAINT fk_listing_extra_images_listing FOREIGN KEY (listing_id)
    REFERENCES listings (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ========== COMMUNITY FEEDBACK ==========
CREATE TABLE IF NOT EXISTS user_reviews (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  target_user_id INT UNSIGNED NOT NULL,
  reviewer_id INT UNSIGNED NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  comment_text VARCHAR(600) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_reviews_target_reviewer (target_user_id, reviewer_id),
  KEY idx_user_reviews_reviewer (reviewer_id),
  CONSTRAINT chk_user_reviews_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT fk_user_reviews_target FOREIGN KEY (target_user_id)
    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_reviews_reviewer FOREIGN KEY (reviewer_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS listing_reviews (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  listing_id INT UNSIGNED NOT NULL,
  reviewer_id INT UNSIGNED NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  comment_text VARCHAR(600) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_listing_reviews_listing_reviewer (listing_id, reviewer_id),
  KEY idx_listing_reviews_reviewer (reviewer_id),
  CONSTRAINT chk_listing_reviews_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT fk_listing_reviews_listing FOREIGN KEY (listing_id)
    REFERENCES listings (id) ON DELETE CASCADE,
  CONSTRAINT fk_listing_reviews_reviewer FOREIGN KEY (reviewer_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ========== ADMIN ACTION LOG ==========
CREATE TABLE IF NOT EXISTS admin_actions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  admin_id INT UNSIGNED NOT NULL,
  action ENUM('approve_user','reject_user','disable_user','enable_user','reset_password','flag_listing','unflag_listing','remove_listing') NOT NULL,
  target_user_id INT UNSIGNED DEFAULT NULL,
  target_listing_id INT UNSIGNED DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_actions_admin (admin_id),
  CONSTRAINT fk_actions_admin FOREIGN KEY (admin_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ========== FIRST ADMIN ==========
-- Register normally on the site first, then run this with your student number:
-- UPDATE users SET role = 'admin', status = 'approved' WHERE student_no = 'YOUR-STUDENT-NO';
