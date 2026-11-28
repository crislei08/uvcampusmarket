-- phpMyAdmin SQL Dump
-- version 5.2.1
-- https://www.phpmyadmin.net/
--
-- Host: 127.0.0.1
-- Generation Time: Nov 28, 2026 at 12:52 PM
-- Server version: 10.4.32-MariaDB
-- PHP Version: 8.2.12

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `uv-campusmarket`
--

-- --------------------------------------------------------

--
-- Table structure for table `admin_actions`
--

CREATE TABLE `admin_actions` (
  `id` int(10) UNSIGNED NOT NULL,
  `admin_id` int(10) UNSIGNED NOT NULL,
  `action` enum('approve_user','reject_user','disable_user','enable_user','reset_password','flag_listing','unflag_listing','remove_listing') NOT NULL,
  `target_user_id` int(10) UNSIGNED DEFAULT NULL,
  `target_listing_id` int(10) UNSIGNED DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `admin_actions`
--

INSERT INTO `admin_actions` (`id`, `admin_id`, `action`, `target_user_id`, `target_listing_id`, `created_at`) VALUES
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

-- --------------------------------------------------------

--
-- Table structure for table `listings`
--

CREATE TABLE `listings` (
  `id` int(10) UNSIGNED NOT NULL,
  `seller_id` int(10) UNSIGNED NOT NULL,
  `title` varchar(100) NOT NULL,
  `category` enum('books','electronics','uniforms','food') NOT NULL,
  `price` decimal(10,2) NOT NULL DEFAULT 0.00,
  `description` text DEFAULT NULL,
  `contact_method` enum('Messenger','Phone','Email') NOT NULL,
  `contact_details` varchar(150) NOT NULL,
  `image_path` varchar(255) DEFAULT NULL,
  `status` enum('available','sold','removed') NOT NULL DEFAULT 'available',
  `is_flagged` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `listings`
--

INSERT INTO `listings` (`id`, `seller_id`, `title`, `category`, `price`, `description`, `contact_method`, `contact_details`, `image_path`, `status`, `is_flagged`, `created_at`) VALUES
(1, 3, 'chanlovemirae friends2lovers', 'books', 143.00, 'good', 'Phone', 'aria kos amoa ug ka ari ka', NULL, 'available', 0, '2026-11-26 11:12:53'),
(2, 3, 'NinyaXAnyana', 'books', 1000000.00, 'Love at first sight? Nahhh ninya walked again', 'Phone', 'txm8 lang tah', 'deaa64a1df8b03840a223370eefc587f.png', 'available', 0, '2026-11-26 11:16:57'),
(3, 3, 'HOMELESSMAN', 'books', 1.00, 'nott in good condition pero pwede manga condition', 'Messenger', 'CJisdoingIT', '372883c2c2770dc2a962513292df771b.png', 'available', 0, '2026-11-26 11:20:53'),
(4, 3, 'SABIK sa PANDESAL(poseseb)', 'books', 365.00, 'kung wala kang abs, hindi ka tatalabs', 'Messenger', 'secreatss', 'bb4083e7083304a393c92d69bc298d93.png', 'available', 0, '2026-11-26 11:23:58'),
(8, 8, 'JEO , NATHAN , PRIMO', 'food', 150.00, 'Good condition Never Been Used\r\n\r\nBTW NATHAN is NGSB', 'Messenger', 'https://www.facebook.com/christian.trazona.54', '33da2970b5d70730b3698b6105b1ca98.png', 'available', 0, '2026-11-26 12:09:49'),
(18, 32, 'KANDING', 'food', 10.00, 'Himsog kaayo manungay lang pag makita sa imong nawong.', 'Messenger', 'Mirnica Spiders', '7e87be1743057257754e9fc4ee3cc8fd.jpg', 'available', 0, '2026-11-28 09:05:53');

-- --------------------------------------------------------

--
-- Table structure for table `listing_extra_images`
--

CREATE TABLE `listing_extra_images` (
  `id` int(10) UNSIGNED NOT NULL,
  `listing_id` int(10) UNSIGNED NOT NULL,
  `image_path` varchar(255) NOT NULL,
  `sort_order` tinyint(3) UNSIGNED NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp()
) ;

-- --------------------------------------------------------

--
-- Table structure for table `listing_reviews`
--

CREATE TABLE `listing_reviews` (
  `id` int(10) UNSIGNED NOT NULL,
  `listing_id` int(10) UNSIGNED NOT NULL,
  `reviewer_id` int(10) UNSIGNED NOT NULL,
  `rating` tinyint(3) UNSIGNED NOT NULL,
  `comment_text` varchar(600) NOT NULL DEFAULT '',
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()
) ;

--
-- Dumping data for table `listing_reviews`
--

INSERT INTO `listing_reviews` (`id`, `listing_id`, `reviewer_id`, `rating`, `comment_text`, `created_at`, `updated_at`) VALUES
(4, 2, 40, 5, 'Wowowow nice  sulit ang bayad', '2026-11-28 11:12:57', '2026-11-28 11:13:09');

-- --------------------------------------------------------

--
-- Table structure for table `password_resets`
--

CREATE TABLE `password_resets` (
  `user_id` int(10) UNSIGNED NOT NULL,
  `token_hash` char(64) NOT NULL,
  `expires_at` datetime NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `users`
--

CREATE TABLE `users` (
  `id` int(10) UNSIGNED NOT NULL,
  `full_name` varchar(100) NOT NULL,
  `student_no` varchar(20) NOT NULL,
  `program` varchar(100) NOT NULL,
  `bio` varchar(500) DEFAULT NULL,
  `contact` varchar(150) DEFAULT NULL,
  `password_hash` varchar(255) NOT NULL,
  `student_id_path` varchar(255) DEFAULT NULL,
  `profile_image_path` varchar(255) DEFAULT NULL,
  `status` enum('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  `is_disabled` tinyint(1) NOT NULL DEFAULT 0,
  `role` enum('student','admin') NOT NULL DEFAULT 'student',
  `created_at` timestamp NOT NULL DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Dumping data for table `users`
--

INSERT INTO `users` (`id`, `full_name`, `student_no`, `program`, `bio`, `contact`, `password_hash`, `student_id_path`, `profile_image_path`, `status`, `is_disabled`, `role`, `created_at`) VALUES
(2, 'CampusMarket Admin', 'admin', 'Administration', NULL, NULL, '$2y$10$YlkoIkSQB4kLRz.dR63sqeb5dnPg/qRRQj7f.JLU.UBgIyP3tMMOu', NULL, NULL, 'approved', 0, 'admin', '2026-11-26 10:48:54'),
(3, 'chan love mirae', '143888', 'BS esme', NULL, 'chanlovemirae@uv.edu.ph', '$2y$10$KYxJcWDD2IWzZke.vLYg1.WL13497s0tb6VIbdqtKEVccWcaXmYE.', '8c6af9b004f4e2e0d76050ffbd266ec5.png', NULL, 'approved', 0, 'student', '2026-11-26 11:07:27'),
(8, 'crislei', '12345', 'BS SME', 'HI', 'crislei@uv.edu.ph', '$2y$10$Q1zZYwae6oGXFpjfWwUedOCotx2KRR5YET0kj9gvaFMZgKrar0q3u', 'cbb4d1934bfc3bc87090af9252221fb7.png', 'd35c5769849f229665040e445c17b05f.png', 'approved', 0, 'student', '2026-11-26 11:55:44'),
(32, 'Mirnica Spiders', '2026-0102', 'BSIT', NULL, 'mirnicaspiders@uv.edu.ph', '$2y$10$yhE6tAlKl3tQmqBwgB.bBO7kcALis2.ANIejr8Dh47jpGxERcd.hy', '7a0cb55324a0e76edf419fe60ec4e613.png', '033a5c00163cc93d11770d4ad340288d.png', 'approved', 0, 'student', '2026-11-28 08:33:14'),
(40, 'Joshua Dosdos', '24020223', 'BSIT', 'Ikaw lang sapat na \r\n🔐🔑💗GERVEN TAMPUS💗🔑🔐', 'joshuabarrera797@gmail.com', '$2y$10$rEwbBltT1vLPdhxb/H3diehP6Pu43Dg.rYdKGQOG2J/TlSMGW0dyO', '33504acece4de00975286508e9964fdf.jpg', NULL, 'approved', 0, 'student', '2026-11-28 11:08:05');

-- --------------------------------------------------------

--
-- Table structure for table `user_reviews`
--

CREATE TABLE `user_reviews` (
  `id` int(10) UNSIGNED NOT NULL,
  `target_user_id` int(10) UNSIGNED NOT NULL,
  `reviewer_id` int(10) UNSIGNED NOT NULL,
  `rating` tinyint(3) UNSIGNED NOT NULL,
  `comment_text` varchar(600) NOT NULL DEFAULT '',
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()
) ;

--
-- Indexes for dumped tables
--

--
-- Indexes for table `admin_actions`
--
ALTER TABLE `admin_actions`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_actions_admin` (`admin_id`);

--
-- Indexes for table `listings`
--
ALTER TABLE `listings`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_listings_status_created` (`status`,`created_at`),
  ADD KEY `idx_listings_seller` (`seller_id`),
  ADD KEY `idx_listings_category` (`category`);

--
-- Indexes for table `listing_extra_images`
--
ALTER TABLE `listing_extra_images`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uq_listing_extra_images_order` (`listing_id`,`sort_order`);

--
-- Indexes for table `listing_reviews`
--
ALTER TABLE `listing_reviews`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uq_listing_reviews_listing_reviewer` (`listing_id`,`reviewer_id`),
  ADD KEY `idx_listing_reviews_reviewer` (`reviewer_id`);

--
-- Indexes for table `password_resets`
--
ALTER TABLE `password_resets`
  ADD PRIMARY KEY (`user_id`),
  ADD UNIQUE KEY `uq_password_resets_token_hash` (`token_hash`),
  ADD KEY `idx_password_resets_expires_at` (`expires_at`);

--
-- Indexes for table `users`
--
ALTER TABLE `users`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uq_users_student_no` (`student_no`),
  ADD KEY `idx_users_status` (`status`);

--
-- Indexes for table `user_reviews`
--
ALTER TABLE `user_reviews`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uq_user_reviews_target_reviewer` (`target_user_id`,`reviewer_id`),
  ADD KEY `idx_user_reviews_reviewer` (`reviewer_id`);

--
-- AUTO_INCREMENT for dumped tables
--

--
-- AUTO_INCREMENT for table `admin_actions`
--
ALTER TABLE `admin_actions`
  MODIFY `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=18;

--
-- AUTO_INCREMENT for table `listings`
--
ALTER TABLE `listings`
  MODIFY `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=19;

--
-- AUTO_INCREMENT for table `listing_extra_images`
--
ALTER TABLE `listing_extra_images`
  MODIFY `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `listing_reviews`
--
ALTER TABLE `listing_reviews`
  MODIFY `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `users`
--
ALTER TABLE `users`
  MODIFY `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=41;

--
-- AUTO_INCREMENT for table `user_reviews`
--
ALTER TABLE `user_reviews`
  MODIFY `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT;

--
-- Constraints for dumped tables
--

--
-- Constraints for table `admin_actions`
--
ALTER TABLE `admin_actions`
  ADD CONSTRAINT `fk_actions_admin` FOREIGN KEY (`admin_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `listings`
--
ALTER TABLE `listings`
  ADD CONSTRAINT `fk_listings_seller` FOREIGN KEY (`seller_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `listing_extra_images`
--
ALTER TABLE `listing_extra_images`
  ADD CONSTRAINT `fk_listing_extra_images_listing` FOREIGN KEY (`listing_id`) REFERENCES `listings` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `listing_reviews`
--
ALTER TABLE `listing_reviews`
  ADD CONSTRAINT `fk_listing_reviews_listing` FOREIGN KEY (`listing_id`) REFERENCES `listings` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `fk_listing_reviews_reviewer` FOREIGN KEY (`reviewer_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `password_resets`
--
ALTER TABLE `password_resets`
  ADD CONSTRAINT `fk_password_resets_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `user_reviews`
--
ALTER TABLE `user_reviews`
  ADD CONSTRAINT `fk_user_reviews_reviewer` FOREIGN KEY (`reviewer_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `fk_user_reviews_target` FOREIGN KEY (`target_user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
