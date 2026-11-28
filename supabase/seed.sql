-- UV CampusMarket — optional sample data for Supabase.
--
-- Run supabase/schema.sql first, then paste this file into the SQL Editor.
-- Every seeded account uses the demo password: campusmarket
--   admin, 143888, 12345, 2026-0102, 24020223
-- Safe to re-run: rows are skipped when the id already exists.

insert into public.users
  (id, full_name, student_no, program, bio, contact, email, password_hash,
   student_id_path, profile_image_path, status, is_disabled, role, created_at)
values
  (2, 'CampusMarket Admin', 'admin', 'Administration', null, null, null,
   'pbkdf2$100000$ThIutERpWdOYUe0oXH+5Ag==$5Shs5h+B7d4Gyci+kV5BlXFmRWu9jj0xdMgbN1P4fgk=',
   null, null, 'approved', false, 'admin', '2026-11-26 10:48:54+00'),
  (3, 'chan love mirae', '143888', 'BS esme', null,
   'chanlovemirae@uv.edu.ph', 'chanlovemirae@uv.edu.ph',
   'pbkdf2$100000$zsq+g2S/AzXgmapG1x8/0w==$w/qEqfEtl/ss4m9r0lk4e1Yfxs7nfdXL/uOVAb+yqAk=',
   '8c6af9b004f4e2e0d76050ffbd266ec5.png', null, 'approved', false, 'student', '2026-11-26 11:07:27+00'),
  (8, 'crislei', '12345', 'BS SME', 'HI',
   'crislei@uv.edu.ph', 'crislei@uv.edu.ph',
   'pbkdf2$100000$Gr0DFMf1mCdfg1f5Mu+02g==$5VdSX8WrPuPEVKw3Q3Bg0Hbd0aDyqQpgy7XhkdNvjYk=',
   'cbb4d1934bfc3bc87090af9252221fb7.png', 'd35c5769849f229665040e445c17b05f.png',
   'approved', false, 'student', '2026-11-26 11:55:44+00'),
  (32, 'Mirnica Spiders', '2026-0102', 'BSIT', null,
   'mirnicaspiders@uv.edu.ph', 'mirnicaspiders@uv.edu.ph',
   'pbkdf2$100000$xPmUEuarY7YnIg8V35ub9w==$PwbpBVPyeN3+h1kKYovRsuBtrLK/SopHfAzYQWCq+BY=',
   '7a0cb55324a0e76edf419fe60ec4e613.png', '033a5c00163cc93d11770d4ad340288d.png',
   'approved', false, 'student', '2026-11-28 08:33:14+00'),
  (40, 'Joshua Dosdos', '24020223', 'BSIT',
   E'Ikaw lang sapat na \n🔐🔑💗GERVEN TAMPUS💗🔑🔐',
   'joshuabarrera797@gmail.com', 'joshuabarrera797@gmail.com',
   'pbkdf2$100000$Yyz1M9jWrio0dWsXJnaLvA==$rQw+Z6HQO5ZuuVig42L1gE4rLqkXSfgNYxL3eUoj9HU=',
   '33504acece4de00975286508e9964fdf.jpg', null, 'approved', false, 'student', '2026-11-28 11:08:05+00')
on conflict (id) do nothing;

insert into public.listings
  (id, seller_id, title, category, price, description, contact_method, contact_details,
   image_path, status, is_flagged, created_at)
values
  (1, 3, 'chanlovemirae friends2lovers', 'books', 143.00, 'good', 'Phone',
   'aria kos amoa ug ka ari ka', null, 'available', false, '2026-11-26 11:12:53+00'),
  (2, 3, 'NinyaXAnyana', 'books', 1000000.00, 'Love at first sight? Nahhh ninya walked again',
   'Phone', 'txm8 lang tah', 'deaa64a1df8b03840a223370eefc587f.png', 'available', false,
   '2026-11-26 11:16:57+00'),
  (3, 3, 'HOMELESSMAN', 'books', 1.00,
   'nott in good condition pero pwede manga condition', 'Messenger', 'CJisdoingIT',
   '372883c2c2770dc2a962513292df771b.png', 'available', false, '2026-11-26 11:20:53+00'),
  (4, 3, 'SABIK sa PANDESAL(poseseb)', 'books', 365.00,
   'kung wala kang abs, hindi ka tatalabs', 'Messenger', 'secreatss',
   'bb4083e7083304a393c92d69bc298d93.png', 'available', false, '2026-11-26 11:23:58+00'),
  (8, 8, 'JEO , NATHAN , PRIMO', 'food', 150.00,
   E'Good condition Never Been Used\n\nBTW NATHAN is NGSB', 'Messenger',
   'https://www.facebook.com/christian.trazona.54', '33da2970b5d70730b3698b6105b1ca98.png',
   'available', false, '2026-11-26 12:09:49+00'),
  (18, 32, 'KANDING', 'food', 10.00,
   'Himsog kaayo manungay lang pag makita sa imong nawong.', 'Messenger',
   'Mirnica Spiders', '7e87be1743057257754e9fc4ee3cc8fd.jpg', 'available', false,
   '2026-11-28 09:05:53+00')
on conflict (id) do nothing;

insert into public.listing_reviews
  (id, listing_id, reviewer_id, rating, comment_text, created_at, updated_at)
values
  (4, 2, 40, 5, 'Wowowow nice  sulit ang bayad',
   '2026-11-28 11:12:57+00', '2026-11-28 11:13:09+00')
on conflict (id) do nothing;

insert into public.admin_actions
  (id, admin_id, action, target_user_id, target_listing_id, created_at)
values
  (1, 2, 'approve_user', 3, null, '2026-11-26 11:11:15+00'),
  (4, 2, 'disable_user', 3, null, '2026-11-26 11:39:17+00'),
  (5, 2, 'enable_user', 3, null, '2026-11-26 11:39:18+00'),
  (6, 2, 'approve_user', 8, null, '2026-11-26 11:56:38+00'),
  (7, 2, 'disable_user', 8, null, '2026-11-26 13:05:16+00'),
  (8, 2, 'enable_user', 8, null, '2026-11-26 13:05:42+00'),
  (9, 2, 'flag_listing', null, 8, '2026-11-26 13:25:31+00'),
  (10, 2, 'unflag_listing', null, 8, '2026-11-26 13:25:33+00'),
  (11, 2, 'approve_user', 32, null, '2026-11-28 08:35:04+00'),
  (14, 2, 'reset_password', 32, null, '2026-11-28 08:52:46+00'),
  (15, 2, 'reset_password', 32, null, '2026-11-28 08:56:31+00'),
  (16, 2, 'reset_password', 32, null, '2026-11-28 08:58:49+00'),
  (17, 2, 'approve_user', 40, null, '2026-11-28 11:09:15+00')
on conflict (id) do nothing;

-- Explicit ids above do not move the identity sequences; line them up so new
-- rows continue after the seeded ones instead of colliding.
select setval(pg_get_serial_sequence('public.users', 'id'),
              coalesce((select max(id) from public.users), 1));
select setval(pg_get_serial_sequence('public.listings', 'id'),
              coalesce((select max(id) from public.listings), 1));
select setval(pg_get_serial_sequence('public.listing_reviews', 'id'),
              coalesce((select max(id) from public.listing_reviews), 1));
select setval(pg_get_serial_sequence('public.admin_actions', 'id'),
              coalesce((select max(id) from public.admin_actions), 1));
