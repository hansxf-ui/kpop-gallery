'use client'
import { useT } from '../../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ytId, imgOpt, creditOf } from '../../lib/supabase'
import { getFavorites, toggleFavorite, FAVS_EVENT } from '../../lib/favorites'
import { itemShareUrl } from '../../lib/galeriUrl'
import { shareOrCopy } from '../../lib/share'
import { downloadBlob } from '../../lib/download'
import { makeWallpaperBlob, makePhotocardBlob } from '../../lib/cardMaker'
import { albumKeysOf, DISPLAY_NAME, altOf, photosOf } from '../../lib/gallery'
import { tagsOf, tagLabel } from '../../lib/gallery'
import { ratioOf, frameStyle, loadedRatio, noteLoaded, PHOTO_BOX_H } from '../../lib/photoFrame'
import Reactions from './Reactions'
import CollectionPicker from './CollectionPicker'
import ReportButton from './ReportButton'
import Icon from './Icon'
import Emoji from './Emoji'

// Bingkai foto MENGIKUTI rasio foto (lib/photoFrame.js): foto mengisi bingkai dari tepi ke tepi
// sampai ke sudut membulatnya, tanpa di-crop. Dulu bingkai tetap 3:4 + object-contain, jadi foto
// 2:3 menyisakan celah gelap kiri-kanan dan foto landscape celah atas-bawah.
// Foto aktif dan tetangga memakai bingkai yang SAMA, dan tiap slot foto setinggi kotak maksimum
// (foto di tengahnya) — saat digeser, bingkai foto berikutnya sudah berukuran akhir dan tombol/teks
// di bawahnya tidak melompat.
// Foto lewat srcSet 640/1000/1600 (endpoint render Supabase), bukan file asli ukuran penuh.
// Bingkainya maks. 380px lebar (76vw di HP), jadi browser memilih sesuai kepadatan layar:
// layar 1× ≈ 640px, HP/laptop 2–3× ≈ 1000px, layar 3× lebar penuh ≈ 1600px.
// Foto aktif dan tetangga memakai srcSet + sizes yang SAMA: saat digeser, foto tetangga yang
// sudah termuat langsung dipakai lagi (dulu tetangga 700px → aktif 1000px = unduh ulang + kedip).
const PHOTO_SIZES = '(min-width: 500px) 380px, 76vw'
const photoSrc = (url) => {
  const srcSet = [640, 1000, 1600].map((w) => `${imgOpt(url, w)} ${w}w`).join(', ')
  // URL non-storage (imgOpt mengembalikan apa adanya) → tanpa srcSet.
  return imgOpt(url, 1000) === url ? { src: url } : { src: imgOpt(url, 1000), srcSet, sizes: PHOTO_SIZES }
}

// Rasio dari width/height database (migrasi 02); kalau belum ada atau foto yang termuat beda >0,1%,
// dipakai ukuran asli foto begitu termuat. Sebelum diketahui: bingkai 3:4 lama + contain (foto utuh).
// `url` boleh beda dari it.url untuk foto ke-2 dst. carousel (migrasi 15) — dimensi database
// hanya milik foto pertama, jadi rasio foto lain diukur dari file-nya sendiri saat termuat.
function PhotoFrame({ it, url = it.url, inert = false }) {
  const [natural, setNatural] = useState(() => loadedRatio(url))
  const known = url === it.url ? ratioOf(it) : null
  const r = natural || known
  function onLoad(e) {
    const got = noteLoaded(url, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight, known)
    if (got && got !== natural) setNatural(got)
  }
  return (
    <span className={`relative block overflow-hidden rounded-2xl bg-white/5 mx-auto ${inert ? 'pointer-events-none' : ''}`} style={frameStyle(r)}>
      <img {...photoSrc(url)} alt={altOf(it)} draggable={false} onLoad={onLoad}
        className="absolute inset-0 h-full w-full object-contain" />
    </span>
  )
}

function Media({ it, videoRef, onEnded, ytTitle }) {
  if (it.type === 'photo') return <PhotoFrame key={it.id} it={it} />
  if (it.type === 'video') return <video ref={videoRef} onEnded={onEnded} src={it.url} controls autoPlay playsInline className="max-h-[max(140px,calc(100dvh-320px))] sm:max-h-[calc(100dvh-280px)] rounded-2xl mx-auto" />
  return <iframe title={ytTitle} src={`https://www.youtube.com/embed/${ytId(it.url)}?autoplay=1`} allow="autoplay; fullscreen" allowFullScreen className="w-full max-h-[calc(100dvh-300px)] aspect-video rounded-2xl mx-auto" />
}

// Media tetangga di rel geser: versi ringan TANPA autoplay — video cuma bingkai pertama,
// YouTube cuma thumbnail — biar gesernya enteng dan tidak ada dua suara bunyi barengan.
// Foto & video diberi BINGKAI TETAP (panel lembut bg-white/5) supaya slotnya selalu punya
// badan yang kelihatan walau medianya belum selesai dimuat — tidak ada ruang kosong pas geser.
function MediaTetangga({ it }) {
  const frame = "relative block aspect-[3/4] w-[76vw] max-w-[380px] overflow-hidden rounded-2xl bg-white/5 mx-auto pointer-events-none"
  if (it.type === 'photo') return <PhotoFrame key={it.id} it={it} inert />
  if (it.type === 'video') return (
    <span className={frame}>
      <video src={it.url + '#t=0.1'} preload="metadata" muted playsInline className="absolute inset-0 h-full w-full object-cover" />
      <span className="absolute inset-0 grid place-items-center text-white drop-shadow-lg" aria-hidden><Icon name="play" fill size={44} /></span>
    </span>
  )
  return (
    <span className="relative block w-full mx-auto rounded-2xl bg-white/5 pointer-events-none">
      {/* maxresdefault tidak tersedia untuk semua video — jatuh ke hqdefault (selalu ada) supaya slot tidak kosong. */}
      <img src={`https://img.youtube.com/vi/${ytId(it.url)}/maxresdefault.jpg`}
        onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = `https://img.youtube.com/vi/${ytId(it.url)}/hqdefault.jpg` }}
        alt={altOf(it)} draggable={false} className="w-full max-h-[calc(100dvh-300px)] aspect-video object-cover rounded-2xl" />
      <span className="absolute inset-0 grid place-items-center text-white drop-shadow-lg" aria-hidden><Icon name="play" fill size={44} /></span>
    </span>
  )
}

export default function Lightbox({ items, index, onIndexChange, onClose, autoplay = false }) {
  const t = useT()
  const [playing, setPlaying] = useState(autoplay)
  const [making, setMaking] = useState(false)
  const [dragX, setDragX] = useState(0)
  const [anim, setAnim] = useState(false)
  const [controlsOn, setControlsOn] = useState(false)
  const [favIds, setFavIds] = useState(() => getFavorites())
  const [shareMsg, setShareMsg] = useState('')
  // Carousel dalam satu item (migrasi 15): foto keberapa yang sedang tampil untuk item aktif.
  const [photoIdx, setPhotoIdx] = useState(0)
  const shareTimer = useRef(null)
  const timer = useRef(null)
  const commitTimer = useRef(null)
  const viewRef = useRef(null)
  const dialogRef = useRef(null)
  const videoRef = useRef(null)
  const startX = useRef(null)
  const activePointer = useRef(null) // pointerId pemilik geseran aktif — jari lain tidak boleh menimpa
  const lastDragEnd = useRef(0) // cap waktu akhir geseran; klik backdrop tepat sesudahnya diabaikan
  const startT = useRef(0)
  const dragXRef = useRef(0)
  const busy = useRef(false)
  const commitRef = useRef(null)
  const live = useRef({})
  const it = items[index]
  const multi = items.length > 1
  // Foto-foto item aktif (1 untuk item biasa, >1 untuk carousel). photoIdx dijaga tetap
  // dalam rentang walau item berganti ke item dengan foto lebih sedikit.
  const itemPhotos = photosOf(it)
  const photoPos = Math.min(photoIdx, Math.max(0, itemPhotos.length - 1))
  const activePhotoUrl = itemPhotos[photoPos] || it?.url
  live.current = { it, index, controlsOn, onIndexChange, items, playing, photoPos, photoCount: itemPhotos.length, setPhotoIdx }

  // Jendela 3 slot di sekitar item aktif: [sebelum, aktif, sesudah] — navigasi melingkar seperti sebelumnya.
  const slots = multi
    ? [
        { it: items[(index - 1 + items.length) % items.length], active: false },
        { it, active: true },
        { it: items[(index + 1) % items.length], active: false },
      ]
    : [{ it, active: true }]

  function setDrag(x, a) {
    dragXRef.current = x
    setDragX(x)
    setAnim(a)
  }

  function lebar() {
    return viewRef.current?.clientWidth || 0
  }

  // Pindah item dengan animasi geser penuh, lalu rel ditata ulang ke tengah.
  function lompat(dir) {
    if (commitRef.current) { commitRef.current(dir); return }
    onIndexChange((index + dir + items.length) % items.length)
  }

  function maju(dir) {
    if (busy.current) return
    // Carousel: geser/panah dulu menghabiskan foto-foto item ini, baru pindah item.
    // Di ujung carousel, geseran berikutnya pindah item seperti biasa (melingkar).
    const n = itemPhotos.length
    if (n > 1) {
      const next = photoPos + dir
      if (next >= 0 && next < n) { setPhotoIdx(next); return }
    }
    lompat(dir)
  }

  // --- Mesin geser: listener nempel di window, BUKAN pointer capture di rel ---
  // Pointer capture di rel me-retarget klik ke rel, bikin tombol di dalamnya (Tutup, ⇄ Geser) tidak bisa diklik.
  useEffect(() => {
    function w() { return viewRef.current?.clientWidth || 0 }
    function commit(dir) {
      const cur = live.current
      // Carousel: geseran di dalam item yang sama hanya mengganti foto, rel tidak berpindah
      // item. Di ujung carousel barulah geseran berikutnya pindah item seperti biasa.
      if (cur.photoCount > 1) {
        const next = cur.photoPos + dir
        if (next >= 0 && next < cur.photoCount) {
          cur.setPhotoIdx(next)
          setDrag(0, true)
          return
        }
      }
      const width = w()
      if (!width) { cur.onIndexChange((cur.index + dir + cur.items.length) % cur.items.length); return }
      busy.current = true
      setDrag(-dir * width, true)
      clearTimeout(commitTimer.current)
      commitTimer.current = setTimeout(() => {
        const c = live.current
        c.onIndexChange((c.index + dir + c.items.length) % c.items.length)
        setDrag(0, false)
        busy.current = false
      }, 310)
    }
    commitRef.current = commit
    function move(e) {
      if (startX.current === null || busy.current) return
      if (e.pointerId !== undefined && e.pointerId !== activePointer.current) return
      const width = w()
      if (!width) return
      const dx = e.clientX - startX.current
      setDrag(Math.max(-width, Math.min(width, dx)), false)
    }
    function up(e) {
      if (startX.current === null) return
      if (e && e.pointerId !== undefined && e.pointerId !== activePointer.current) return
      const dx = dragXRef.current
      const dt = Date.now() - startT.current
      startX.current = null
      activePointer.current = null
      if (Math.abs(dx) > 8) lastDragEnd.current = Date.now()
      if (Math.abs(dx) > 60) { commit(dx < 0 ? 1 : -1); return }
      setDrag(0, true)
      // Ketukan pelan di video YouTube = serahkan permukaan ke kontrol pemutarnya
      const cur = live.current
      if (Math.abs(dx) < 8 && dt < 400 && cur.it && cur.it.type === 'youtube' && !cur.controlsOn) setControlsOn(true)
    }
    function cancel(e) {
      if (startX.current === null) return
      if (e && e.pointerId !== undefined && e.pointerId !== activePointer.current) return
      startX.current = null
      activePointer.current = null
      setDrag(0, true)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
  }, [])

  function onPD(e) {
    if (busy.current || !multi) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (activePointer.current !== null) return // geseran sudah dimiliki satu jari
    // Seretan tidak pernah dimulai dari tombol/tautan — klik mereka harus murni.
    if (e.target && e.target.closest && e.target.closest('button, a')) return
    // Jangan sambar seek bar / kontrol video lokal: tekanan di 48px terbawah elemen
    // <video> adalah wilayah kontrolnya — serahkan ke pemutar, jangan mulai geseran.
    const vid = e.target && e.target.closest && e.target.closest('video')
    if (vid) {
      const r = vid.getBoundingClientRect()
      if (e.clientY > r.bottom - 48) return
    }
    activePointer.current = e.pointerId
    startX.current = e.clientX
    startT.current = Date.now()
  }

  // Ganti item = mode geser lagi (lapisan penangkap geseran di video YouTube dipasang ulang)
  // dan carousel kembali ke foto pertama item itu.
  useEffect(() => { setControlsOn(false); setPhotoIdx(0) }, [index])

  useEffect(() => () => clearTimeout(commitTimer.current), [])

  // Kunci scroll halaman di belakang selama lightbox terbuka (di HP, geser vertikal dulu ikut
  // menggulir grid di belakangnya).
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  // Fokus keyboard: pindah ke lightbox saat dibuka, kembali ke kartu asal saat ditutup.
  // Dulu fokus tertinggal di grid di belakang, jadi Tab berjalan di elemen yang tertutup lightbox.
  useEffect(() => {
    const prev = document.activeElement
    dialogRef.current?.focus({ preventScroll: true })
    return () => { if (prev && typeof prev.focus === 'function' && document.contains(prev)) prev.focus({ preventScroll: true }) }
  }, [])
  // Tab / Shift+Tab berputar di dalam lightbox saja.
  function trapTab(e) {
    if (e.key !== 'Tab' || !dialogRef.current) return
    const els = [...dialogRef.current.querySelectorAll('button:not([disabled]), a[href], iframe, video[controls], textarea, input')]
      .filter((el) => el.offsetParent !== null || el === document.activeElement)
    if (els.length === 0) return
    const first = els[0], last = els[els.length - 1]
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  // Favorit dari dalam lightbox — tetap sinkron dengan grid & nav lewat FAVS_EVENT.
  useEffect(() => {
    const sync = () => setFavIds(getFavorites())
    window.addEventListener(FAVS_EVENT, sync)
    return () => window.removeEventListener(FAVS_EVENT, sync)
  }, [])
  // Link langsung ke item ini (/galeri?item=<id>) — dibuka orang lain langsung di lightbox.
  async function share() {
    const msg = await shareOrCopy(itemShareUrl(window.location.origin, it.id), it.title || it.idol || 'Hearts2Hearts Gallery')
    if (!msg) return
    setShareMsg(t(msg))
    clearTimeout(shareTimer.current)
    shareTimer.current = setTimeout(() => setShareMsg(''), 2200)
  }
  useEffect(() => () => clearTimeout(shareTimer.current), [])

  function toggleFav(e) {
    const was = favIds.includes(it.id)
    setFavIds(toggleFavorite(it.id))
    if (!was) {
      const r = e.currentTarget.getBoundingClientRect()
      window.dispatchEvent(new CustomEvent('h2h:favorite', { detail: { x: r.left + r.width / 2, y: r.top + r.height / 2 } }))
    }
  }

  function flash(msg) {
    setShareMsg(msg)
    clearTimeout(shareTimer.current)
    shareTimer.current = setTimeout(() => setShareMsg(''), 2500)
  }

  async function makeWallpaper() {
    setMaking('wallpaper')
    try {
      downloadBlob(await makeWallpaperBlob(activePhotoUrl), 'wallpaper-h2h.jpg')
    } catch {
      // Gambar dari sumber luar bisa memblokir pengolahan di browser.
      flash(t('Wallpaper gagal dibuat untuk foto ini.'))
    }
    setMaking(false)
  }

  // Photocard (fitur 7): foto + bingkai + nama member + hati ganda, diunduh sebagai PNG.
  async function makePhotocard() {
    setMaking('pc')
    try {
      const keys = albumKeysOf(it)
      const name = keys.length ? keys.map((k) => DISPLAY_NAME[k] || k).join(' & ') : (it.idol || 'Hearts2Hearts')
      const blob = await makePhotocardBlob(activePhotoUrl, { name, sub: it.era || '' })
      downloadBlob(blob, `photocard-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`)
    } catch {
      flash(t('Photocard gagal dibuat untuk foto ini.'))
    }
    setMaking(false)
  }

  // Slideshow: foto & YouTube 4 detik. Video upload diputar sampai selesai (onEnded) — dulu
  // dipotong setelah 4 detik. Kalau video tidak berjalan (autoplay diblokir browser), lanjut
  // setelah 4 detik seperti sebelumnya supaya slideshow tidak macet.
  useEffect(() => {
    if (!playing || (items.length < 2 && itemPhotos.length < 2)) return
    timer.current = setTimeout(() => {
      if (it && it.type === 'video' && videoRef.current && !videoRef.current.paused && !videoRef.current.ended) return
      maju(1)
    }, 4000)
    return () => clearTimeout(timer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, index, items, photoPos])

  useEffect(() => {
    function onKey(e) {
      // Saat mengetik di form laporan / nama koleksi, panah & Escape milik kolom itu — dulu panah
      // memindah foto (isi form hilang) dan Escape menutup lightbox di tengah mengetik.
      const el = e.target
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') maju(1)
      if (e.key === 'ArrowLeft') maju(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, items, onClose, photoPos])

  if (!it) return null
  // Portal ke <body>: di luar <main> (stacking context z-index 1 dan animasi fade-in-nya), supaya
  // lightbox selalu di atas semua elemen halaman dan patokan posisi `fixed`-nya pasti layar.
  return createPortal(
    <div ref={dialogRef} tabIndex={-1} onKeyDown={trapTab}
      role="dialog" aria-modal="true" aria-label={it.title || it.idol || t('Tampilan penuh')}
      onClick={() => { if (Date.now() - lastDragEnd.current < 350) return; onClose() }} className="fixed inset-0 z-50 grid h-dvh grid-cols-[minmax(0,1fr)] content-start justify-items-center overflow-y-auto overflow-x-hidden bg-[#0b1a2c]/95 p-4 outline-none">
      {/* Kolom WAJIB min-w-0 + max-w: tanpa itu lebar kolom ditentukan max-content rel geser
          (3 slot × lebar bingkai ≈ 889px) — lightbox jadi lebih lebar dari layar HP dan bisa
          kegeser menyamping, foto diamnya pun di luar tengah. Terukur pakai Chromium 390px. */}
      {/* Isi lightbox dipasang dari atas dengan jarak TETAP (bukan dipusatkan vertikal). Dulu seluruh isi
          dipusatkan, jadi panjang judul/kredit/tag/tombol tiap item menggeser foto & judul naik-turun
          ±20px saat berpindah item. Jaraknya ≈ posisi lama untuk isi rata-rata (slot foto + ±320px di
          bawahnya); layar pendek → 0 dan isi bisa digulir (dulu bagian atasnya bisa terpotong). */}
      <div onClick={(e) => e.stopPropagation()} className="relative mx-auto flex w-full min-w-0 max-w-[440px] flex-col items-center gap-3"
        style={{ paddingTop: `max(0px, calc((100dvh - ${PHOTO_BOX_H} - 320px) / 2 - 16px))` }}>
        <div ref={viewRef} className="w-full min-w-0 overflow-hidden">
          <div
            className={`flex w-full select-none ${multi ? 'cursor-grab touch-pan-y active:cursor-grabbing' : ''}`}
            /* Minimal setinggi kotak foto: item YouTube (lebih pendek) dipusatkan di dalamnya, jadi judul
               di bawahnya tetap di posisi yang sama dengan item foto. */
            style={{ minHeight: PHOTO_BOX_H, ...(multi ? { transform: `translateX(calc(-100% + ${dragX}px))`, transition: anim ? 'transform 300ms ease' : 'none' } : {}) }}
            onPointerDown={onPD}>
            {slots.map((s, i) => (
              <div key={`${s.it.id}-${s.active ? 'aktif' : 'tepi' + i}`} className="w-full shrink-0 flex items-center justify-center">
                {s.it.type === 'photo' ? (
                  // Slot setinggi kotak maksimum, foto di tengah: tinggi rel sama untuk semua foto.
                  <div className="flex items-center justify-center" style={{ height: PHOTO_BOX_H }}>
                    <div className="relative w-fit">
                      {s.active
                        ? <PhotoFrame key={`${s.it.id}-${photoPos}`} it={s.it} url={activePhotoUrl} />
                        : <MediaTetangga it={s.it} />}
                      {s.active && itemPhotos.length > 1 && (
                        <>
                          <span className="absolute left-2.5 top-2.5 z-10 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-bold tabular-nums text-white shadow backdrop-blur-sm">
                            {photoPos + 1} / {itemPhotos.length}
                          </span>
                          {photoPos > 0 && (
                            <button onClick={() => setPhotoIdx(photoPos - 1)} aria-label={t('Foto sebelumnya')}
                              className="absolute left-2 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-lg font-bold text-white shadow backdrop-blur-sm">‹</button>
                          )}
                          {photoPos < itemPhotos.length - 1 && (
                            <button onClick={() => setPhotoIdx(photoPos + 1)} aria-label={t('Foto berikutnya')}
                              className="absolute right-2 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-lg font-bold text-white shadow backdrop-blur-sm">›</button>
                          )}
                          <span className="absolute bottom-2.5 left-1/2 z-10 flex -translate-x-1/2 gap-1.5" aria-hidden>
                            {itemPhotos.map((u, j) => (
                              <span key={u + j} className={`h-1.5 rounded-full shadow transition-all ${j === photoPos ? 'w-4 bg-white' : 'w-1.5 bg-white/50'}`} />
                            ))}
                          </span>
                        </>
                      )}
                      {s.active && (
                        <button onClick={onClose} aria-label={t('Tutup')} className="absolute right-2.5 top-2.5 z-10 rounded-full bg-plum/70 px-3 py-1.5 text-xs font-bold text-milk shadow-lg backdrop-blur-sm">{t('Tutup')}</button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="relative flex flex-col">
                    {s.active && (
                      <button onClick={onClose} aria-label={t('Tutup')} className="relative z-20 mb-2 self-end rounded-full bg-plum/70 px-3 py-1.5 text-xs font-bold text-milk shadow-lg backdrop-blur-sm">{t('Tutup')}</button>
                    )}
                    {s.active
                      ? <Media it={s.it} ytTitle={t('Video YouTube: {judul}', { judul: s.it.title || s.it.idol || 'Hearts2Hearts' })} videoRef={videoRef} onEnded={() => { if (live.current.playing) maju(1) }} />
                      : <MediaTetangga it={s.it} />}
                    {s.active && s.it.type === 'youtube' && !controlsOn && (
                      <div className="absolute inset-0 z-10" aria-hidden="true" />
                    )}
                    {s.active && s.it.type === 'youtube' && controlsOn && (
                      <button onClick={() => setControlsOn(false)} className="absolute left-2.5 top-2.5 z-20 rounded-full bg-plum/70 px-3 py-1.5 text-xs font-bold text-milk shadow-lg backdrop-blur-sm">⇄ {t('Geser')}</button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
        <div className="w-full min-w-0 text-center px-4">
          <p className="font-bold text-milk break-words">{it.title || it.idol}</p>
          <p className="text-xs text-gold font-bold mt-0.5">{it.idol}{it.group_name ? ` · ${it.group_name}` : ''}</p>
          {creditOf(it) && <p className="text-[11px] text-milk/60 mt-1">{creditOf(it)}</p>}
          {tagsOf(it).length > 0 && <p className="mt-1 text-[11px] font-bold text-lilac">{tagsOf(it).map((k) => `#${tagLabel(k)}`).join('  ')}</p>}
          {multi && <p className="mt-1 text-[11px] font-bold tabular-nums text-milk/50">{index + 1} / {items.length}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {items.length > 1 && (
            <button onClick={() => setPlaying((p) => !p)} className="px-3 py-1.5 rounded-full bg-white/90 text-plum font-bold text-sm">{playing ? <><Icon name="pause" fill size={14} className="mr-1.5" />{t('Jeda')}</> : <><Icon name="play" fill size={14} className="mr-1.5" />{t('Putar semua')}</>}</button>
          )}
          <button onClick={toggleFav} aria-pressed={favIds.includes(it.id)}
            className="px-3 py-1.5 rounded-full bg-white/90 text-plum font-bold text-sm">
            {favIds.includes(it.id) ? <Emoji char="❤" size={16} className="mr-1.5" /> : <Icon name="heart" size={16} className="mr-1.5" />}{favIds.includes(it.id) ? t('Favorit') : t('Favoritkan')}
          </button>
          <CollectionPicker itemId={it.id} />
          <button onClick={share} className="px-3 py-1.5 rounded-full bg-white/90 text-plum font-bold text-sm"><Icon name="share" size={14} className="mr-1.5" />{t('Bagikan')}</button>
          {it.type !== 'youtube' ? (
            <a href={`${activePhotoUrl}?download=${encodeURIComponent(activePhotoUrl.split('/').pop() || 'hearts2hearts')}`} className="px-3 py-1.5 rounded-full bg-gold text-plum font-bold text-sm"><Icon name="download" size={14} className="mr-1.5" />{t('Unduh')}</a>
          ) : (
            <a href={it.url} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded-full bg-gold text-plum font-bold text-sm">{t('Buka di YouTube')}</a>
          )}
          {it.type === 'photo' && (
            <button onClick={makeWallpaper} disabled={!!making} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-lilac text-plum font-bold text-sm disabled:opacity-50">
              <Icon name="image" size={15} />
              {making === 'wallpaper' ? t('Membuat…') : t('Wallpaper HP')}
            </button>
          )}
          {it.type === 'photo' && (
            <button onClick={makePhotocard} disabled={!!making} className="px-3 py-1.5 rounded-full bg-lilac text-plum font-bold text-sm disabled:opacity-50">
              <Icon name="card" size={15} className="mr-1.5" />{making === 'pc' ? t('Membuat…') : t('Photocard')}
            </button>
          )}
        </div>
        {shareMsg && <p role="status" className="text-xs font-bold text-gold">{shareMsg}</p>}
        <Reactions key={it.id} itemId={it.id} />
        <ReportButton itemId={it.id} />
      </div>
    </div>,
    document.body
  )
}
