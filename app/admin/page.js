'use client'
import { useT, useDocTitle } from '../../lib/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { sb, ytId, fetchAllItems, imgOpt } from '../../lib/supabase'
import { compressImage } from '../../lib/compress'
import { rotateImageFile } from '../../lib/rotate'
import { measureFile, measureImage, isMissingColumnError } from '../../lib/imageLoader'
import SiteNav from '../components/SiteNav'
import ConfirmModal from '../components/ConfirmModal'
import { downloadBlob } from '../../lib/download'
import { TAGS, tagLabel, canonIdol, photosOf, storagePathOf } from '../../lib/gallery'
import { suggestTags } from '../../lib/tagSuggest'
import AdminReports from '../components/AdminReports'
import AdminTagSuggest from '../components/AdminTagSuggest'
import AdminItemList from '../components/AdminItemList'
import AdminDupes from '../components/AdminDupes'
import AdminBackup from '../components/AdminBackup'
import { dhashOfBlob, findSimilar, hamming, splitYoutubeDupes, SIMILAR_MAX } from '../../lib/dupes'
import { missingColumnOf } from '../../lib/adminTools'

const box = 'w-full rounded-xl border border-rose/60 dark:border-rose/25 bg-white dark:bg-white/10 dark:text-milk px-3 py-2.5'
const btn = 'rounded-full bg-plum text-milk font-bold px-5 py-2.5 disabled:opacity-50'
let qid = 0

// Pilihan tag konsep/acara (fitur 4). Kolom tags baru ada setelah migrasi 06.
// suggestFrom: teks (judul) untuk saran tag otomatis (fitur 4) — saran tidak tersimpan sebelum admin menekan simpan.
function TagPicker({ value, onChange, suggestFrom = '' }) {
  const t = useT()
  const toggle = (k) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k])
  return (
    <fieldset className="flex flex-wrap items-center gap-2 text-sm">
      <legend className="mb-1 w-full text-xs font-bold text-plum/60 dark:text-milk/60">{t('Tag konsep/acara (opsional)')}</legend>
      {TAGS.map(([k, label]) => (
        <label key={k} className={`cursor-pointer rounded-full border px-3 py-1 font-bold ${value.includes(k) ? 'border-plum bg-plum text-milk' : 'border-rose/50 bg-white dark:bg-white/10 dark:text-milk'}`}>
          <input type="checkbox" className="sr-only" checked={value.includes(k)} onChange={() => toggle(k)} />#{t(label)}
        </label>
      ))}
      {suggestTags(suggestFrom, value).length > 0 && (
        <span className="flex w-full flex-wrap items-center gap-1.5 text-xs">
          <span className="font-bold text-plum/60 dark:text-milk/60">{t('Saran dari judul:')}</span>
          {suggestTags(suggestFrom, value).map((k) => (
            <button key={k} type="button" onClick={() => onChange([...value, k])}
              className="rounded-full border border-dashed border-gold px-2.5 py-0.5 font-bold text-gold">+ #{t(tagLabel(k))}</button>
          ))}
        </span>
      )}
    </fieldset>
  )
}

// Simpan baris; kalau kolom tambahan (width/height/tags/alt_text/phash) belum ada di database,
// buang HANYA kolom itu lalu ulangi — dulu semua kolom tambahan ikut terbuang (mis. migrasi 14
// belum jalan → dimensi & tag juga hilang). Kolom yang tidak terbaca dari pesan error → cara lama.
async function insertItem(row, extra) {
  let payload = { ...row, ...extra }
  for (let i = 0; i <= Object.keys(extra).length; i++) {
    const { error } = await sb.from('items').insert(payload)
    if (!error || !isMissingColumnError(error)) return { error }
    const col = missingColumnOf(error)
    if (!col || !(col in extra) || !(col in payload)) break
    const { [col]: _, ...rest } = payload
    payload = rest
  }
  const { error } = await sb.from('items').insert(row)
  return { error }
}

export default function Admin() {
  const t = useT()
  useDocTitle('Admin')
  const [user, setUser] = useState(undefined)
  // null = belum dicek / fungsi is_admin belum ada (migrasi 03 belum dijalankan) → perilaku lama.
  const [isAdmin, setIsAdmin] = useState(null)
  const [items, setItems] = useState([])
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ idol: '', title: '', group: '', era: '', note: '', yt: '', date: '', tags: [], alt: '' })
  const [queue, setQueue] = useState([]) // {id, file, url, rotation, status}
  // Carousel: semua foto di antrean jadi SATU item satu judul, fotonya digeser-geser.
  const [carousel, setCarousel] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [editing, setEditing] = useState(null) // item id being edited
  const [editVal, setEditVal] = useState({})
  const [pendingDelete, setPendingDelete] = useState(null) // item yang menunggu konfirmasi hapus
  const [announcement, setAnnouncement] = useState('')
  const [announcementEn, setAnnouncementEn] = useState('')
  const [annMsg, setAnnMsg] = useState('')
  const [dimMsg, setDimMsg] = useState('')
  const [dimBusy, setDimBusy] = useState(false)
  const fileInput = useRef(null)

  // Admin memuat semua kolom (termasuk catatan pribadi) — hanya bisa setelah login (migrasi 04).
  const load = () => fetchAllItems({ columns: '*' }).then(setItems).catch(() => setItems([]))
  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null))
    const { data } = sb.auth.onAuthStateChange((_, s) => setUser(s?.user ?? null))
    sb.from('settings').select('key, value').in('key', ['announcement', 'announcement_en']).then(({ data }) => {
      setAnnouncement((data || []).find((r) => r.key === 'announcement')?.value || '')
      setAnnouncementEn((data || []).find((r) => r.key === 'announcement_en')?.value || '')
    })
    return () => data.subscription.unsubscribe()
  }, [])

  // Daftar item dimuat ulang tiap kali status login berubah (dulu hanya sekali saat halaman dibuka,
  // jadi setelah login dari form, daftar bisa kosong sampai halaman dimuat ulang).
  useEffect(() => {
    if (user) load()
    else setItems([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  // Migrasi 03: hanya akun di tabel admins yang boleh mengubah galeri. Akun lain diberi tahu
  // di sini, alih-alih mendapati setiap simpan/hapus gagal tanpa alasan.
  useEffect(() => {
    if (!user) { setIsAdmin(null); return }
    let alive = true
    sb.rpc('is_admin').then(({ data, error }) => { if (alive) setIsAdmin(error ? null : data === true) })
    return () => { alive = false }
  }, [user])

  // Dulu hasil simpan tidak dicek — gagal (mis. bukan admin / koneksi putus) tetap terlihat berhasil.
  async function saveAnnouncement(text, textEn) {
    setAnnouncement(text)
    setAnnMsg(t('Menyimpan…'))
    // announcement_en = versi Inggris opsional (baris baru di tabel settings yang sudah ada, tanpa ubah skema).
    const { error } = await sb.from('settings').upsert([{ key: 'announcement', value: text }, { key: 'announcement_en', value: (textEn || '').trim() }])
    setAnnMsg(error ? t('Gagal menyimpan pengumuman: {pesan}', { pesan: error.message }) : text.trim() ? t('Pengumuman tersimpan ✓') : t('Pengumuman dimatikan ✓'))
  }

  async function login(e) {
    e.preventDefault()
    const d = new FormData(e.target)
    const { error } = await sb.auth.signInWithPassword({ email: d.get('email'), password: d.get('password') })
    setMsg(error ? t('Email atau password salah.') : '')
  }

  function addFiles(fileList) {
    const arr = Array.from(fileList).map((file) => ({ id: qid++, file, url: URL.createObjectURL(file), rotation: 0, status: 'siap' }))
    setQueue((q) => [...q, ...arr])
    // Sidik foto untuk peringatan foto ganda — dihitung di latar, antrean tetap bisa langsung dipakai.
    for (const q of arr) {
      if (!q.file.type.startsWith('image/')) continue
      dhashOfBlob(q.file)
        .then((hash) => setQueue((cur) => cur.map((it) => (it.id === q.id ? { ...it, hash } : it))))
        .catch(() => {})
    }
  }
  function rotateQueued(id) {
    setQueue((q) => q.map((it) => (it.id === id ? { ...it, rotation: (it.rotation + 90) % 360 } : it)))
  }
  function removeQueued(id) {
    setQueue((q) => q.filter((it) => it.id !== id))
  }

  // Peringatan foto ganda per file di antrean: mirip foto di galeri, atau mirip file lain di antrean ini.
  // Mode carousel memang untuk foto yang mirip-mirip, jadi kemiripan ANTAR file antrean tidak
  // diperingatkan; yang mirip foto galeri tetap diperingatkan.
  const queueDupes = useMemo(() => {
    const out = {}
    queue.forEach((q, i) => {
      if (!q.hash) return
      const inGallery = findSimilar(q.hash, items)[0]
      const inQueue = carousel ? null : queue.slice(0, i).find((o) => hamming(o.hash, q.hash) <= SIMILAR_MAX)
      if (inGallery || inQueue) out[q.id] = { inGallery, inQueue }
    })
    return out
  }, [queue, items, carousel])
  const ytCheck = useMemo(() => splitYoutubeDupes(f.yt.split('\n').map((s) => s.trim()).filter(Boolean), items, ytId), [f.yt, items])

  async function add(e) {
    e.preventDefault()
    const ytLinks = f.yt.split('\n').map((s) => s.trim()).filter(Boolean)
    // Link yang sudah ada di galeri (atau ditempel dua kali) dilewati.
    const { fresh: validYt, dupes: ytDupes } = splitYoutubeDupes(ytLinks, items, ytId)
    const idolName = canonIdol(f.idol.trim() || f.group.trim() || 'Hearts2Hearts')
    if (queue.length === 0 && validYt.length === 0) {
      return setMsg(ytDupes.length ? t('Semua link YouTube ini sudah ada di galeri.') : t('Pilih foto/video, atau tempel link YouTube yang valid.'))
    }
    setBusy(true)
    const baseRow = { idol: idolName, group_name: f.group.trim() || null, era: f.era.trim() || null, note: f.note.trim() || null }
    // Tanggal manual (opsional): buat memasukkan foto lama agar urut di kategori terlama.
    // Per item digeser +1 menit supaya urutan dalam batch tetap terjaga.
    // 'Z' wajib: tanpa itu tanggal dibaca tengah malam WAKTU LOKAL (di WITA = sehari
    // sebelumnya 16:00 UTC) sehingga created_at tersimpan 1 hari lebih awal.
    const baseTime = f.date ? new Date(`${f.date}T00:00:00Z`).getTime() : null
    const backdate = (i) => (baseTime ? { created_at: new Date(baseTime + i * 60000).toISOString() } : {})
    const tagExtra = { ...(f.tags.length ? { tags: f.tags } : {}), ...(f.alt.trim() ? { alt_text: f.alt.trim().slice(0, 300) } : {}) }

    if (queue.length === 0) {
      let ok = 0
      for (const link of validYt) {
        setMsg(t('Menyimpan… {ok}/{n}', { ok, n: validYt.length }))
        const { error } = await insertItem({ ...baseRow, title: f.title.trim(), type: 'youtube', url: link, ...backdate(ok) }, tagExtra)
        if (!error) ok++
      }
      setBusy(false)
      if (ok === 0) return setMsg(t('Gagal menyimpan link YouTube.'))
      setF({ ...f, title: '', yt: '' })
      const done = validYt.length > 1 ? t('Selesai: {ok}/{n} link tersimpan ✓', { ok, n: validYt.length }) : t('Tersimpan ✓')
      setMsg(ytDupes.length ? `${done} ${t('{n} link dilewati karena sudah ada.', { n: ytDupes.length })}` : done)
      load()
      return
    }

    // Carousel: semua foto antrean diunggah, lalu disimpan sebagai SATU item.
    // Foto pertama jadi url/path/dimensi/phash item; sisanya masuk kolom photos (migrasi 15).
    // Kalau satu foto gagal diunggah, item tidak disimpan sama sekali (tidak ada carousel pincang).
    if (carousel && queue.length > 1) {
      const fotoSaja = queue.every((q) => q.file.type.startsWith('image/'))
      if (!fotoSaja) {
        setBusy(false)
        return setMsg(t('Carousel hanya untuk foto — buang video dari antrean, atau matikan mode carousel.'))
      }
      if (queue.length > 10) {
        setBusy(false)
        return setMsg(t('Carousel maksimal 10 foto dalam satu item.'))
      }
      const uploaded = []
      try {
        for (const q of queue) {
          setQueue((cur) => cur.map((it) => (it.id === q.id ? { ...it, status: 'memproses' } : it)))
          let file = q.file
          if (q.rotation) file = await rotateImageFile(file, q.rotation)
          file = await compressImage(file)
          const path = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${file.name.replace(/[^\w.-]/g, '_')}`
          const up = await sb.storage.from('gallery').upload(path, file)
          if (up.error) throw up.error
          const url = sb.storage.from('gallery').getPublicUrl(path).data.publicUrl
          uploaded.push({ q, file, path, url })
          setQueue((cur) => cur.map((it) => (it.id === q.id ? { ...it, status: 'selesai ✓' } : it)))
          setMsg(t('Mengunggah… {ok}/{n} selesai', { ok: uploaded.length, n: queue.length }))
        }
        const first = uploaded[0]
        let dims = {}
        try { dims = await measureFile(first.file) } catch { dims = {} }
        try { dims.phash = await dhashOfBlob(first.file) } catch { /* lewati */ }
        const row = {
          ...baseRow, title: (f.title || first.q.file.name.replace(/\.\w+$/, '')).trim(),
          path: first.path, type: 'photo', url: first.url, ...backdate(0),
        }
        const { error } = await insertItem(row, { ...dims, ...tagExtra, photos: uploaded.slice(1).map((u) => u.url) })
        if (error) throw error
        setBusy(false)
        setMsg(t('Selesai: 1 item carousel ({n} foto) tersimpan ✓', { n: uploaded.length }))
        setF({ ...f, title: '' })
        setQueue([])
        if (fileInput.current) fileInput.current.value = ''
        load()
      } catch (err) {
        setBusy(false)
        setMsg(t('Gagal menyimpan carousel — item tidak disimpan. Coba lagi.'))
      }
      return
    }

    let ok = 0
    let seq = 0
    for (const q of queue) {
      setQueue((cur) => cur.map((it) => (it.id === q.id ? { ...it, status: 'memproses' } : it)))
      try {
        let file = q.file
        if (q.rotation && file.type.startsWith('image/')) file = await rotateImageFile(file, q.rotation)
        if (file.type.startsWith('image/')) file = await compressImage(file)
        const path = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${file.name.replace(/[^\w.-]/g, '_')}`
        const up = await sb.storage.from('gallery').upload(path, file)
        if (up.error) throw up.error
        const url = sb.storage.from('gallery').getPublicUrl(path).data.publicUrl
        // Dimensi foto (fitur 4) — dipakai grid supaya ruang tiap foto sudah pas sebelum dimuat.
        let dims = {}
        if (file.type.startsWith('image/')) { try { dims = await measureFile(file) } catch { dims = {} } }
        // Sidik foto (migrasi 14) dari file yang benar-benar disimpan (sudah diputar & dikompres).
        if (file.type.startsWith('image/')) { try { dims.phash = await dhashOfBlob(file) } catch { /* lewati */ } }
        // Judul dari nama file boleh diawali "NAMA IDOL | " untuk idol per foto.
        let rowIdol = idolName
        let rowTitle = (f.title || q.file.name.replace(/\.\w+$/, '')).trim()
        if (!f.title && rowTitle.includes(' | ')) {
          const cut = rowTitle.indexOf(' | ')
          rowIdol = canonIdol(rowTitle.slice(0, cut).trim()) || idolName
          rowTitle = rowTitle.slice(cut + 3).trim()
        }
        const row = {
          ...baseRow, idol: rowIdol, title: rowTitle,
          path, type: file.type.startsWith('video') ? 'video' : 'photo', url, ...backdate(seq++),
        }
        // Kolom width/height/tags/phash belum ada (migrasi 02/06/14 belum dijalankan) -> simpan tanpa kolom itu.
        const { error } = await insertItem(row, { ...dims, ...tagExtra })
        if (error) throw error
        ok++
        setQueue((cur) => cur.map((it) => (it.id === q.id ? { ...it, status: 'selesai ✓' } : it)))
      } catch (err) {
        setQueue((cur) => cur.map((it) => (it.id === q.id ? { ...it, status: 'gagal' } : it)))
      }
      setMsg(t('Mengunggah… {ok}/{n} selesai', { ok, n: queue.length }))
    }
    setBusy(false)
    setMsg(t('Selesai: {ok}/{n} item tersimpan ✓', { ok, n: queue.length }))
    setF({ ...f, title: '' })
    setQueue([])
    if (fileInput.current) fileInput.current.value = ''
    load()
  }

  async function del(it) {
    // Hapus baris DB DULU dan cek errornya: bila gagal, item utuh (jangan tinggalkan
    // item publik bergambar mati gara-gara file storage sudah terhapus duluan).
    // .select() = baris yang benar-benar terhapus. Kalau RLS menolak, Supabase TIDAK mengembalikan
    // error (hanya 0 baris) — dulu dianggap berhasil, lalu file storage-nya ikut dihapus.
    const { data: gone, error } = await sb.from('items').delete().eq('id', it.id).select('id')
    if (error || !gone || gone.length === 0) {
      setPendingDelete(null)
      setMsg(t('Gagal menghapus item dari database — item TIDAK dihapus. Coba lagi.'))
      return
    }
    // Semua file item ini: foto pertama (path) + foto carousel berikutnya (dari URL photos).
    const paths = [...new Set([it.path, ...photosOf(it).map(storagePathOf)].filter(Boolean))]
    if (paths.length) {
      const { error: stErr } = await sb.storage.from('gallery').remove(paths)
      if (stErr) setMsg(t('Item terhapus, tapi file gambarnya gagal dibersihkan dari storage.'))
    }
    setPendingDelete(null)
    load()
  }

  // Buka form ubah lalu gulir ke barisnya di daftar (dipakai antrean laporan & foto ganda).
  function editAndScroll(it) {
    startEdit(it)
    setTimeout(() => document.getElementById(`item-${it.id}`)?.scrollIntoView({ block: 'center' }), 50)
  }

  function startEdit(it) {
    setEditing(it.id)
    setEditVal({ idol: it.idol, title: it.title || '', group: it.group_name || '', era: it.era || '', note: it.note || '', date: it.created_at ? String(it.created_at).slice(0, 10) : '', tags: Array.isArray(it.tags) ? it.tags : [], alt: it.alt_text || '' })
  }
  async function saveEdit(id) {
    const payload = {
      idol: canonIdol(editVal.idol.trim() || editVal.group.trim() || 'Hearts2Hearts'), title: editVal.title.trim() || null,
      group_name: editVal.group.trim() || null, era: editVal.era.trim() || null, note: editVal.note.trim() || null,
    }
    // Tanggal tayang bisa dibetulkan dari form Ubah: ganti bagian tanggal created_at,
    // jam-menit-detik asli dipertahankan supaya urutan item dalam satu hari tidak berubah.
    const ds = (editVal.date || '').trim()
    if (ds) {
      const m = ds.match(/^(\d{4})-(\d{2})-(\d{2})$/)
      const chk = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null
      if (!chk || chk.getUTCFullYear() !== +m[1] || chk.getUTCMonth() !== +m[2] - 1 || chk.getUTCDate() !== +m[3]) {
        return setMsg(t('Tanggal tidak valid — pakai format YYYY-MM-DD, mis. 2026-10-21.'))
      }
      const it = items.find((x) => x.id === id)
      const orig = it?.created_at ? new Date(it.created_at) : null
      if (orig && ds !== orig.toISOString().slice(0, 10)) {
        payload.created_at = `${ds}T${orig.toISOString().slice(11, 19)}.000Z`
      }
    }
    payload.tags = editVal.tags || []
    payload.alt_text = (editVal.alt || '').trim().slice(0, 300) || null
    let { data: saved, error } = await sb.from('items').update(payload).eq('id', id).select('id')
    if (error && isMissingColumnError(error)) { // migrasi 06/13 belum jalan -> simpan tanpa tags/alt_text
      delete payload.tags
      delete payload.alt_text
      ;({ data: saved, error } = await sb.from('items').update(payload).eq('id', id).select('id'))
    }
    // 0 baris tanpa error = ditolak RLS (bukan admin / sesi habis) — jangan tutup form seolah tersimpan.
    if (!error && (!saved || saved.length === 0)) return setMsg(t('Perubahan tidak tersimpan — akun ini tidak punya izin, atau sesi sudah habis. Masuk ulang lalu coba lagi.'))
    if (error) return setMsg(t('Gagal menyimpan perubahan: {pesan}', { pesan: error.message }))
    setEditing(null); load()
  }

  // Isi dimensi foto lama (fitur 4). Diukur dari versi 600px — yang dipakai hanya rasionya.
  // Aman diulang: hanya foto yang width/height-nya masih kosong.
  async function backfillDimensions() {
    const todo = items.filter((it) => it.type === 'photo' && !(it.width > 0 && it.height > 0))
    if (todo.length === 0) return setDimMsg(t('Semua foto sudah punya dimensi ✓'))
    setDimBusy(true)
    let ok = 0, gagal = 0
    for (const it of todo) {
      try {
        const d = await measureImage(imgOpt(it.url, 600))
        const { error } = await sb.from('items').update({ width: d.width, height: d.height }).eq('id', it.id)
        if (error) {
          if (isMissingColumnError(error)) { setDimBusy(false); return setDimMsg(t('Kolom width/height belum ada — jalankan dulu supabase/migrations/20261110_02_item_dimensions.sql.')) }
          gagal++
        } else ok++
      } catch { gagal++ }
      setDimMsg(t('Mengukur… {ok}/{n}', { ok: ok + gagal, n: todo.length }))
    }
    setDimBusy(false)
    setDimMsg(gagal ? t('Selesai: {ok} foto diukur, {gagal} gagal ✓', { ok, gagal }) : t('Selesai: {ok} foto diukur ✓', { ok }))
    load()
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' })
    downloadBlob(blob, `hearts2hearts-gallery-backup-${new Date().toISOString().slice(0, 10)}.json`)
  }

  const stats = Object.entries(
    items.reduce((acc, it) => { acc[it.idol] = (acc[it.idol] || 0) + 1; return acc }, {})
  ).sort((a, b) => b[1] - a[1])
  const maxCount = stats[0]?.[1] || 1

  // Form ubah satu item — dirender di dalam daftar (AdminItemList) pada baris yang sedang diubah.
  const renderEditor = (it) => (
    <div className="space-y-2">
      <input value={editVal.idol} onChange={(e) => setEditVal({ ...editVal, idol: e.target.value })} placeholder={t('Idol (opsional)')} className={box} />
      <input value={editVal.title} onChange={(e) => setEditVal({ ...editVal, title: e.target.value })} placeholder={t('Judul')} className={box} />
      <div className="grid grid-cols-2 gap-2">
        <input value={editVal.group} onChange={(e) => setEditVal({ ...editVal, group: e.target.value })} placeholder={t('Grup')} className={box} />
        <input value={editVal.era} onChange={(e) => setEditVal({ ...editVal, era: e.target.value })} placeholder="Era" className={box} />
      </div>
      <input value={editVal.note} onChange={(e) => setEditVal({ ...editVal, note: e.target.value })} placeholder={t('Catatan pribadi')} className={box} />
      <TagPicker value={editVal.tags || []} onChange={(tags) => setEditVal({ ...editVal, tags })} suggestFrom={editVal.title} />
      <input value={editVal.alt || ''} maxLength={300} onChange={(e) => setEditVal({ ...editVal, alt: e.target.value })}
        placeholder={t('Teks alternatif (opsional) — gambarkan isi foto, mis. "Carmen tersenyum, kemeja putih, latar biru"')} aria-label={t('Teks alternatif')} className={box} />
      <label className="block text-xs font-bold text-plum/60 dark:text-milk/60">
        {t('Tanggal tayang (format YYYY-MM-DD — ubah buat membetulkan tanggal)')}
        <input value={editVal.date} onChange={(e) => setEditVal({ ...editVal, date: e.target.value })} placeholder="2026-10-21" inputMode="numeric" className={`${box} mt-1`} />
      </label>
      <div className="flex gap-2">
        <button onClick={() => saveEdit(it.id)} className="rounded-full bg-plum text-milk font-bold px-4 py-1.5 text-sm">{t('Simpan')}</button>
        <button onClick={() => setEditing(null)} className="rounded-full bg-white dark:bg-white/10 border border-rose/40 px-4 py-1.5 text-sm font-bold">{t('Batal')}</button>
      </div>
    </div>
  )

  if (user === undefined) return <main className="mx-auto max-w-3xl px-4 py-24 text-center font-bold text-plum/60 dark:text-milk/60">{t('Memuat sesi admin…')}</main>
  return (
    <main className="mx-auto max-w-2xl px-4 pt-16 pb-10 page-fade-in">
      <SiteNav className="mb-8" />
      <h1 className="font-display text-4xl mb-6 text-plum dark:text-milk">{t('Admin ✦')}</h1>
      {user && isAdmin === false ? (
        <div className="rounded-3xl border border-rose/40 bg-white/70 p-5 text-center dark:border-rose/20 dark:bg-white/5">
          <p className="font-bold text-plum dark:text-milk">{t('Akun ini bukan admin galeri.')}</p>
          <p className="mt-1 text-sm text-plum/60 dark:text-milk/60">{t('Perubahan hanya bisa dilakukan oleh akun yang terdaftar sebagai admin.')}</p>
          <button onClick={() => sb.auth.signOut()} className={`${btn} mt-4`}>{t('Keluar')}</button>
        </div>
      ) : !user ? (
        <form onSubmit={login} className="space-y-3">
          <input name="email" type="email" placeholder="Email" aria-label="Email" autoComplete="username" required className={box} />
          <input name="password" type="password" placeholder={t('Password')} aria-label={t('Password')} autoComplete="current-password" required className={box} />
          <button className={btn}>{t('Masuk')}</button>
        </form>
      ) : (
        <>
          <form onSubmit={add} className="space-y-3 rounded-3xl bg-white/70 dark:bg-white/5 p-5 border border-rose/40 dark:border-rose/20">
            <input placeholder={t('Nama idol (opsional, mis. CARMEN)')} value={f.idol} onChange={(e) => setF({ ...f, idol: e.target.value })} className={box} />
            <input placeholder={t('Judul (opsional, dipakai untuk semua file di batch ini)')} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={box} />
            <div className="grid grid-cols-2 gap-3">
              <input placeholder={t('Grup (opsional)')} value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} className={box} />
              <input placeholder={t('Era (opsional, mis. Focus)')} value={f.era} onChange={(e) => setF({ ...f, era: e.target.value })} className={box} />
            </div>
            <input placeholder={t('Catatan pribadi (opsional, cuma kamu yang lihat)')} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} className={box} />
            <TagPicker value={f.tags} onChange={(tags) => setF({ ...f, tags })} suggestFrom={f.title} />
            {/* Fitur 14: kosong = judul dipakai sebagai teks alternatif seperti sebelumnya. */}
            <input placeholder={t('Teks alternatif (opsional) — gambarkan isi foto, mis. "Carmen tersenyum, kemeja putih, latar biru"')}
              value={f.alt} maxLength={300} onChange={(e) => setF({ ...f, alt: e.target.value })} aria-label={t('Teks alternatif')} className={box} />
            <label className="block text-xs font-bold text-plum/60 dark:text-milk/60">
              {t('Tanggal tayang (opsional — isi buat foto lama supaya masuk kategori terlama)')}
              <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} className={`${box} mt-1`} />
            </label>

            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files) }}
              onClick={() => fileInput.current?.click()}
              className={`rounded-xl border-2 border-dashed px-4 py-6 text-center cursor-pointer text-sm font-bold transition ${dragOver ? 'border-gold bg-gold/10' : 'border-rose/50 dark:border-rose/25 text-plum/60 dark:text-milk/60'}`}>
              📸 {t('Seret & lepas foto/video di sini, atau ketuk untuk memilih (boleh banyak sekaligus)')}
              <input ref={fileInput} type="file" accept="image/*,video/*" multiple onChange={(e) => addFiles(e.target.files)} className="hidden" />
              <div className="mt-3">
                <button type="button" onClick={(e) => { e.stopPropagation(); fileInput.current?.click() }} className="rounded-full bg-plum text-milk text-xs font-bold px-4 py-2">
                  📁 Pilih file
                </button>
              </div>
            </div>

            {queue.length > 1 && (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rose/40 bg-white px-3 py-2.5 text-sm dark:border-rose/25 dark:bg-white/10">
                <input type="checkbox" checked={carousel} onChange={(e) => setCarousel(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#5b2a4a]" />
                <span>
                  <span className="font-bold dark:text-milk">{t('Jadikan satu item carousel')}</span>
                  <span className="block text-xs text-plum/60 dark:text-milk/60">
                    {t('Semua foto di antrean jadi satu item satu judul, fotonya bisa digeser-geser. Buat foto yang mirip-mirip dari satu unggahan.')}
                  </span>
                </span>
              </label>
            )}
            {Object.keys(queueDupes).length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gold/60 bg-gold/10 px-3 py-2 text-xs font-bold text-plum dark:text-milk" role="status">
                <span>⚠ {t('{n} file mirip foto yang sudah ada — periksa dulu sebelum diunggah.', { n: Object.keys(queueDupes).length })}</span>
                <button type="button" onClick={() => setQueue((cur) => cur.filter((q) => !queueDupes[q.id]))} disabled={busy}
                  className="rounded-full bg-plum px-3 py-1 text-milk disabled:opacity-50 dark:bg-gold dark:text-plum">{t('Buang yang mirip dari antrean')}</button>
              </div>
            )}
            {queue.length > 0 && (
              <ul className="space-y-2">
                {queue.map((q) => (
                  <li key={q.id} className="rounded-xl bg-white dark:bg-white/10 p-2">
                    <div className="flex items-center gap-3">
                      {q.file.type.startsWith('image/')
                        ? <img src={q.url} style={{ transform: `rotate(${q.rotation}deg)` }} className="h-14 w-14 object-cover rounded-lg transition-transform" />
                        : <video src={q.url} className="h-14 w-14 object-cover rounded-lg" muted />}
                      <span className="flex-1 truncate text-xs dark:text-milk">{q.file.name}</span>
                      <span className="text-xs font-bold text-gold shrink-0">{q.status}</span>
                      {q.file.type.startsWith('image/') && (
                        <button type="button" onClick={() => rotateQueued(q.id)} className="text-sm shrink-0" aria-label={t('Putar 90°')}>↻</button>
                      )}
                      <button type="button" onClick={() => removeQueued(q.id)} className="text-sm text-rose font-bold shrink-0" aria-label={t('Hapus dari antrean')}>✕</button>
                    </div>
                    {queueDupes[q.id]?.inGallery && (
                      <p className="mt-2 flex items-center gap-2 text-xs font-bold text-gold">
                        <img src={imgOpt(queueDupes[q.id].inGallery.item.url, 120)} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" />
                        <span className="min-w-0">
                          ⚠ {queueDupes[q.id].inGallery.dist === 0 ? t('Hampir pasti sudah ada di galeri:') : t('Mirip foto di galeri (beda {n}/64):', { n: queueDupes[q.id].inGallery.dist })}
                          <span className="block truncate font-normal text-plum/70 dark:text-milk/70">
                            {queueDupes[q.id].inGallery.item.idol} · {queueDupes[q.id].inGallery.item.title || t('tanpa judul')} · {String(queueDupes[q.id].inGallery.item.created_at || '').slice(0, 10)}
                          </span>
                        </span>
                      </p>
                    )}
                    {!queueDupes[q.id]?.inGallery && queueDupes[q.id]?.inQueue && (
                      <p className="mt-2 text-xs font-bold text-gold">⚠ {t('Mirip file lain di antrean ini: {nama}', { nama: queueDupes[q.id].inQueue.file.name })}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <p className="text-center text-sm text-plum/60 dark:text-milk/60">{t('atau, kalau tanpa file di atas — tempel link YouTube (boleh banyak, satu per baris)')}</p>
            <textarea placeholder={'https://youtu.be/...\nhttps://youtu.be/...'} value={f.yt}
              onChange={(e) => setF({ ...f, yt: e.target.value })} rows={3} className={box} />
            {ytCheck.dupes.length > 0 && (
              <p className="text-xs font-bold text-gold" role="status">⚠ {t('{n} link sudah ada di galeri (atau ditempel dua kali) dan akan dilewati.', { n: ytCheck.dupes.length })}</p>
            )}
            <button disabled={busy} className={btn}>
              {carousel && queue.length > 1 ? t('Tambah 1 item carousel ({n} foto)', { n: queue.length }) : queue.length > 1 ? t('Tambah {n} item ke galeri', { n: queue.length }) : f.yt.trim().includes('\n') || (f.yt.match(/youtu/g) || []).length > 1 ? t('Tambah semua link YouTube') : t('Tambah ke galeri')}
            </button>
            <button type="button" onClick={() => sb.auth.signOut()} className="ml-3 text-sm underline dark:text-milk">{t('Keluar')}</button>
          </form>
          {msg && <p className="mt-3 font-bold dark:text-milk" role="status">{msg}</p>}

          <AdminTagSuggest items={items} onSaved={load} />

          <AdminReports items={items} onEdit={editAndScroll} />

          <div className="mt-10 rounded-3xl bg-white/70 dark:bg-white/5 p-5 border border-rose/40 dark:border-rose/20">
            <h2 className="font-display text-2xl text-plum dark:text-milk mb-3">📣 {t('Pengumuman comeback')}</h2>
            <p className="text-xs text-plum/50 dark:text-milk/50 mb-2">{t('Muncul sebagai banner di atas beranda. Kosongkan lalu simpan untuk mematikannya.')}</p>
            <div className="flex gap-2">
              <input value={announcement} onChange={(e) => setAnnouncement(e.target.value)} aria-label={t('Teks pengumuman')} placeholder={t('mis. Comeback baru: Lemon Tang! 🍋')} className={box} />
              <button onClick={() => saveAnnouncement(announcement, announcementEn)} className="rounded-full bg-gold text-plum font-bold px-4 shrink-0 text-sm">{t('Simpan')}</button>
            </div>
            <input value={announcementEn} onChange={(e) => setAnnouncementEn(e.target.value)} aria-label={t('Teks pengumuman bahasa Inggris (opsional)')}
              placeholder={t('Versi bahasa Inggris (opsional), mis. New comeback: Lemon Tang! 🍋')} className={`${box} mt-2`} />
            <p className="mt-1 text-xs text-plum/50 dark:text-milk/50">{t('Kalau dikosongkan, pengunjung yang memilih EN tetap melihat teks Indonesia.')}</p>
            {annMsg && <p className="mt-2 text-sm font-bold dark:text-milk" role="status">{annMsg}</p>}
          </div>

          <div className="mt-10 rounded-3xl bg-white/70 dark:bg-white/5 p-5 border border-rose/40 dark:border-rose/20">
            <h2 className="font-display text-2xl text-plum dark:text-milk mb-3">📐 {t('Dimensi foto')}</h2>
            <p className="text-xs text-plum/50 dark:text-milk/50 mb-3">
              {t('Foto yang dimensinya tercatat tampil tanpa lompatan layout di galeri. Upload baru tercatat otomatis; tombol ini mengukur foto lama yang belum. Perlu migrasi')} <code>20261110_02_item_dimensions.sql</code>.
            </p>
            <button onClick={backfillDimensions} disabled={dimBusy} className="rounded-full bg-gold text-plum font-bold px-4 py-2 text-sm disabled:opacity-50">
              {dimBusy ? t('Mengukur…') : t('Ukur dimensi foto lama ({n})', { n: items.filter((it) => it.type === 'photo' && !(it.width > 0 && it.height > 0)).length })}
            </button>
            {dimMsg && <p className="mt-2 text-sm font-bold dark:text-milk" role="status">{dimMsg}</p>}
          </div>

          <AdminDupes items={items} onChanged={load} onEdit={editAndScroll} onDelete={setPendingDelete} />

          <AdminBackup items={items} onChanged={load} />

          {stats.length > 0 && (
            <div className="mt-10">
              <h2 className="font-display text-2xl text-plum dark:text-milk mb-3">{t('Statistik koleksi')}</h2>
              <ul className="space-y-1.5">
                {stats.map(([n, c]) => (
                  <li key={n} className="flex items-center gap-2 text-sm">
                    <span className="w-24 shrink-0 truncate font-bold dark:text-milk">{n}</span>
                    <span className="flex-1 h-4 rounded-full bg-rose/15 dark:bg-white/10 overflow-hidden">
                      <span className="block h-full bg-gold rounded-full" style={{ width: `${(c / maxCount) * 100}%` }} />
                    </span>
                    <span className="w-8 text-right text-plum/60 dark:text-milk/60">{c}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <AdminItemList
            items={items}
            editing={editing}
            renderEditor={renderEditor}
            onEdit={startEdit}
            onDelete={setPendingDelete}
            onChanged={load}
            headerExtra={<button onClick={exportData} className="text-sm font-bold text-gold underline underline-offset-4">⬇ {t('Ekspor backup (.json)')}</button>}
          />
        </>
      )}
      {!user && msg && <p className="mt-3 font-bold dark:text-milk" role="status">{msg}</p>}
      <ConfirmModal
        open={!!pendingDelete}
        title={t('Hapus item ini?')}
        message={pendingDelete ? `${pendingDelete.idol}${pendingDelete.title ? ` · ${pendingDelete.title}` : ''}` : ''}
        confirmLabel={t('Ya, hapus')}
        onConfirm={() => del(pendingDelete)}
        onCancel={() => setPendingDelete(null)}
      />
    </main>
  )
}
