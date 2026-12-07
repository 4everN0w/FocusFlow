-- Run this in a NEW SQL Editor query. Do not delete the original tasks table or its data.
alter table public.tasks add column if not exists updated_at timestamptz not null default now();
alter table public.tasks add column if not exists deleted_at timestamptz null;
create or replace function public.focusflow_set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
drop trigger if exists focusflow_tasks_updated_at on public.tasks;
create trigger focusflow_tasks_updated_at before update on public.tasks
for each row execute function public.focusflow_set_updated_at();
alter table public.tasks replica identity full;
do $$ begin
  begin alter publication supabase_realtime add table public.tasks;
  exception when duplicate_object then null;
  end;
end $$;
