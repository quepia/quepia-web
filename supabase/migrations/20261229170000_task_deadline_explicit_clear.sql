-- Quitar un vencimiento mandando una sola de las dos columnas no debe recrearlo.
-- Manda la columna que cambió; si cambiaron ambas, `deadline` sigue siendo la canónica.
create or replace function public.sync_sistema_task_deadline_fields()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
begin
  if tg_op = 'UPDATE' then
    if new.deadline is distinct from old.deadline then
      -- `deadline` vaciado: vale también si `due_date` quedó con el valor anterior.
      if new.deadline is null and new.due_date is not distinct from old.due_date then
        new.due_date := null;
      end if;
    elsif new.due_date is distinct from old.due_date then
      new.deadline := null;
    end if;
  end if;

  if new.deadline is null and new.due_date is not null then
    new.deadline := (new.due_date + time '12:00');
  end if;

  if new.deadline is not null then
    new.due_date := new.deadline::date;
  else
    new.due_date := null;
  end if;

  return new;
end;
$function$;
