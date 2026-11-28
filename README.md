# UV CampusMarket (PHP + MySQL)

1. Install XAMPP (PHP 8.0+). Start Apache and MySQL.
2. Copy this folder to `C:\xampp\htdocs\uvcampusmarket`.
3. In phpMyAdmin, open the `uv-campusmarket` database and run `schema_mysql.sql`.
4. Check `config.php` (defaults match XAMPP: user `root`, empty password).
5. Open http://localhost/uvcampusmarket/ and register an account.
6. Make yourself admin in phpMyAdmin (SQL tab):
   `UPDATE users SET role='admin', status='approved' WHERE student_no='YOUR-STUDENT-NO';`
7. Sign in. Admins land on the admin panel and approve new students there.

Sellers can edit their available or sold listings from **My listings**. Mark a listing sold to hide it from the student dashboard, or mark it unsold to make it available there again. Existing photos are kept when editing; new photos can be added up to the five-photo limit.

For an existing database that has not yet been updated with student account controls, run this in phpMyAdmin:
```sql
ALTER TABLE users ADD COLUMN is_disabled TINYINT(1) NOT NULL DEFAULT 0 AFTER status;
ALTER TABLE admin_actions MODIFY action ENUM('approve_user','reject_user','disable_user','enable_user','reset_password','flag_listing','unflag_listing','remove_listing') NOT NULL;
```
The admin panel's Students tab can then disable or re-enable student accounts and generate single-use password reset links for enabled students. Verify the student's identity before sharing a link, and send it privately. Disabled students cannot sign in, continue an existing session, or have their listings shown to other students.

If student account controls are already installed in an existing database, run this action-enum update if it has not already been applied:
```sql
ALTER TABLE admin_actions MODIFY action ENUM('approve_user','reject_user','disable_user','enable_user','reset_password','flag_listing','unflag_listing','remove_listing') NOT NULL;
```

For an existing database, add the profile photo column if it is not already present:
```sql
ALTER TABLE users ADD COLUMN profile_image_path VARCHAR(255) DEFAULT NULL AFTER student_id_path;
```

For an existing database, add profile bios and community feedback:
```sql
ALTER TABLE users ADD COLUMN bio VARCHAR(500) DEFAULT NULL AFTER program;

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
  CONSTRAINT fk_user_reviews_target FOREIGN KEY (target_user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_reviews_reviewer FOREIGN KEY (reviewer_id) REFERENCES users (id) ON DELETE CASCADE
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
  CONSTRAINT fk_listing_reviews_listing FOREIGN KEY (listing_id) REFERENCES listings (id) ON DELETE CASCADE,
  CONSTRAINT fk_listing_reviews_reviewer FOREIGN KEY (reviewer_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```
Members may leave one editable review per other member or listing. Feedback is visible to signed-in members and is not marked as a verified transaction.

For an existing database, create the additional listing photo table:
```sql
CREATE TABLE IF NOT EXISTS listing_extra_images (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  listing_id INT UNSIGNED NOT NULL,
  image_path VARCHAR(255) NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_listing_extra_images_order (listing_id, sort_order),
  CONSTRAINT chk_listing_extra_images_order CHECK (sort_order BETWEEN 2 AND 5),
  CONSTRAINT fk_listing_extra_images_listing FOREIGN KEY (listing_id) REFERENCES listings (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```
The existing `listings.image_path` remains the first photo; this table stores photos 2–5. Existing single-photo listings need no data migration.

For an existing database, create the password reset table if it is not already present:
```sql
CREATE TABLE IF NOT EXISTS password_resets (
  user_id INT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_password_resets_token_hash (token_hash),
  KEY idx_password_resets_expires_at (expires_at),
  CONSTRAINT fk_password_resets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

Password recovery emails use PHP `mail()`. Configure an outgoing mail transport in XAMPP, set `PASSWORD_RESET_FROM_EMAIL` to a sender accepted by that provider, and set `APP_URL` to the site's base URL. For ngrok, use its current HTTPS URL plus `/uvcampusmarket`. Email and admin-issued reset links expire after 30 minutes and can be used once; email requests are limited to one per account per minute. An admin can create a link in the Students tab and share it privately with a student who cannot use email recovery, after verifying the student's identity. Creating a replacement link invalidates the previous one. Users can also change their password in their own profile settings by confirming their current password. The default XAMPP PHP settings do not have a mail transport configured, so email delivery will not work until SMTP/sendmail is set up.

Login, registration, reset, and profile password forms include Show/Hide controls for password fields.

Folders: `uploads/listings` (public product photos), `storage/ids` (private student IDs, served only to admins by `id_image.php`), and `storage/profile_photos` (member photos served to signed-in users by `profile.php`).
Product photos, student ID images, and profile photos are limited to 5 MB per image. The local XAMPP PHP configuration allows up to 40 MB per file and POST request; other servers must set `upload_max_filesize` to at least 5 MB and `post_max_size` above 5 MB.
Before going live: set `APP_DEBUG` to `false`, use a real DB password, and serve over HTTPS.
