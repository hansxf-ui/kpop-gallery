-- Carousel foto: beberapa foto mirip dari satu unggahan jadi SATU item, satu judul,
-- fotonya digeser-geser di lightbox (bukan item satu-satu dengan judul beda-beda).
--
-- Menambah kolom items.photos (array URL foto TAMBAHAN; foto pertama tetap di items.url,
-- jadi item lama 1 foto/video tidak berubah sama sekali). Baris lama mendapat photos kosong '{}'.
-- Pengunjung (anon) boleh MEMBACA photos; mengisinya hanya admin lewat policy insert/update
-- yang sudah ada (diperketat is_admin() oleh migrasi 03).
--
-- Butuh migrasi 04 sudah dijalankan (hak baca anon per kolom). Aman dijalankan ulang.
-- URUTAN: kode dengan tier fallback PUBLIC_COLUMNS boleh deploy sebelum file ini dijalankan;
-- selama kolom belum ada, galeri turun tier dan tampil seperti sebelumnya.

alter table public.items add column if not exists photos text[] not null default '{}';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'items_photos_max' and conrelid = 'public.items'::regclass
  ) then
    alter table public.items
      add constraint items_photos_max
      check (coalesce(array_length(photos, 1), 0) <= 9);
  end if;
end
$$;

grant select (photos) on public.items to anon;

notify pgrst, 'reload schema';

-- Cek: set role anon; select id, url, photos from public.items limit 1; reset role;
