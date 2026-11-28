-- UV CampusMarket — adds the profile "where to reach me" field.
--
-- Paste this whole file into Supabase -> SQL Editor -> New query -> Run.
-- It is safe to run more than once.
--
-- `users.contact` already exists but is filled with the member's sign-in email
-- (which is also their private password-recovery address), so it must not be
-- shown to other members. This column holds the contact details a student
-- chooses to publish on their profile instead.

alter table public.users add column if not exists reach_contact text;

comment on column public.users.reach_contact is
  'Contact details the member publishes on their profile (Messenger, phone, or a public email). Visible to signed-in members.';

-- Mirrors the 150-character limit the Worker enforces, like listings.contact_details.
alter table public.users drop constraint if exists users_reach_contact_length_check;
alter table public.users add constraint users_reach_contact_length_check
  check (reach_contact is null or char_length(reach_contact) <= 150);
