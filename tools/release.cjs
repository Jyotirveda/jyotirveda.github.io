// Run from the project root after node compiler/wasm.cjs.
// Requires Node 22+ and esbuild 0.25.12 in PATH. No build tools ship to the site.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const read = path => fs.readFileSync(path, 'utf8')
const app = 'build/release/astro-kalachakra/'
fs.rmSync('build/release', { recursive: true, force: true })
fs.mkdirSync(app, { recursive: true })
const emit = (file, data) => fs.writeFileSync(app + file, data)
const ui = read('web/personal.js')

// Use the same normalization and alias definitions as the editable UI.
const keys = ui.match(/const clean = [\s\S]+?(?=function search\(\))/)
assert(keys && keys[0].includes('const aliases ='))
fs.writeFileSync('build/keys.cjs', keys[0] + '\nmodule.exports = {clean, aliases}\n')
const { clean, aliases } = require('../build/keys.cjs')

// A collision only adds candidates. The original search predicate still
// compares the full name and stops after twelve matches, in source order.
function bucket(s) {
  return ((s.charCodeAt(0) * 131) ^ s.charCodeAt(1)) & 4095
}

// VAP1: little-endian bucket offsets, a small country/time-zone dictionary,
// then row runs. Preserve both coordinates as IEEE 754 binary64.
function openIndex(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const offset = i => view.getUint32(4 + i * 4, true)
  if (view.getUint32(0) !== 0x56415031 || offset(4096) !== bytes.length)
    throw Error('Invalid city catalog')
  const decode = new TextDecoder('utf-8', { fatal: true })
  const labels = JSON.parse(decode.decode(bytes.subarray(4 + 4097 * 4, offset(0))))
  return function* rows(id) {
    const end = offset(id + 1)
    for (let p = offset(id); p < end;) {
      const next = p + 20 + view.getUint16(p, true)
      if (next > end) throw Error('Invalid city record')
      const [country, zone] = labels[view.getUint16(p + 2, true)]
      yield [decode.decode(bytes.subarray(p + 20, next)), country,
        view.getFloat64(p + 4, true), view.getFloat64(p + 12, true), zone]
      p = next
    }
  }
}

function compileCities() {
  const rows = JSON.parse(read('web/cities.json'))
  assert(rows.length)
  const groups = Array.from({ length: 4096 }, () => [])
  const labels = new Map()
  const related = new Map()
  for (const [a,b] of Object.entries(aliases)) {
    for (const [from,to] of [[a,b],[b,a]]) {
      if (!related.has(from)) related.set(from, [])
      related.get(from).push(to)
    }
  }
  let size = 0
  for (const row of rows) {
    const [name, country, lat, lon, zone] = row
    assert(row.length === 5 && Number.isFinite(lat) && Number.isFinite(lon))
    const label = JSON.stringify([country, zone])
    if (!labels.has(label)) labels.set(label, labels.size)
    const key = clean(name)
    const ids = new Set([key, ...(related.get(key) || [])].map(bucket))
    for (const id of ids) groups[id].push(row)
    size += ids.size * (20 + Buffer.byteLength(name))
  }
  const dictionary = Buffer.from('[' + [...labels.keys()].join(',') + ']')
  let cursor = 4 + 4097 * 4
  const bytes = Buffer.alloc(cursor + dictionary.length + size)
  bytes.write('VAP1')
  cursor += dictionary.copy(bytes, cursor)
  for (const [i, group] of groups.entries()) {
    bytes.writeUInt32LE(cursor, 4 + i * 4)
    for (const [name, country, lat, lon, zone] of group) {
      bytes.writeUInt16LE(Buffer.byteLength(name), cursor)
      bytes.writeUInt16LE(labels.get(JSON.stringify([country, zone])), cursor + 2)
      bytes.writeDoubleLE(lat, cursor + 4)
      bytes.writeDoubleLE(lon, cursor + 12)
      cursor += 20
      cursor += bytes.write(name, cursor)
    }
  }
  bytes.writeUInt32LE(cursor, 4 + 4096 * 4)
  assert.equal(cursor, bytes.length)
  const run = openIndex(bytes)
  for (const [id, group] of groups.entries()) assert.deepEqual([...run(id)], group)
  console.log(rows.length, 'cities verified,', bytes.length, 'bytes')
  emit('cities.bin', bytes)
}
compileCities()

function compile(input, loader) {
  const args = ['--loader=' + loader, '--minify', '--charset=utf8', '--target=es2020']
  if (loader === 'js') args.push('--bundle', '--format=iife', '--platform=browser')
  return execFileSync('esbuild', args, { input, encoding: 'utf8' }).trim()
}

// Keep the initial document independent of the calculator and its data.
const home = read('home.html')
  .replace(/<style>([\s\S]*?)<\/style>/, (_, css) => '<style>' + compile(css, 'css') + '</style>')
  .replace(/<script>([\s\S]*?)<\/script>/, (_, js) => '<script>' + compile(js, 'js') + '</script>')
fs.writeFileSync('build/release/index.html', home)
fs.writeFileSync('build/release/.nojekyll', '')
for (const file of ['web/credits.txt', 'generated/kala.wasm'])
  fs.copyFileSync(file, app + file.split('/').pop())

const icons = Object.fromEntries(fs.readdirSync('web/icons').map(file => {
  assert(/^[a-z-]+\.svg$/.test(file))
  return [file.slice(0, -4), 'data:image/svg+xml;base64,' +
    fs.readFileSync('web/icons/' + file).toString('base64')]
}))
const icon = (_, name) => {
  assert(Object.hasOwn(icons, name), name)
  return icons[name]
}
const paths = /icons\/([a-z-]+)\.svg/g
const css = compile(['chart', 'personal'].map(name =>
  read('web/' + name + '.css')).join('\n').replace(paths, icon), 'css')
let html = read('web/index.html').replace(paths, icon)
const scripts = [...html.matchAll(/<script src="([\w-]+\.js)"><\/script>/g)].map(m => m[1])
assert.deepEqual(scripts, ['local.js','chart.js','ayanamsa.js','predictions.js','forecast.js','personal.js'])

async function loadCities() {
  const res = await fetch('cities.bin')
  if (!res.ok) throw Error('City catalog unavailable')
  return openIndex(new Uint8Array(await res.arrayBuffer()))
}
const entry = [
  "import {createKhagola} from './khagola.mjs'",
  'const icons = ' + JSON.stringify(icons),
  'const iconPath = name => icons[name]',
  bucket.toString(), openIndex.toString(), loadCities.toString(),
  "const localEngine = fetch('./kala.wasm').then(r => r.arrayBuffer()).then(createKhagola)",
  read('web/local.js').match(/async function localChart[\s\S]+$/)[0],
  ...scripts.slice(1).map(file => read('web/' + file)),
].join('\n;\n')
assert(entry.includes('for (const c of cities)'))
const js = compile(entry.replace('for (const c of cities)', 'for (const c of cities(bucket(q)))'), 'js')
assert(!/<\/script/i.test(js) && !/<\/style/i.test(css))
html = html.replace(/<link rel="stylesheet" href="chart.css" \/>\s*<link rel="stylesheet" href="personal.css" \/>/,
  () => '<style>' + css + '</style>')
  .replace(/<script src="local.js">[\s\S]*?<script src="personal.js"><\/script>/,
    () => '<script>' + js + '</script>')
  .replace('<!-- release -->', '')
assert(html.includes(js) && html.includes(css) && !/<script src=|icons\/|cities\.json/.test(html))
emit('index.html', html)
console.log('Prebuilt UI:', Buffer.byteLength(html), 'bytes')
