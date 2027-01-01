// Carousel foto (migrasi 15): photosOf / photoCountOf / storagePathOf di lib/gallery.js.
// Pola sama dengan tests/search.test.mjs: salin lib ke folder sementara dengan impor
// supabase diganti stub, supaya tes jalan tanpa dependensi dan tanpa jaringan.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(join(tmpdir(), 'h2h-carousel-'))
writeFileSync(join(dir, 'supabase.mjs'), "export const ytId = () => 'x'\n")
writeFileSync(join(dir, 'tagSuggest.mjs'), readFileSync(join(root, 'lib/tagSuggest.js'), 'utf8'))
writeFileSync(join(dir, 'gallery.mjs'), readFileSync(join(root, 'lib/gallery.js'), 'utf8').replace("from './supabase'", "from './supabase.mjs'").replace("from './tagSuggest'", "from './tagSuggest.mjs'"))
const { photosOf, photoCountOf, storagePathOf } = await import(pathToFileURL(join(dir, 'gallery.mjs')).href)

test('item foto lama tanpa photos = satu foto', () => {
  assert.deepEqual(photosOf({ type: 'photo', url: 'a.jpg' }), ['a.jpg'])
  assert.deepEqual(photosOf({ type: 'photo', url: 'a.jpg', photos: [] }), ['a.jpg'])
  assert.deepEqual(photosOf({ type: 'photo', url: 'a.jpg', photos: null }), ['a.jpg'])
  assert.equal(photoCountOf({ type: 'photo', url: 'a.jpg' }), 1)
})

test('carousel: foto pertama dari url, sisanya dari photos berurutan', () => {
  const it = { type: 'photo', url: '1.jpg', photos: ['2.jpg', '3.jpg', '4.jpg'] }
  assert.deepEqual(photosOf(it), ['1.jpg', '2.jpg', '3.jpg', '4.jpg'])
  assert.equal(photoCountOf(it), 4)
})

test('photos kotor dibersihkan: kosong, bukan string, dan duplikat url dibuang', () => {
  const it = { type: 'photo', url: '1.jpg', photos: ['', null, 42, '1.jpg', '2.jpg'] }
  assert.deepEqual(photosOf(it), ['1.jpg', '2.jpg'])
})

test('video dan YouTube bukan carousel', () => {
  assert.deepEqual(photosOf({ type: 'video', url: 'v.mp4', photos: ['2.jpg'] }), [])
  assert.deepEqual(photosOf({ type: 'youtube', url: 'https://youtu.be/abcdefghijk', photos: ['2.jpg'] }), [])
  assert.equal(photoCountOf(null), 0)
})

test('storagePathOf mengambil path dari URL publik gallery', () => {
  assert.equal(
    storagePathOf('https://x.supabase.co/storage/v1/object/public/gallery/123-abc-foto.jpg'),
    '123-abc-foto.jpg',
  )
  assert.equal(
    storagePathOf('https://x.supabase.co/storage/v1/object/public/gallery/foto%20satu.jpg?download=1'),
    'foto satu.jpg',
  )
  assert.equal(storagePathOf('https://contoh.com/foto.jpg'), null)
  assert.equal(storagePathOf(null), null)
})
