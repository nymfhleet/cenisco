-- Cenisco Unified Schema & 5-Tier RBAC Row-Level Security
create type member_role as enum (
  'professor', 'section_admin', 'subject_beadle', 'group_leader', 'student'
);

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  skill_tags text[] default '{}',
  created_at timestamptz default now()
);

create table semesters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references profiles(id) on delete cascade,
  name text not null,
  start_date date,
  end_date date,
  status text not null default 'active' check (status in ('active', 'archived')),
  archived_at timestamptz,
  created_at timestamptz default now()
);

create table sections (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  join_code text unique not null,
  inbound_email text unique,
  created_by uuid references profiles(id),
  created_at timestamptz default now()
);

create table courses (
  id uuid primary key default gen_random_uuid(),
  semester_id uuid references semesters(id) on delete cascade,
  section_id uuid references sections(id) on delete set null,
  owner_id uuid references profiles(id) on delete cascade,
  code text not null,
  title text not null,
  units numeric(3,1) default 3.0,
  professor_name text,
  accent_color text default '#10b981',
  subject_join_code text unique,
  created_at timestamptz default now()
);

create table enrollments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  section_id uuid references sections(id) on delete cascade,
  course_id uuid references courses(id) on delete cascade,
  role member_role not null default 'student',
  status text not null default 'active' check (status in ('active', 'dropped')),
  created_at timestamptz default now(),
  unique (user_id, section_id, course_id)
);

create table class_sessions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id) on delete cascade,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  start_time time not null,
  end_time time not null,
  modality text not null check (modality in ('onsite', 'online')),
  location_or_url text,
  locked_by_prof boolean default false
);

create table session_overrides (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references class_sessions(id) on delete cascade,
  original_date date not null,
  override_type text not null check (override_type in ('rescheduled', 'cancelled')),
  new_date date,
  new_start_time time,
  new_end_time time,
  new_location_or_url text,
  reason text,
  created_by uuid references profiles(id),
  unique (session_id, original_date)
);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  semester_id uuid references semesters(id) on delete cascade,
  course_id uuid references courses(id) on delete set null,
  owner_id uuid references profiles(id) on delete cascade,
  scope text not null default 'personal' check (scope in ('personal', 'section')),
  title text not null,
  activity_type text not null default 'Assignment',
  due_at timestamptz,
  im_title text,
  im_url text,
  im_notes text,
  source text not null default 'manual' check (source in ('manual', 'ics', 'classroom', 'paste', 'email', 'section')),
  external_uid text,
  locked_by_prof boolean default false,
  created_at timestamptz default now()
);

create table personal_task_states (
  user_id uuid not null references profiles(id) on delete cascade,
  task_id uuid not null references tasks(id) on delete cascade,
  completed boolean default false,
  subtasks jsonb default '[]'::jsonb,
  primary key (user_id, task_id)
);

create table course_grading_configs (
  user_id uuid not null references profiles(id) on delete cascade,
  course_id uuid not null references courses(id) on delete cascade,
  transmutation_base smallint default 0 check (transmutation_base in (0, 50, 60)),
  target_grade numeric(3,2) default 1.50,
  criteria jsonb not null default '[]'::jsonb,
  primary key (user_id, course_id)
);

create table attendance_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  course_id uuid not null references courses(id) on delete cascade,
  session_date date not null,
  status text not null check (status in ('present', 'late', 'excused', 'absent')),
  unique (user_id, course_id, session_date)
);

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  course_id uuid references courses(id) on delete cascade,
  entity_type text not null,
  entity_id uuid not null,
  field text not null,
  before_val text,
  after_val text,
  actor_id uuid references profiles(id),
  actor_role member_role,
  reason text,
  created_at timestamptz default now()
);

create table correction_suggestions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id) on delete cascade,
  entity_type text not null,
  entity_id uuid not null,
  proposed_field text not null,
  proposed_value text not null,
  reason text,
  suggested_by uuid not null references profiles(id),
  status text not null default 'pending' check (status in ('pending', 'approved', 'dismissed')),
  reviewed_by uuid references profiles(id),
  created_at timestamptz default now()
);

create table grouping_runs (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id) on delete cascade,
  task_id uuid references tasks(id) on delete set null,
  title text not null,
  seed integer,
  constraints jsonb not null default '{}'::jsonb,
  groups jsonb not null default '[]'::jsonb,
  allow_prof_oversight boolean default true,
  status text not null default 'published' check (status in ('draft', 'published')),
  created_by uuid references profiles(id),
  created_at timestamptz default now()
);

create table chat_rooms (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id) on delete cascade,
  task_id uuid references tasks(id) on delete set null,
  grouping_run_id uuid references grouping_runs(id) on delete set null,
  room_type text not null check (room_type in ('course_channel', 'group_activity')),
  name text not null,
  leader_id uuid references profiles(id),
  member_ids uuid[] not null default '{}',
  prof_oversight boolean default true,
  created_at timestamptz default now()
);

create table room_subtasks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references chat_rooms(id) on delete cascade,
  title text not null,
  assignee_id uuid references profiles(id),
  due_date date,
  deliverable_url text,
  done boolean default false,
  created_at timestamptz default now()
);

create table chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references chat_rooms(id) on delete cascade,
  sender_id uuid references profiles(id),
  kind text not null default 'text' check (kind in ('text', 'system')),
  body text not null,
  created_at timestamptz default now()
);

create or replace function can_manage_course(p_course_id uuid)
returns boolean language sql security definer set search_path = public as $$
  select exists (
    select 1 from courses c
    left join enrollments e on (
      e.user_id = auth.uid()
      and e.status = 'active'
      and (
        (e.section_id = c.section_id and e.role in ('professor', 'section_admin'))
        or (e.course_id = c.id and e.role in ('professor', 'subject_beadle'))
      )
    )
    where c.id = p_course_id and (c.owner_id = auth.uid() or e.id is not null)
  );
$$;

alter table course_grading_configs enable row level security;
alter table attendance_logs enable row level security;
alter table personal_task_states enable row level security;
alter table tasks enable row level security;
alter table chat_messages enable row level security;

create policy "Grades strictly private" on course_grading_configs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Attendance strictly private" on attendance_logs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Personal task ticks private" on personal_task_states
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Shared task edits require officer role" on tasks
  for update using ((scope = 'personal' and owner_id = auth.uid()) or (scope = 'section' and can_manage_course(course_id)));
create policy "Group chat messages readable only by room members" on chat_messages
  for select using (exists (select 1 from chat_rooms r where r.id = room_id and auth.uid() = any(r.member_ids)));
