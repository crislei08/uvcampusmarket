-- Sample data ported from the phpMyAdmin dump (uv-campusmarket.sql).
-- Every seeded account uses the demo password "campusmarket"; the {{pw:...}}
-- placeholders are replaced with PBKDF2-SHA256 hashes by scripts/gen-sql.mjs.

INSERT INTO users (id, full_name, student_no, program, bio, contact, email, password_hash, student_id_path, profile_image_path, status, is_disabled, role, created_at) VALUES
(2, 'CampusMarket Admin', 'admin', 'Administration', NULL, NULL, NULL, '{{pw:admin}}', NULL, NULL, 'approved', 0, 'admin', '2026-11-26 10:48:54'),
(3, 'chan love mirae', '143888', 'BS esme', NULL, 'chanlovemirae@uv.edu.ph', 'chanlovemirae@uv.edu.ph', '{{pw:143888}}', '8c6af9b004f4e2e0d76050ffbd266ec5.png', NULL, 'approved', 0, 'student', '2026-11-26 11:07:27'),
(8, 'crislei', '12345', 'BS SME', 'HI', 'crislei@uv.edu.ph', 'crislei@uv.edu.ph', '{{pw:12345}}', 'cbb4d1934bfc3bc87090af9252221fb7.png', 'd35c5769849f229665040e445c17b05f.png', 'approved', 0, 'student', '2026-11-26 11:55:44'),
(32, 'Mirnica Spiders', '2026-0102', 'BSIT', NULL, 'mirnicaspiders@uv.edu.ph', 'mirnicaspiders@uv.edu.ph', '{{pw:2026-0102}}', '7a0cb55324a0e76edf419fe60ec4e613.png', '033a5c00163cc93d11770d4ad340288d.png', 'approved', 0, 'student', '2026-11-28 08:33:14'),
(40, 'Joshua Dosdos', '24020223', 'BSIT', 'Ikaw lang sapat na 
🔐🔑💗GERVEN TAMPUS💗🔑🔐', 'joshuabarrera797@gmail.com', 'joshuabarrera797@gmail.com', '{{pw:24020223}}', '33504acece4de00975286508e9964fdf.jpg', NULL, 'approved', 0, 'student', '2026-11-28 11:08:05');

INSERT INTO listings (id, seller_id, title, category, price, description, contact_method, contact_details, image_path, status, is_flagged, created_at) VALUES
(1, 3, 'chanlovemirae friends2lovers', 'books', 143.00, 'good', 'Phone', 'aria kos amoa ug ka ari ka', NULL, 'available', 0, '2026-11-26 11:12:53'),
(2, 3, 'NinyaXAnyana', 'books', 1000000.00, 'Love at first sight? Nahhh ninya walked again', 'Phone', 'txm8 lang tah', 'deaa64a1df8b03840a223370eefc587f.png', 'available', 0, '2026-11-26 11:16:57'),
(3, 3, 'HOMELESSMAN', 'books', 1.00, 'nott in good condition pero pwede manga condition', 'Messenger', 'CJisdoingIT', '372883c2c2770dc2a962513292df771b.png', 'available', 0, '2026-11-26 11:20:53'),
(4, 3, 'SABIK sa PANDESAL(poseseb)', 'books', 365.00, 'kung wala kang abs, hindi ka tatalabs', 'Messenger', 'secreatss', 'bb4083e7083304a393c92d69bc298d93.png', 'available', 0, '2026-11-26 11:23:58'),
(8, 8, 'JEO , NATHAN , PRIMO', 'food', 150.00, 'Good condition Never Been Used

BTW NATHAN is NGSB', 'Messenger', 'https://www.facebook.com/christian.trazona.54', '33da2970b5d70730b3698b6105b1ca98.png', 'available', 0, '2026-11-26 12:09:49'),
(18, 32, 'KANDING', 'food', 10.00, 'Himsog kaayo manungay lang pag makita sa imong nawong.', 'Messenger', 'Mirnica Spiders', '7e87be1743057257754e9fc4ee3cc8fd.jpg', 'available', 0, '2026-11-28 09:05:53');

INSERT INTO listing_reviews (id, listing_id, reviewer_id, rating, comment_text, created_at, updated_at) VALUES
(4, 2, 40, 5, 'Wowowow nice  sulit ang bayad', '2026-11-28 11:12:57', '2026-11-28 11:13:09');

INSERT INTO admin_actions (id, admin_id, action, target_user_id, target_listing_id, created_at) VALUES
(1, 2, 'approve_user', 3, NULL, '2026-11-26 11:11:15'),
(4, 2, 'disable_user', 3, NULL, '2026-11-26 11:39:17'),
(5, 2, 'enable_user', 3, NULL, '2026-11-26 11:39:18'),
(6, 2, 'approve_user', 8, NULL, '2026-11-26 11:56:38'),
(7, 2, 'disable_user', 8, NULL, '2026-11-26 13:05:16'),
(8, 2, 'enable_user', 8, NULL, '2026-11-26 13:05:42'),
(9, 2, 'flag_listing', NULL, 8, '2026-11-26 13:25:31'),
(10, 2, 'unflag_listing', NULL, 8, '2026-11-26 13:25:33'),
(11, 2, 'approve_user', 32, NULL, '2026-11-28 08:35:04'),
(14, 2, 'reset_password', 32, NULL, '2026-11-28 08:52:46'),
(15, 2, 'reset_password', 32, NULL, '2026-11-28 08:56:31'),
(16, 2, 'reset_password', 32, NULL, '2026-11-28 08:58:49'),
(17, 2, 'approve_user', 40, NULL, '2026-11-28 11:09:15');
