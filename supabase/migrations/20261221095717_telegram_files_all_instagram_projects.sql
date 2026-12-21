-- Only new transitions to sent. Never enqueue historical notices.
drop trigger queue_telegram_publication_files on public.sistema_publication_telegram_notices;
create trigger queue_telegram_publication_files after update of status on public.sistema_publication_telegram_notices
for each row when (new.status='sent' and old.status is distinct from 'sent'
  and new.platform='instagram')
execute function private.queue_telegram_publication_files();
