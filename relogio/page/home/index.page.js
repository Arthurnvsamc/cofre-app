import { BasePage } from '@zeppos/zml/base-page'
import {
  createWidget,
  deleteWidget,
  widget,
  align,
  text_style,
  prop,
  createKeyboard,
  deleteKeyboard,
  inputType,
} from '@zos/ui'
import { LocalStorage } from '@zos/storage'
import { readFileSync, writeFileSync, rmSync } from '@zos/fs'
import {
  onKey,
  KEY_BACK,
  KEY_SELECT,
  KEY_UP,
  KEY_DOWN,
  KEY_SHORTCUT,
  KEY_EVENT_CLICK,
  KEY_EVENT_LONG_PRESS,
  showToast,
} from '@zos/interaction'
import { log } from '@zos/utils'
import { getText } from '@zos/i18n'
import { connectStatus, addListener, removeListener } from '@zos/ble'

/*
 * Cofre — T-Rex 3 (2.4)
 *
 * Baseado no "Obsidian Notes 0.5.2" (mesmas telas, teclado, botões físicos,
 * salvamento automático e fila offline). O celular fala direto com o
 * repositório do Cofre no GitHub (ver app-side/cofre.js).
 *
 * 2.1: pastas recolhíveis (árvore) com "expandir/recolher tudo", cor de
 * destaque configurável, notas guardadas em arquivos (um por nota) em vez do
 * LocalStorage, download em segundo plano só do necessário e menos
 * atualizações repetidas — o app fica mais leve no relógio.
 */

const logger = log.getLogger('cofre')
const disk = new LocalStorage() // só preferências pequenas

// ------------------------------------------------------------------ vida da página
// Depois que o app fecha, nada pode mexer na tela: temporizadores são cancelados e
// respostas atrasadas do celular são ignoradas (desenhar numa página fechada derruba o relógio).

let ALIVE = false
const VERSION = '2.4.1'

/** Mostra o erro na tela (no máximo um a cada 5 s): sem isso o app só "não faz nada". */
let lastFail = 0
function fail(where, e) {
  const m = where + ': ' + String((e && e.message) || e)
  logger.log(m)
  if (!ALIVE || Date.now() - lastFail < 5000) return
  lastFail = Date.now()
  try {
    showToast({ content: 'Erro ' + m })
  } catch (x) {}
}
/** Protege um callback nativo: um erro nele não pode matar os próximos toques. */
function safe(where, fn, def) {
  return (...args) => {
    if (!ALIVE) return def
    try {
      return fn(...args)
    } catch (e) {
      fail(where, e)
      return def
    }
  }
}

// Não usa o valor devolvido por setTimeout: no relógio ele não é garantidamente um número.
// Cancelar é só esvaziar a tarefa; o temporizador dispara e não faz nada.
function after(ms, fn) {
  const job = { fn }
  setTimeout(() => {
    const f = job.fn
    job.fn = null
    if (!f || !ALIVE) return
    try {
      f()
    } catch (e) {
      fail('timer', e)
    }
  }, ms)
  return job
}
function cancel(job) {
  if (job) job.fn = null
}

// Preferências: junta as gravações e escreve na memória do relógio só quando você para um
// instante (cada setItem regrava o arquivo inteiro; antes eram várias por toque).
const storage = {
  pending: {},
  timer: null,
  getItem(k, def) {
    if (Object.prototype.hasOwnProperty.call(this.pending, k)) {
      const v = this.pending[k]
      return v === undefined ? def : v
    }
    return disk.getItem(k, def)
  },
  setItem(k, v) {
    if (typeof v !== 'object' && this.getItem(k) === v) return // nada mudou: não grava
    this.pending[k] = v
    this.soon()
  },
  removeItem(k) {
    this.pending[k] = undefined
    this.soon()
  },
  soon() {
    cancel(this.timer)
    this.timer = after(1200, () => this.flush())
  },
  flush() {
    const p = this.pending
    this.pending = {}
    Object.keys(p).forEach((k) => {
      try {
        if (p[k] === undefined) disk.removeItem(k)
        else disk.setItem(k, p[k])
      } catch (e) {}
    })
    flushCachedIndex()
  },
}

const COLOR = {
  TEXT: 0xffffff,
  MUTED: 0x9a9aa6,
  RED: 0xff6961,
  DANGER_BG: 0x461c1f,
  DANGER: 0xd2504b,
  NEUTRAL: 0x26262c,
}

const STORAGE = {
  LAST_SCREEN: 'ui:last_screen',
  LAST_NOTE_PATH: 'ui:last_note_path',
  LAST_NOTE_TITLE: 'ui:last_note_title',
  HOME_INDEX: 'ui:home_index',
  EXPANDED: 'ui:expanded',
  USAGE: 'ui:usage',
  MIGRATED: 'ui:migrated_fs',
  // da versão 2.0 (LocalStorage), migradas para arquivos
  OLD_NOTES: 'cache:notes',
  OLD_OUTBOX: 'sync:outbox',
}

// Geometria (tela redonda 480×480)
const LIST = { x: 40, y: 98, w: 400, h: 382 }

// Tipos de linha da SCROLL_LIST
const T = {
  NOTE: 1,
  HEADING: 2,
  HEAD: 3,
  SPACER: 4,
  BOTTOM: 5,
  FOLD0: 6,
  FOLD1: 7,
  FOLD2: 8,
  FOLD3: 9,
  TEXT1: 10,
  TEXT2: 11,
  TEXT3: 12,
  TEXT4: 13,
  ACTION: 20,
  DANGER: 21,
  TASK1: 30,
  TASK2: 31,
  EMPTY: 40,
}

// Altura de cada tipo de linha (igual a item_height), para saber quanto a lista encolheu
const ROW_H = { 1: 76, 2: 46, 3: 40, 4: 10, 5: 110, 6: 52, 7: 52, 8: 52, 9: 52, 10: 30, 11: 58, 12: 86, 13: 114, 20: 60, 21: 60, 30: 54, 31: 84, 40: 70 }
function heightOf(rows, count, space) {
  let h = 0
  for (let i = 0; i < count; i++) h += (ROW_H[rows[i].typeId] || 0) + space
  return h
}

const TASK_RE = /^(\s*[-*+]\s+)\[([ xX])\](.*)$/
const TEXT_CHARS = 35
const TASK_CHARS = 27
const AUTOSAVE_MS = 1500
const NOTE_ROWS = 150 // linhas desenhadas de uma vez; o resto aparece em "Mostrar mais"
const PRELOAD_MAX = 15000 // notas maiores só baixam ao abrir
const REFRESH_EVERY = 60000 // não refaz a lista mais de uma vez por minuto (exceto se houver pendências)

// Cores das notas/pastas do app web (.cofre/meta.json) → imagens ui/note_<nome>_[ns].png
const COLOR_NAMES = {
  '#e5484d': 'red',
  '#f76b15': 'orange',
  '#ffc53d': 'yellow',
  '#30a46c': 'green',
  '#12a594': 'teal',
  '#0090ff': 'blue',
  '#8e4ec6': 'purple',
  '#d6409f': 'pink',
  '#8b8d98': 'gray',
}
const colorKey = (hex) => COLOR_NAMES[String(hex || '').toLowerCase()] || 'none'

// ------------------------------------------------------------------ cor de destaque

const ACCENTS = {
  roxo: '#7c5cff',
  azul: '#2f7cf6',
  ciano: '#0fb5c9',
  verde: '#22a55a',
  amarelo: '#e0a800',
  laranja: '#f07a18',
  vermelho: '#e5484d',
  rosa: '#e0408f',
  grafite: '#8b8d98',
}
function hexRgb(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || ''))
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const rgbInt = (c) => (c[0] << 16) | (c[1] << 8) | c[2]
const mixRgb = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] * (1 - t) + b[i] * t))
function makeTheme(hex) {
  const c = hexRgb(hex) || hexRgb(ACCENTS.roxo)
  // a caixinha marcada é uma imagem: usa a cor pronta mais próxima
  let best = 'roxo'
  let bestD = 1e9
  Object.keys(ACCENTS).forEach((k) => {
    const p = hexRgb(ACCENTS[k])
    const d = Math.pow(p[0] - c[0], 2) + Math.pow(p[1] - c[1], 2) + Math.pow(p[2] - c[2], 2)
    if (d < bestD) {
      bestD = d
      best = k
    }
  })
  return {
    hex: hex,
    accent: rgbInt(c),
    text: rgbInt(mixRgb(c, [255, 255, 255], 0.35)),
    actionBg: rgbInt(mixRgb(c, [0, 0, 0], 0.62)),
    press: rgbInt(mixRgb(c, [0, 0, 0], 0.3)),
    box: 'ui/box_on_' + best + '.png',
  }
}
let THEME = makeTheme(ACCENTS.roxo)

// ------------------------------------------------------------------ idiomas

const STR = {
  pt: {
    text: 'Texto', pending_tag: 'pendente', all_done: 'Tudo concluído!', empty_note: 'Nota vazia.',
    notes_one: '{0} nota', notes_many: '{0} notas', offline: 'offline',
    pending_one: '{0} pendente', pending_many: '{0} pendentes', syncing: 'sincronizando…',
    done_count: '{0}/{1} concluídas',
    no_response: 'Sem resposta do celular', failed: 'Falha ao falar com o GitHub',
    timeout: 'Tempo limite de conexão', phone_off: 'Celular desconectado.',
    note_exists: 'Já existe uma nota com esse nome.',
    not_configured: 'Configure o Cofre no app Zepp:\nPerfil → T-Rex 3 → Apps → Cofre',
    first_offline: 'Sem conexão com o celular e ainda não há notas salvas no relógio.',
    retry: 'TENTAR', downloading: 'Baixando notas…',
    unreachable: 'Não consegui falar com o GitHub.\nVerifique a internet do celular e as configurações do Cofre no app Zepp.',
    offline_cached: 'Offline: usando notas salvas no relógio.', refreshing: 'Atualizando…',
    refreshed: 'Notas atualizadas.', phone_no_answer: 'Celular não respondeu.', note: 'Nota',
    not_downloaded: 'Essa nota ainda não foi baixada.\nConecte ao celular e abra de novo.',
    back: 'VOLTAR', opening: 'Abrindo…', deleted_on_phone: 'Essa nota foi apagada em outro aparelho.',
    edited: 'editado', saving: 'salvando…', saved: 'salvo ✓', pending_offline: 'pendente (offline)',
    merged: 'Nota combinada com alterações de outro aparelho.',
    pending_deleted: 'Uma nota pendente foi apagada em outro aparelho.',
    create_needs_phone: 'Para criar uma nota, conecte ao celular.', creating: 'Criando…',
    create_error: 'Erro ao criar.', delete_q: 'Apagar nota?', to_trash: 'Vai para a lixeira (.trash)',
    delete_btn: 'APAGAR', cancel: 'CANCELAR', delete_needs_phone: 'Para apagar, conecte ao celular.',
    deleting: 'Apagando…', moved_trash: 'Nota movida para a lixeira.', delete_error: 'Erro ao apagar.',
    new_task: 'Nova tarefa', show_done: 'Mostrar {0} concluídas', hide_done: 'Ocultar concluídas',
    append_text: 'Anotar texto', show_more: 'Mostrar mais', edit_all: 'Editar nota inteira', new_note: 'Nova nota', refresh: 'Atualizar',
    favorites: 'Favoritos', root: 'Notas', fav_add: 'Favoritar', fav_remove: 'Remover dos favoritos',
    fav_added: '★ Adicionada aos favoritos', fav_removed: 'Removida dos favoritos', fav_needs_phone: 'Para favoritar, conecte ao celular.',
    delete_note: 'Apagar nota', type_title: 'Digite o nome da nota', type_text: 'Agora o texto (ou cancele para deixar vazia)',
    options: 'Opções', fav_btn: '★ FAVORITAR', unfav_btn: 'DESFAVORITAR', delete_opt: 'APAGAR',
    expand_all: 'Expandir todas as pastas', collapse_all: 'Recolher todas as pastas',
    archive: 'Arquivo', archive_btn: 'ARQUIVAR', unarchive_btn: 'DESARQUIVAR', archiving: 'Arquivando…',
    archived_ok: 'Nota arquivada.', unarchived_ok: 'Nota desarquivada.', archive_needs_phone: 'Para arquivar, conecte ao celular.',
    archive_pending: 'Espere a nota terminar de salvar.',
  },
  en: {
    text: 'Text', pending_tag: 'pending', all_done: 'All done!', empty_note: 'Empty note.',
    notes_one: '{0} note', notes_many: '{0} notes', offline: 'offline',
    pending_one: '{0} pending', pending_many: '{0} pending', syncing: 'syncing…',
    done_count: '{0}/{1} done',
    no_response: 'No response from the phone', failed: 'GitHub request failed',
    timeout: 'Connection timed out', phone_off: 'Phone disconnected.',
    note_exists: 'A note with this name already exists.',
    not_configured: 'Set up Cofre in the Zepp app:\nProfile → T-Rex 3 → Apps → Cofre',
    first_offline: 'No connection to the phone and no notes saved on the watch yet.',
    retry: 'RETRY', downloading: 'Downloading notes…',
    unreachable: "Couldn't reach GitHub.\nCheck the phone's internet and the Cofre settings in the Zepp app.",
    offline_cached: 'Offline: using notes saved on the watch.', refreshing: 'Refreshing…',
    refreshed: 'Notes updated.', phone_no_answer: 'The phone did not respond.', note: 'Note',
    not_downloaded: "This note hasn't been downloaded yet.\nConnect to the phone and open it again.",
    back: 'BACK', opening: 'Opening…', deleted_on_phone: 'This note was deleted on another device.',
    edited: 'edited', saving: 'saving…', saved: 'saved ✓', pending_offline: 'pending (offline)',
    merged: 'Note merged with changes from another device.',
    pending_deleted: 'A pending note was deleted on another device.',
    create_needs_phone: 'Connect to the phone to create a note.', creating: 'Creating…',
    create_error: 'Could not create the note.', delete_q: 'Delete note?', to_trash: 'Moves to the trash (.trash)',
    delete_btn: 'DELETE', cancel: 'CANCEL', delete_needs_phone: 'Connect to the phone to delete.',
    deleting: 'Deleting…', moved_trash: 'Note moved to trash.', delete_error: 'Could not delete the note.',
    new_task: 'New task', show_done: 'Show {0} completed', hide_done: 'Hide completed',
    append_text: 'Add text', show_more: 'Show more', edit_all: 'Edit whole note', new_note: 'New note', refresh: 'Refresh',
    favorites: 'Favorites', root: 'Notes', fav_add: 'Add to favorites', fav_remove: 'Remove from favorites',
    fav_added: '★ Added to favorites', fav_removed: 'Removed from favorites', fav_needs_phone: 'Connect to the phone to change favorites.',
    delete_note: 'Delete note', type_title: 'Type the note name', type_text: 'Now the text (or cancel to leave it empty)',
    options: 'Options', fav_btn: '★ FAVORITE', unfav_btn: 'UNFAVORITE', delete_opt: 'DELETE',
    expand_all: 'Expand all folders', collapse_all: 'Collapse all folders',
    archive: 'Archive', archive_btn: 'ARCHIVE', unarchive_btn: 'UNARCHIVE', archiving: 'Archiving…',
    archived_ok: 'Note archived.', unarchived_ok: 'Note unarchived.', archive_needs_phone: 'Connect to the phone to archive.',
    archive_pending: 'Wait for the note to finish saving.',
  },
}

let LANG = 'pt'
try {
  if (getText('lang') === 'en') LANG = 'en'
} catch (e) {}

function t(k, a, b) {
  const s = STR[LANG][k] || STR.pt[k] || k
  return s.replace('{0}', a).replace('{1}', b)
}

/** Mensagem de erro amigável. */
function errText(e, fallbackKey) {
  const m = e && e.message ? String(e.message) : ''
  if (!m) return fallbackKey ? t(fallbackKey) : ''
  if (m === 'OFFLINE' || m.indexOf('ble disconnect') >= 0) return t('phone_off')
  if (m === 'NO_RESPONSE') return t('no_response')
  if (m === 'TIMEOUT') return t('timeout')
  if (m.indexOf('Já existe') >= 0) return t('note_exists')
  if (m.indexOf('Configure o Cofre') >= 0) return t('not_configured')
  return m
}

// ------------------------------------------------------------------ utilidades

function safeText(v) {
  return v === null || typeof v === 'undefined' ? '' : String(v)
}

const indexKey = (p) => 'ui:note_index:' + encodeURIComponent(p || '')
const hideKey = (p) => 'ui:hide_done:' + encodeURIComponent(p || '')

function clampIndex(i, len) {
  const n = Number(i || 0)
  if (!len) return 0
  return n < 0 ? 0 : n >= len ? len - 1 : n
}

function online() {
  try {
    return Boolean(connectStatus())
  } catch (e) {
    return false
  }
}

// ------------------------------------------------------------------ arquivos
// Cada nota baixada fica no próprio arquivo (/data do app). Assim uma gravação
// pequena (posição da lista, uma marcação) não regrava o conteúdo de todas as notas.

function fileName(prefix, path) {
  let h = 5381
  const s = safeText(path)
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return prefix + h.toString(36) + '.json'
}
function readJSON(name, def) {
  try {
    const s = readFileSync({ path: name, options: { encoding: 'utf8' } })
    return s ? JSON.parse(s) : def
  } catch (e) {
    return def
  }
}
function writeJSON(name, value) {
  try {
    writeFileSync({ path: name, data: JSON.stringify(value), options: { encoding: 'utf8' } })
  } catch (e) {
    logger.log('falha ao gravar ' + name)
  }
}
function removeFile(name) {
  try {
    rmSync({ path: name })
  } catch (e) {}
}

let CACHED_DIRTY = false
let CACHED = null // { caminho: versão } das notas guardadas no relógio (evita abrir arquivo por arquivo)
function cachedIndex() {
  if (!CACHED) CACHED = readJSON('cached.json', {}) || {}
  return CACHED
}
function cacheGet(path) {
  if (cachedIndex()[path] === undefined) return null
  const c = readJSON(fileName('c_', path), null)
  return c && c.path === path ? c : null
}
function cacheSet(path, note) {
  writeJSON(fileName('c_', path), { path, title: safeText(note.title), content: safeText(note.content), v: safeText(note.v) })
  cachedIndex()[path] = safeText(note.v)
  CACHED_DIRTY = true
  storage.soon()
}
function flushCachedIndex() {
  if (!CACHED_DIRTY) return
  CACHED_DIRTY = false
  writeJSON('cached.json', CACHED)
}
function cacheDel(path) {
  if (cachedIndex()[path] === undefined) return
  removeFile(fileName('c_', path))
  delete CACHED[path]
  CACHED_DIRTY = true
  storage.soon()
}
function draftGet(path) {
  const d = readJSON(fileName('d_', path), null)
  return d && d.path === path ? d : null
}
function draftSet(path, d) {
  writeJSON(fileName('d_', path), d)
}
function draftDel(path) {
  removeFile(fileName('d_', path))
}

let OUTBOX = null // fila offline (em memória + arquivo)
function getOutbox() {
  if (OUTBOX === null) {
    const v = readJSON('outbox.json', null)
    OUTBOX = Array.isArray(v) ? v : []
  }
  return OUTBOX
}
function setOutbox(items) {
  OUTBOX = Array.isArray(items) ? items : []
  writeJSON('outbox.json', OUTBOX)
}
function outboxFor(path) {
  const items = getOutbox()
  for (let i = 0; i < items.length; i++) {
    if (items[i] && items[i].path === path) return items[i]
  }
  return null
}
function removeFromOutbox(path) {
  if (outboxFor(path)) setOutbox(getOutbox().filter((i) => i && i.path !== path))
}

/** Versão 2.0 guardava tudo no LocalStorage: move para arquivos uma única vez. */
function migrateFromLocalStorage() {
  if (disk.getItem(STORAGE.MIGRATED, false)) return
  try {
    const old = disk.getItem(STORAGE.OLD_NOTES, null)
    if (old && Array.isArray(old.notes)) {
      if (!readJSON('notes.json', null)) writeJSON('notes.json', old)
      old.notes.forEach((n) => {
        const enc = encodeURIComponent(n.path || '')
        const c = disk.getItem('cache:note:' + enc, null)
        if (c) cacheSet(n.path, c)
        const d = disk.getItem('draft:note:' + enc, null)
        if (d) draftSet(n.path, Object.assign({}, d, { path: n.path }))
        disk.removeItem('cache:note:' + enc)
        disk.removeItem('draft:note:' + enc)
      })
    }
    const ob = disk.getItem(STORAGE.OLD_OUTBOX, null)
    if (Array.isArray(ob) && ob.length) setOutbox(ob.map((i) => Object.assign({ baseV: i.baseV || '' }, i)))
    disk.removeItem(STORAGE.OLD_NOTES)
    disk.removeItem(STORAGE.OLD_OUTBOX)
  } catch (e) {}
  disk.setItem(STORAGE.MIGRATED, true)
}

function isMissingNoteError(error) {
  const m = safeText(error && error.message).toLowerCase()
  return m.indexOf('não encontrada') >= 0 || m.indexOf('nao encontrada') >= 0 || m.indexOf('not found') >= 0
}

function parseTasks(content) {
  const lines = safeText(content).split('\n')
  const tasks = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(TASK_RE)
    if (m) tasks.push({ line: i, text: safeText(m[3]).trim(), checked: m[2].toLowerCase() === 'x' })
  }
  return tasks
}

function normalizeNote(note) {
  const n = {
    path: safeText(note && note.path),
    title: safeText(note && note.title),
    content: safeText(note && note.content),
    v: safeText(note && note.v),
  }
  n.tasks = parseTasks(n.content)
  return n
}

function wrapText(text, max) {
  const src = safeText(text).trim()
  if (!src) return ['']
  const words = src.split(/\s+/)
  const out = []
  let cur = ''
  for (let i = 0; i < words.length; i++) {
    let w = words[i]
    // Palavras gigantes (links) são quebradas à força.
    while (w.length > max) {
      if (cur) {
        out.push(cur)
        cur = ''
      }
      out.push(w.slice(0, max))
      w = w.slice(max)
    }
    if (!cur) cur = w
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w
    else {
      out.push(cur)
      cur = w
    }
  }
  if (cur) out.push(cur)
  return out.length ? out : ['']
}

function cleanInline(text) {
  return safeText(text)
    .replace(/\r$/, '')
    .replace(/<[^>]+>/g, '') // cores no formato HTML antigo
    .replace(/==([^=\n]+)==\{[a-z]+\}/g, '$1') // ==texto=={rosa}
    .replace(/\[([^\[\]\n]+)\]\{[a-z]+\}/g, '$1') // [texto]{vermelho}
    .replace(/==([^=\n]+)==/g, '$1')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/!?\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
}

function cleanLine(line) {
  let s = safeText(line)
  s = s.replace(/^\s*[-*+]\s+/, '• ')
  s = s.replace(/^\s*>\s?\[!(\w+)\][+-]?\s*/, '│ ')
  s = s.replace(/^\s*>\s?/, '│ ')
  return cleanInline(s)
}

/**
 * Reaplica as alterações feitas no relógio sobre a versão mais nova.
 * ops: {t:'toggle', text, checked} | {t:'append', line} | {t:'replace', content}
 */
function rebase(remote, ops) {
  let content = safeText(remote)
  for (let i = 0; i < (ops || []).length; i++) {
    const op = ops[i]
    if (!op) continue
    if (op.t === 'replace') {
      content = safeText(op.content)
    } else if (op.t === 'toggle') {
      const lines = content.split('\n')
      for (let j = 0; j < lines.length; j++) {
        const m = lines[j].match(TASK_RE)
        if (m && safeText(m[3]).trim() === op.text) {
          lines[j] = m[1] + (op.checked ? '[x]' : '[ ]') + m[3]
          break
        }
      }
      content = lines.join('\n')
    } else if (op.t === 'append') {
      // já está lá (mesmo que a tarefa tenha sido marcada depois)? então não duplica
      const task = safeText(op.line).match(TASK_RE)
      const same = (l) => {
        if (l === op.line) return true
        const m = task && l.match(TASK_RE)
        return !!m && safeText(m[3]).trim() === safeText(task[3]).trim()
      }
      if (!content.split('\n').some(same)) {
        if (content && !content.endsWith('\n')) content += '\n'
        content += op.line
      }
    }
  }
  return content
}

function appendLine(content, line) {
  let c = safeText(content)
  if (c && !c.endsWith('\n')) c += '\n'
  return c + line
}

const byText = (a, b) => {
  const x = safeText(a).toLowerCase()
  const y = safeText(b).toLowerCase()
  return x < y ? -1 : x > y ? 1 : 0
}
const sortByTitle = (list) => list.slice().sort((a, b) => byText(a.title, b.title))

/**
 * Ordena como no app web: 'custom' (ordem arrastada, de .cofre/meta.json), 'alpha' ou
 * 'recent' (uso neste relógio). items: [{k, name, used}]
 */
function sortItems(items, list, mode) {
  if (mode === 'alpha') return items.sort((a, b) => byText(a.name, b.name))
  if (mode === 'recent') return items.sort((a, b) => (b.used || 0) - (a.used || 0) || byText(a.name, b.name))
  const pos = {}
  ;(list || []).forEach((k, i) => (pos[k] = i))
  return items.sort((a, b) => {
    const pa = pos[a.k]
    const pb = pos[b.k]
    if (pa !== undefined && pb !== undefined) return pa - pb
    if (pa !== undefined) return -1
    if (pb !== undefined) return 1
    return byText(a.name, b.name)
  })
}
const baseOf = (p) => safeText(p).split('/').pop()
const isArchivedPath = (p) => /^Arquivo\//.test(safeText(p))

// ------------------------------------------------------------------ linhas

function actionRow(icon, label, action, selected, danger) {
  return {
    typeId: danger ? T.DANGER : T.ACTION,
    kind: 'action',
    action,
    label,
    icon: 'ui/ic_' + icon + '.png',
    bg: selected ? 'ui/sel60_s.png' : 'ui/sel60_n.png',
  }
}

function headRow(label, icon) {
  return { typeId: T.HEAD, kind: 'header', label: safeText(label), icon: icon || 'ui/blank.png' }
}

function folderRow(dir, depth, open, colorHex) {
  return {
    typeId: T.FOLD0 + Math.min(depth, 3),
    kind: 'folder',
    path: dir.path,
    label: dir.name,
    count: String(dir.count),
    chev: open ? 'ui/chev_d.png' : 'ui/chev_r.png',
    bg: 'ui/fold_' + colorKey(colorHex) + '_n.png',
  }
}

function noteRow(note, selected, pending, inFav) {
  const tasks = Number(note.tasks || 0)
  const done = Number(note.completed || 0)
  let meta = tasks > 0 ? '✓ ' + done + '/' + tasks : t('text')
  if (inFav && note.folder) meta += '  •  ' + note.folder
  if (pending && pending[note.path]) meta += '  •  ' + t('pending_tag')
  return {
    typeId: T.NOTE,
    kind: 'note',
    path: note.path,
    title: safeText(note.title),
    meta,
    star: note.fav ? 'ui/star_s.png' : 'ui/blank.png',
    bg: 'ui/note_' + colorKey(note.color) + (selected ? '_s.png' : '_n.png'),
  }
}

function taskRow(task, selected) {
  const chunks = wrapText(cleanInline(task.text), TASK_CHARS)
  const two = chunks.length > 1
  let line2 = chunks[1] || ''
  if (chunks.length > 2) line2 = line2.slice(0, TASK_CHARS - 1) + '…'
  return {
    typeId: two ? T.TASK2 : T.TASK1,
    kind: 'task',
    lineIndex: task.line,
    checked: task.checked,
    text: task.text,
    line1: chunks[0],
    line2,
    box: task.checked ? THEME.box : 'ui/box_off.png',
    bg: (two ? 'ui/task2_' : 'ui/task1_') + (selected ? 's.png' : 'n.png'),
  }
}

function setRowSelected(row, selected) {
  if (!row || !row.bg) return row
  return Object.assign({}, row, { bg: row.bg.replace(/_[ns]\.png$/, selected ? '_s.png' : '_n.png') })
}

const isFocusable = (row) => !!row && (row.kind === 'note' || row.kind === 'action' || row.kind === 'task' || row.kind === 'folder')

/** Árvore de pastas a partir das notas (contagem inclui subpastas). */
function buildTree(notes) {
  const root = { name: '', path: '', dirs: {}, notes: [], count: 0 }
  notes.forEach((n) => {
    let node = root
    const f = safeText(n.folder)
    if (f) {
      let p = ''
      f.split('/').forEach((seg) => {
        p = p ? p + '/' + seg : seg
        if (!node.dirs[seg]) node.dirs[seg] = { name: seg, path: p, dirs: {}, notes: [], count: 0 }
        node = node.dirs[seg]
      })
    }
    node.notes.push(n)
  })
  const count = (nd) => {
    let c = nd.notes.length
    Object.keys(nd.dirs).forEach((k) => (c += count(nd.dirs[k])))
    nd.count = c
    return c
  }
  count(root)
  return root
}
function allFolderPaths(node, out) {
  out = out || []
  Object.keys(node.dirs).forEach((k) => {
    out.push(node.dirs[k].path)
    allFolderPaths(node.dirs[k], out)
  })
  return out
}

function buildNoteRows(note, hideDone, keepLines, fav, limit) {
  const rows = []
  const lines = safeText(note.content).split('\n')
  const tasks = note.tasks || []
  const taskByLine = {}
  let doneCount = 0
  for (let i = 0; i < tasks.length; i++) {
    taskByLine[tasks[i].line] = tasks[i]
    if (tasks[i].checked) doneCount++
  }
  const titleLower = safeText(note.title).trim().toLowerCase()

  rows.push(actionRow('plus', t('new_task'), 'add-task'))
  if (doneCount > 0) {
    rows.push(
      hideDone
        ? actionRow('eye', t('show_done', doneCount), 'toggle-done')
        : actionRow('eye_off', t('hide_done'), 'toggle-done')
    )
  }

  let contentRows = 0
  let lastWasSpacer = true

  let more = false
  for (let i = 0; i < lines.length; i++) {
    if (limit && rows.length >= limit) {
      more = true
      break
    }
    const task = taskByLine[i]
    if (task) {
      if (hideDone && task.checked && !keepLines[i]) continue
      rows.push(taskRow(task, false))
      contentRows++
      lastWasSpacer = false
      continue
    }

    const trimmed = lines[i].trim()
    if (!trimmed) {
      if (!lastWasSpacer) rows.push({ typeId: T.SPACER, kind: 'spacer' })
      lastWasSpacer = true
      continue
    }

    // Esconde frontmatter simples (--- ... ---) no topo.
    if (i === 0 && trimmed === '---') {
      let end = -1
      for (let j = 1; j < lines.length && j < 40; j++) {
        if (lines[j].trim() === '---') {
          end = j
          break
        }
      }
      if (end > 0) {
        i = end
        continue
      }
    }
    // Linha divisória e cercas de código não aparecem.
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed) || /^(```|~~~)/.test(trimmed)) {
      if (!lastWasSpacer) rows.push({ typeId: T.SPACER, kind: 'spacer' })
      lastWasSpacer = true
      continue
    }
    // Tabelas: pula a linha separadora e mostra as células separadas por "·".
    if (/^\|?\s*:?-{2,}/.test(trimmed) && trimmed.indexOf('|') >= 0) continue

    const h = trimmed.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      const heading = cleanInline(h[2]).trim()
      if (contentRows === 0 && heading.toLowerCase() === titleLower) continue
      const hc = wrapText(heading, 28)
      rows.push({ typeId: T.HEADING, kind: 'heading', label: hc[0] + (hc.length > 1 ? '…' : '') })
      contentRows++
      lastWasSpacer = false
      continue
    }

    let shown = lines[i]
    if (trimmed.charAt(0) === '|') {
      shown = trimmed
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim())
        .join(' · ')
    }
    const chunks = wrapText(cleanLine(shown), TEXT_CHARS)
    for (let c = 0; c < chunks.length; c += 4) {
      const block = chunks.slice(c, c + 4)
      rows.push({
        typeId: T.TEXT1 + block.length - 1,
        kind: 'text',
        line1: block[0] || '',
        line2: block[1] || '',
        line3: block[2] || '',
        line4: block[3] || '',
      })
    }
    contentRows++
    lastWasSpacer = false
  }

  if (contentRows === 0) {
    rows.push({
      typeId: T.EMPTY,
      kind: 'empty',
      label: hideDone && doneCount > 0 ? t('all_done') : t('empty_note'),
    })
  }

  if (more) rows.push(actionRow('expand', t('show_more'), 'more'))
  rows.push(actionRow('text', t('append_text'), 'append-text'))
  rows.push(actionRow('edit', t('edit_all'), 'edit-all'))
  rows.push(fav ? actionRow('star', t('fav_remove'), 'fav') : actionRow('star_off', t('fav_add'), 'fav'))
  rows.push(actionRow('trash', t('delete_note'), 'delete', false, true))
  rows.push({ typeId: T.BOTTOM, kind: 'spacer' })
  return rows
}

function typeRanges(rows) {
  const ranges = []
  if (!rows.length) return ranges
  let start = 0
  for (let i = 1; i <= rows.length; i++) {
    if (i === rows.length || rows[i].typeId !== rows[start].typeId) {
      ranges.push({ start, end: i - 1, type_id: rows[start].typeId })
      start = i
    }
  }
  return ranges
}

// ------------------------------------------------------------------ configuração visual da lista
// (montada na hora de desenhar, para usar a cor de destaque atual)

function textLine(k, y, h, size, color, x, w) {
  return {
    x: x || 8,
    y,
    w: w || 388,
    h,
    key: k,
    color: color || COLOR.TEXT,
    text_size: size || 19,
    action: false,
    align_h: align.LEFT,
    align_v: align.CENTER_V,
  }
}

function bgImage(h) {
  return { x: 0, y: 0, w: LIST.w, h, key: 'bg', action: true }
}

function actionItem(typeId, bgColor) {
  return {
    type_id: typeId,
    item_height: 60,
    item_bg_color: bgColor,
    item_bg_radius: 22,
    image_view: [bgImage(60), { x: 22, y: 16, w: 28, h: 28, key: 'icon', action: true }],
    image_view_count: 2,
    text_view: [Object.assign(textLine('label', 0, 60, 21, COLOR.TEXT, 64, 320), { action: true })],
    text_view_count: 1,
  }
}

const ITEM_SPACER = {
  type_id: T.SPACER,
  item_height: 10,
  item_bg_color: 0x000000,
  item_bg_radius: 0,
  text_view: [{ x: 0, y: 0, w: 1, h: 1, key: 'none', color: 0x000000, text_size: 1 }],
  text_view_count: 1,
}

const ITEM_BOTTOM = Object.assign({}, ITEM_SPACER, { type_id: T.BOTTOM, item_height: 110 })

const ITEM_HEAD = {
  type_id: T.HEAD,
  item_height: 40,
  item_bg_color: 0x000000,
  item_bg_radius: 0,
  image_view: [{ x: 12, y: 9, w: 22, h: 22, key: 'icon', action: false }],
  image_view_count: 1,
  text_view: [textLine('label', 2, 36, 17, COLOR.MUTED, 42, 340)],
  text_view_count: 1,
}

function foldItem(typeId, depth) {
  const off = depth * 18
  return {
    type_id: typeId,
    item_height: 52,
    item_bg_color: 0x000000,
    item_bg_radius: 0,
    image_view: [bgImage(52), { x: 16 + off, y: 15, w: 22, h: 22, key: 'chev', action: true }],
    image_view_count: 2,
    text_view: [
      Object.assign(textLine('label', 0, 52, 20, COLOR.TEXT, 46 + off, 278 - off), { action: true, text_style: text_style.ELLIPSIS }),
      Object.assign(textLine('count', 0, 52, 17, COLOR.MUTED, 326, 56), { action: true, align_h: align.RIGHT }),
    ],
    text_view_count: 2,
  }
}

function homeItems() {
  return [
    {
      type_id: T.NOTE,
      item_height: 76,
      item_bg_color: 0x000000,
      item_bg_radius: 0,
      image_view: [bgImage(76), { x: 360, y: 10, w: 22, h: 22, key: 'star', action: true }],
      image_view_count: 2,
      text_view: [
        Object.assign(textLine('title', 8, 36, 22, COLOR.TEXT, 22, 334), { action: true, text_style: text_style.ELLIPSIS }),
        Object.assign(textLine('meta', 44, 24, 16, COLOR.MUTED, 22, 356), { action: true, text_style: text_style.ELLIPSIS }),
      ],
      text_view_count: 2,
    },
    actionItem(T.ACTION, THEME.actionBg),
    ITEM_HEAD,
    foldItem(T.FOLD0, 0),
    foldItem(T.FOLD1, 1),
    foldItem(T.FOLD2, 2),
    foldItem(T.FOLD3, 3),
    ITEM_BOTTOM,
  ]
}

function textBlock(typeId, count) {
  const views = []
  for (let i = 0; i < count; i++) views.push(textLine('line' + (i + 1), 1 + i * 28, 28))
  return {
    type_id: typeId,
    item_height: count * 28 + 2,
    item_bg_color: 0x000000,
    item_bg_radius: 0,
    text_view: views,
    text_view_count: count,
  }
}

function taskItem(typeId, two) {
  const h = two ? 84 : 54
  const texts = two
    ? [textLine('line1', 6, 34, 20, COLOR.TEXT, 56, 330), textLine('line2', 40, 34, 20, COLOR.TEXT, 56, 330)]
    : [textLine('line1', 0, 54, 20, COLOR.TEXT, 56, 330)]
  return {
    type_id: typeId,
    item_height: h,
    item_bg_color: 0x000000,
    item_bg_radius: 0,
    image_view: [bgImage(h), { x: 14, y: 12, w: 30, h: 30, key: 'box', action: true }],
    image_view_count: 2,
    text_view: texts.map((x) => Object.assign(x, { action: true })),
    text_view_count: texts.length,
  }
}

function noteItems() {
  return [
    actionItem(T.ACTION, THEME.actionBg),
    actionItem(T.DANGER, COLOR.DANGER_BG),
    ITEM_SPACER,
    ITEM_BOTTOM,
    textBlock(T.TEXT1, 1),
    textBlock(T.TEXT2, 2),
    textBlock(T.TEXT3, 3),
    textBlock(T.TEXT4, 4),
    taskItem(T.TASK1, false),
    taskItem(T.TASK2, true),
    {
      type_id: T.HEADING,
      item_height: 46,
      item_bg_color: 0x000000,
      item_bg_radius: 0,
      text_view: [textLine('label', 4, 42, 23, THEME.text)],
      text_view_count: 1,
    },
    {
      type_id: T.EMPTY,
      item_height: 70,
      item_bg_color: 0x000000,
      item_bg_radius: 0,
      text_view: [Object.assign(textLine('label', 0, 70, 20, COLOR.MUTED), { align_h: align.CENTER_H })],
      text_view_count: 1,
    },
  ]
}

// ------------------------------------------------------------------ página

Page(
  BasePage({
    state: {
      widgets: [],
      list: null,
      subtitle: null,
      screen: 'home',
      connected: false,

      notes: [],
      folderColors: {},
      order: {},
      sortMode: 'custom',
      usage: {},
      openSeq: 0,
      listFor: '', // o que a lista atual mostra: 'home' ou o caminho da nota
      listTheme: '',
      listH: 0,
      listRows: [],
      focusAt: 0, // última linha focada pela rolagem
      scrollY: 0,
      building: false,
      painted: 0, // linha com o destaque desenhado
      paintTimer: null,
      deferTimer: null,
      homeTimer: null,
      lastTouch: 0,
      rowLimit: NOTE_ROWS,
      lastTap: 0,
      expanded: {},
      homeRows: [],
      homeIndex: 0,

      note: null, // { path, title, content, v, tasks }
      rows: [],
      noteIndex: 0,
      hideDone: false,
      keepLines: {}, // tarefas concluídas nesta sessão continuam visíveis

      // salvamento automático
      ops: [],
      changeSeq: 0,
      dirty: false,
      saving: false,
      session: 0, // muda a cada nota aberta
      inflight: null, // o que está sendo enviado agora
      syncPath: '',
      saveTimerSeq: 0,
      saveStatus: '',

      syncing: false,
      refreshing: false,
      lastRefresh: 0,
      preloading: false,
      keyboardActive: false,
      choice: 0,
      choices: [],
      target: null,
      returnTo: 'home',
    },

    build() {
      ALIVE = true
      this.state.connected = online()
      migrateFromLocalStorage()
      this.registerKeys()
      this.registerConnection()
      this.restore()
    },

    onResume() {
      this.state.connected = online()
      this.updateSubtitle()
      this.maybeRefresh(false)
    },

    onDestroy() {
      // Não perde nada se o app for fechado no meio de um salvamento.
      const fl = this.state.inflight
      const note = this.state.note
      if (fl && !(note && note.path === fl.path)) {
        const f = this.takeFollowup(fl.path)
        const extra = f ? f.ops : []
        this.queueItem(fl.path, fl.title, rebase(fl.content, extra), fl.base, fl.allOps.concat(extra), true)
        draftDel(fl.path)
      }
      if (note && (this.state.dirty || (fl && fl.path === note.path))) {
        if (fl && fl.path === note.path && fl.session !== this.state.session) this.state.ops = fl.ops.concat(this.state.ops)
        this.queueOffline()
      }
      this.persistPosition()
      storage.flush()
      ALIVE = false
      try {
        removeListener()
      } catch (e) {}
      if (this.state.keyboardActive) {
        try {
          deleteKeyboard()
        } catch (e) {}
      }
      this.clearScreen()
    },

    // ------------------------------------------------------------ widgets

    /**
     * Ação de toque ou tecla: roda depois do evento atual (nunca de dentro do callback nativo)
     * e ignora repetição em menos de 350 ms — SELECT pode chegar como tecla e como toque.
     */
    later(fn) {
      const now = Date.now()
      this.state.lastTouch = now
      if (now - this.state.lastTap < 350) return
      this.state.lastTap = now
      after(10, fn)
    },

    /** Só tira do callback nativo; se vier outra antes de rodar, vale a última. */
    defer(fn) {
      this.state.lastTouch = Date.now()
      cancel(this.state.deferTimer)
      this.state.deferTimer = after(10, fn)
    },

    add(type, opts) {
      const w = createWidget(type, opts)
      this.state.widgets.push(w)
      return w
    },

    clearScreen() {
      cancel(this.state.paintTimer)
      this.state.listFor = ''
      const ws = this.state.widgets
      for (let i = ws.length - 1; i >= 0; i--) {
        try {
          deleteWidget(ws[i])
        } catch (e) {}
      }
      this.state.widgets = []
      this.state.list = null
      this.state.subtitle = null
    },

    /** Cria a lista da tela atual (que = 'home' ou o caminho da nota). */
    createList(what, rows, index, items, space, onFocus, onClick) {
      const ranges = typeRanges(rows)
      const focus = safe('foco', (list, i, on) => {
        if (!on || this.state.building) return
        this.state.focusAt = i
        this.state.scrollY = 0
        onFocus(i)
      })
      this.state.listFor = what
      this.state.building = true
      try {
        this.state.list = this.add(widget.SCROLL_LIST, {
          x: LIST.x,
          y: LIST.y,
          w: LIST.w,
          h: LIST.h,
          item_space: space,
          item_common_focus: false,
          item_config: items,
          item_config_count: items.length,
          data_array: rows,
          data_count: rows.length,
          data_type_config: ranges,
          data_type_config_count: ranges.length,
          enable_scroll_bar: true,
          view_index: Math.max(0, index - 1),
          item_focus_change_func: focus,
          item_key_focus_change_func: focus,
          item_click_func: safe('toque', (list, i) => {
            onFocus(i)
            this.later(() => {
              if (this.state.listFor === what) onClick(i)
            })
          }),
        })
      } finally {
        this.state.building = false
      }
      this.state.listRows = rows
      this.state.focusAt = index
      this.state.scrollY = 0
      this.state.listTheme = THEME.hex
      this.state.listH = heightOf(rows, rows.length, space)
      this.state.painted = index
    },

    /**
     * Troca os dados da lista que já está na tela, sem destruir e recriar (abrir/recolher pasta,
     * atualização vinda do celular). Devolve false se não der: aí a tela é refeita.
     */
    updateList(what, rows, index, space) {
      if (!this.state.list || this.state.listFor !== what || this.state.listTheme !== THEME.hex) return false
      if (prop.UPDATE_DATA === undefined) return false
      cancel(this.state.paintTimer)
      // A lista mantém a posição da rolagem: se encolheu, garante espaço para ela
      // não ficar "além do fim" (tela vazia).
      let total = heightOf(rows, rows.length, space)
      const old = this.state.listRows
      const y = Math.max(this.state.scrollY, heightOf(old, Math.min(this.state.focusAt, old.length), space), heightOf(rows, index, space))
      if (total < this.state.listH && this.state.listH > LIST.h) {
        const need = y + LIST.h
        while (total < need) {
          rows.push({ typeId: T.BOTTOM, kind: 'spacer' })
          total += ROW_H[T.BOTTOM] + space
        }
      }
      const ranges = typeRanges(rows)
      this.state.building = true
      try {
        this.state.list.setProperty(prop.UPDATE_DATA, {
          data_type_config: ranges,
          data_type_config_count: ranges.length,
          data_array: rows,
          data_count: rows.length,
          on_page: 1,
        })
      } catch (e) {
        return false
      } finally {
        this.state.building = false
      }
      this.state.listH = total
      this.state.listRows = rows
      this.state.focusAt = index
      this.state.scrollY = y
      this.state.painted = index
      return true
    },

    /** Move o destaque quando a rolagem para, em vez de redesenhar duas linhas a cada passo. */
    paintSoon() {
      cancel(this.state.paintTimer)
      this.state.paintTimer = after(90, () => {
        const home = this.state.listFor === 'home'
        const rows = home ? this.state.homeRows : this.state.rows
        const i = home ? this.state.homeIndex : this.state.noteIndex
        const prev = this.state.painted
        if (!this.state.list || i === prev) return
        this.state.painted = i
        this.updateRow(rows, prev, false)
        this.updateRow(rows, i, true)
      })
    },

    header(title, subtitle) {
      this.state.subText = safeText(subtitle)
      this.add(widget.TEXT, {
        x: 70,
        y: 20,
        w: 340,
        h: 42,
        text: safeText(title),
        color: COLOR.TEXT,
        text_size: 26,
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.ELLIPSIS,
      })
      this.state.subtitle = this.add(widget.TEXT, {
        x: 60,
        y: 60,
        w: 360,
        h: 30,
        text: safeText(subtitle),
        color: COLOR.MUTED,
        text_size: 17,
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.ELLIPSIS,
      })
    },

    message(title, text, color, buttonLabel, buttonFn) {
      this.clearScreen()
      this.header(title, '')
      this.add(widget.TEXT, {
        x: 60,
        y: 120,
        w: 360,
        h: 190,
        text: safeText(text),
        color: color || COLOR.MUTED,
        text_size: 21,
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.WRAP,
      })
      if (buttonLabel) {
        this.add(widget.BUTTON, {
          x: 130,
          y: 330,
          w: 220,
          h: 64,
          radius: 22,
          text: buttonLabel,
          color: COLOR.TEXT,
          text_size: 20,
          normal_color: THEME.accent,
          press_color: THEME.press,
          click_func: () => buttonFn && this.later(buttonFn),
        })
      }
    },

    updateSubtitle() {
      const w = this.state.subtitle
      if (!w) return
      let text = ''
      if (this.state.screen === 'home') {
        const n = this.state.notes.length
        const pending = getOutbox().length
        text = t(n === 1 ? 'notes_one' : 'notes_many', n)
        text += this.state.connected ? '' : '  •  ' + t('offline')
        if (pending) text += '  •  ' + t(pending > 1 ? 'pending_many' : 'pending_one', pending)
        if (this.state.syncing) text += '  •  ' + t('syncing')
      } else if (this.state.screen === 'note' && this.state.note) {
        const tasks = this.state.note.tasks
        let done = 0
        for (let i = 0; i < tasks.length; i++) if (tasks[i].checked) done++
        text = tasks.length ? t('done_count', done, tasks.length) : t('text')
        if (this.state.saveStatus) text += '  •  ' + this.state.saveStatus
        else if (!this.state.connected) text += '  •  ' + t('offline')
      } else {
        return
      }
      if (text === this.state.subText) return
      this.state.subText = text
      try {
        w.setProperty(prop.TEXT, text)
      } catch (e) {}
    },

    setSaveStatus(s) {
      this.state.saveStatus = s
      this.updateSubtitle()
    },

    // ------------------------------------------------------------ teclas físicas

    registerKeys() {
      onKey({
        callback: safe('tecla', (k, ev) => {
          if (this.state.keyboardActive) return false
          const s = this.state.screen

          // telas de escolha (opções da nota / confirmar exclusão)
          if (s === 'choose') {
            const n = this.state.choices.length
            if ((k === KEY_UP || k === KEY_DOWN) && ev === KEY_EVENT_CLICK) {
              this.state.choice = (this.state.choice + (k === KEY_DOWN ? 1 : n - 1)) % n
              this.defer(() => this.state.screen === 'choose' && this.renderChoose())
            } else if (k === KEY_SELECT && ev === KEY_EVENT_CLICK) {
              const pick = this.state.choice
              this.later(() => this.state.screen === 'choose' && this.pickChoice(pick))
            } else if (k === KEY_BACK && ev === KEY_EVENT_CLICK) {
              this.defer(() => this.state.screen === 'choose' && this.closeChoose())
            }
            return true
          }

          if (k === KEY_BACK && ev === KEY_EVENT_CLICK) {
            if (s === 'note' || s === 'message') {
              this.defer(() => {
                if (this.state.screen === 'note' || this.state.screen === 'message') this.leaveNote()
              })
              return true
            }
            return false
          }

          if (k === KEY_SELECT && ev === KEY_EVENT_CLICK) {
            if (s === 'home') {
              this.later(() => this.state.listFor === 'home' && this.activateHomeRow(this.state.homeIndex))
              return true
            }
            if (s === 'note') {
              this.later(() => this.state.screen === 'note' && this.activateNoteRow(this.state.noteIndex))
              return true
            }
          }

          if (k === KEY_SELECT && ev === KEY_EVENT_LONG_PRESS) {
            if (s === 'home') {
              const row = this.state.homeRows[this.state.homeIndex]
              if (row && row.kind === 'note') this.later(() => this.noteOptions(row.path))
              return true
            }
            if (s === 'note') {
              this.later(() => this.addTask())
              return true
            }
          }

          if (k === KEY_SHORTCUT && ev === KEY_EVENT_CLICK) {
            if (s === 'home') {
              this.later(() => this.createNote())
              return true
            }
            if (s === 'note') {
              this.later(() => this.addTask())
              return true
            }
          }
          return false
        }, false),
      })
    },

    registerConnection() {
      try {
        addListener((status) => {
          if (!ALIVE) return
          const was = this.state.connected
          this.state.connected = Boolean(status)
          this.updateSubtitle()
          // voltou a conexão: envia o que está pendente; a lista só é refeita se faz tempo
          if (this.state.connected) after(500, () => this.maybeRefresh(!was && Date.now() - this.state.lastRefresh > 15000))
        })
      } catch (e) {
        logger.log('BLE listener indisponível')
      }
    },

    /** Envia pendências e atualiza a lista — no máximo uma vez por minuto (ou se houver pendências / force). */
    maybeRefresh(force) {
      if (!this.state.connected) return
      const pending = getOutbox().length > 0
      if (!force && !pending && Date.now() - this.state.lastRefresh < REFRESH_EVERY) return
      this.syncOutbox().then(() => this.refreshList())
    },

    // ------------------------------------------------------------ comunicação

    api(method, params, timeoutMs) {
      if (!online()) {
        this.state.connected = false
        return Promise.reject(new Error('OFFLINE'))
      }
      this.state.connected = true

      const req = this.request({ method, params: params || {} }, { timeout: timeoutMs || 15000 }).then((reply) => {
        const result = reply && typeof reply.result !== 'undefined' ? reply.result : reply
        if (!result) throw new Error('NO_RESPONSE')
        if (result.conflict) return result
        if (result.ok === false) throw new Error(result.error || t('failed'))
        return result
      })

      // Cancela o limite de tempo assim que responde e não entrega nada se o app já fechou.
      return new Promise((resolve, reject) => {
        const timer = after(timeoutMs || 15000, () => reject(new Error('TIMEOUT')))
        const end = (fn) => (v) => {
          cancel(timer)
          if (ALIVE) fn(v)
        }
        req.then(end(resolve), end(reject))
      })
    },

    // ------------------------------------------------------------ início

    restore() {
      const cached = readJSON('notes.json', null)
      if (cached && Array.isArray(cached.notes)) {
        this.state.notes = cached.notes
        this.state.folderColors = cached.folderColors || {}
        this.state.order = cached.order || {}
        this.state.sortMode = cached.sort || 'custom'
        if (cached.accent) THEME = makeTheme(cached.accent)
      }
      this.state.usage = storage.getItem(STORAGE.USAGE, {}) || {}
      const exp = storage.getItem(STORAGE.EXPANDED, null)
      if (Array.isArray(exp)) exp.forEach((p) => (this.state.expanded[p] = true))
      this.state.homeIndex = Number(storage.getItem(STORAGE.HOME_INDEX, 0) || 0)

      if (storage.getItem(STORAGE.LAST_SCREEN, 'home') === 'note') {
        const path = storage.getItem(STORAGE.LAST_NOTE_PATH, '')
        if (path && (draftGet(path) || cacheGet(path))) {
          this.openNote({ path, title: storage.getItem(STORAGE.LAST_NOTE_TITLE, '') })
          if (this.state.connected) this.syncOutbox()
          return
        }
      }

      if (this.state.notes.length) {
        this.renderHome()
        this.maybeRefresh(true)
        return
      }

      this.firstLoad()
    },

    firstLoad() {
      if (!online()) {
        this.state.connected = false
        this.message('Cofre', t('first_offline'), COLOR.MUTED, t('retry'), () => this.firstLoad())
        return
      }
      this.message('Cofre', t('downloading'))
      this.refreshList().then((ok) => {
        if (ok === true) {
          this.renderHome()
          return
        }
        this.message('Cofre', ok ? errText(ok) : t('unreachable'), COLOR.RED, t('retry'), () => this.firstLoad())
      })
    },

    // ------------------------------------------------------------ lista de notas

    saveNotesList() {
      writeJSON('notes.json', {
        notes: this.state.notes,
        folderColors: this.state.folderColors,
        accent: THEME.hex,
        order: this.state.order,
        sort: this.state.sortMode,
      })
    },

    /** Atualiza a lista pelo celular. Devolve true, false (offline) ou o erro. */
    refreshList() {
      if (!online()) {
        this.state.connected = false
        this.updateSubtitle()
        return Promise.resolve(false)
      }
      if (this.state.refreshing) return Promise.resolve(true)
      this.state.refreshing = true
      this.state.lastRefresh = Date.now()
      const sig = () =>
        JSON.stringify(this.state.notes) + JSON.stringify(this.state.folderColors) + THEME.hex + JSON.stringify(this.state.order) + this.state.sortMode
      const before = sig()

      return this.api('NOTES_LIST', {}, 40000)
        .then((data) => {
          this.state.refreshing = false
          const remote = sortByTitle(data.notes || [])
          const remotePaths = {}
          remote.forEach((n) => (remotePaths[n.path] = true))

          // Mantém notas com salvamento pendente; limpa o que sumiu.
          const old = this.state.notes
          for (let i = 0; i < old.length; i++) {
            const p = old[i].path
            if (remotePaths[p]) continue
            if (outboxFor(p)) {
              remote.push(old[i])
              continue
            }
            this.dropLocal(p)
          }

          this.state.notes = remote
          this.state.folderColors = data.folderColors || {}
          this.state.order = data.order || {}
          this.state.sortMode = data.sort || 'custom'
          if (data.accent && data.accent !== THEME.hex) THEME = makeTheme(data.accent)
          const changed = sig() !== before
          if (changed) this.saveNotesList()

          if (this.state.screen === 'note' && this.state.note && !remotePaths[this.state.note.path]) {
            if (!outboxFor(this.state.note.path) && !this.state.dirty) {
              this.noteWasDeleted(this.state.note.path)
              return true
            }
          }

          // Só redesenha a lista se algo mudou e você não está digitando.
          if (this.state.screen === 'home' && changed) this.refreshHomeSoon()
          else this.updateSubtitle()

          this.preloadChanged()
          if (this.state.screen === 'note') this.refreshOpenNote()
          return true
        })
        .catch((e) => {
          this.state.refreshing = false
          logger.log('refreshList: ' + safeText(e && e.message))
          this.state.connected = online()
          this.updateSubtitle()
          return e
        })
    },

    dropLocal(path) {
      cacheDel(path)
      draftDel(path)
      storage.removeItem(indexKey(path))
      storage.removeItem(hideKey(path))
    },

    /**
     * Baixa em segundo plano, uma por vez, só o que vale ter no relógio:
     * todas as notas pequenas (favoritas e as mais usadas primeiro) — e só se mudaram.
     * Assim abrir uma nota é instantâneo; notas grandes baixam quando você abre.
     */
    preloadChanged() {
      if (this.state.preloading) return
      const idx = cachedIndex()
      const queue = this.state.notes
        .filter((n) => {
          if (outboxFor(n.path)) return false
          if (Number(n.size || 0) > PRELOAD_MAX) return false
          const have = idx[n.path] !== undefined
          return !have || (safeText(n.v) !== '' && idx[n.path] !== safeText(n.v))
        })
        .sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || (this.state.usage[b.path] || 0) - (this.state.usage[a.path] || 0))
      if (!queue.length) return

      this.state.preloading = true
      const next = () => {
        if (!queue.length || !online()) {
          this.state.preloading = false
          return
        }
        // não disputa a conexão enquanto você digita, salva ou abre uma nota
        const busy = this.state.keyboardActive || this.state.saving || this.state.refreshing || this.state.screen === 'message'
        if (busy || Date.now() - this.state.lastTouch < 1500) {
          after(1000, next)
          return
        }
        const n = queue.shift()
        if (this.state.note && this.state.note.path === n.path) {
          after(50, next)
          return
        }
        this.api('NOTE_GET', { path: n.path, v: safeText(n.v) }, 15000)
          .then((data) => cacheSet(n.path, normalizeNote(data)))
          .catch(() => {})
          .then(() => after(500, next))
      }
      after(2000, next)
    },

    buildHomeRows() {
      const notes = this.state.notes
      const pending = {}
      getOutbox().forEach((it) => it && (pending[it.path] = true))
      const exp = this.state.expanded
      const tree = buildTree(notes)
      // Arquivo (notas arquivadas no app web ou no relógio): sai da árvore e vai para o fim, recolhido
      const arch = tree.dirs.Arquivo || null
      if (arch) delete tree.dirs.Arquivo
      const folders = allFolderPaths(tree)

      const rows = [actionRow('plus', t('new_note'), 'new-note')]
      if (folders.length) {
        const allOpen = folders.every((f) => exp[f])
        rows.push(allOpen ? actionRow('collapse', t('collapse_all'), 'collapse-all') : actionRow('expand', t('expand_all'), 'expand-all'))
      }

      const mode = this.state.sortMode
      const order = this.state.order
      const usage = this.state.usage
      const sortNotes = (list, parent, favKey) =>
        sortItems(
          list.map((n) => ({ n, k: favKey ? 'f:' + n.path : 'f:' + baseOf(n.path), name: n.title, used: usage[n.path] || 0 })),
          order[parent],
          mode
        ).map((x) => x.n)
      const folderUsed = (d) => {
        let m = 0
        d.notes.forEach((n) => (m = Math.max(m, usage[n.path] || 0)))
        Object.keys(d.dirs).forEach((k) => (m = Math.max(m, folderUsed(d.dirs[k]))))
        return m
      }

      // Favoritos no topo
      const favs = sortNotes(notes.filter((n) => n.fav && !isArchivedPath(n.path)), '★', true)
      if (favs.length) {
        rows.push(headRow(t('favorites'), 'ui/star_s.png'))
        favs.forEach((n) => rows.push(noteRow(n, false, pending, true)))
      }

      // Notas fora de pastas
      if (tree.notes.length) {
        if (favs.length || folders.length) rows.push(headRow(t('root')))
        sortNotes(tree.notes, '', false).forEach((n) => rows.push(noteRow(n, false, pending, false)))
      }

      // Pastas (recolhidas por padrão). Dentro de uma pasta aberta: primeiro as notas dela,
      // depois as subpastas — assim cada nota pertence à pasta logo acima.
      const walk = (node, depth) => {
        const dirs = Object.keys(node.dirs).map((k) => ({ d: node.dirs[k], k: 'd:' + k, name: k, used: mode === 'recent' ? folderUsed(node.dirs[k]) : 0 }))
        sortItems(dirs, order[node.path], mode).forEach((x) => {
          const d = x.d
          const open = !!exp[d.path]
          rows.push(folderRow(d, depth, open, this.state.folderColors[d.path]))
          if (open) {
            sortNotes(d.notes, d.path, false).forEach((n) => rows.push(noteRow(n, false, pending, false)))
            walk(d, depth + 1)
          }
        })
      }
      walk(tree, 0)

      if (arch) {
        rows.push(headRow(t('archive')))
        const open = !!exp[arch.path]
        rows.push(folderRow(arch, 0, open, null))
        if (open) {
          sortNotes(arch.notes, arch.path, false).forEach((n) => rows.push(noteRow(n, false, pending, false)))
          walk(arch, 1)
        }
      }

      rows.push(actionRow('refresh', t('refresh') + '  ·  ' + VERSION, 'refresh'))
      rows.push({ typeId: T.BOTTOM, kind: 'spacer' })
      return { rows, folders }
    },

    renderHome() {
      const inPlace = this.state.screen === 'home' && this.state.listFor === 'home'
      cancel(this.state.homeTimer)
      this.stashNote()
      this.state.screen = 'home'
      if (storage.getItem(STORAGE.LAST_SCREEN, '') !== 'home') storage.setItem(STORAGE.LAST_SCREEN, 'home')

      const rows = this.buildHomeRows().rows
      // Por padrão foca a primeira nota.
      let index = this.state.homeIndex
      if ((!index && !inPlace) || !isFocusable(rows[index])) {
        index = rows.findIndex((r) => r.kind === 'note' || r.kind === 'folder')
        if (index < 0) index = 0
      }
      this.state.homeIndex = index
      rows[index] = setRowSelected(rows[index], true)
      this.state.homeRows = rows

      if (!inPlace || !this.updateList('home', rows, index, 8)) {
        this.clearScreen()
        this.header('Cofre', '')
        this.createList('home', rows, index, homeItems(), 8, (i) => this.selectHome(i), (i) => this.activateHomeRow(i))
      }
      this.updateSubtitle()
    },

    /** Atualização vinda do celular: espera você parar de mexer e mantém a linha escolhida. */
    refreshHomeSoon() {
      cancel(this.state.homeTimer)
      this.state.homeTimer = after(300, () => {
        if (this.state.screen !== 'home') return
        if (this.state.keyboardActive || Date.now() - this.state.lastTouch < 1200) {
          this.refreshHomeSoon()
          return
        }
        const key = (x) => (x ? x.kind + '|' + (x.path || x.action || '') : '')
        const want = key(this.state.homeRows[this.state.homeIndex])
        const at = this.state.homeIndex
        let best = -1
        this.buildHomeRows().rows.forEach((x, i) => {
          if (key(x) === want && (best < 0 || Math.abs(i - at) < Math.abs(best - at))) best = i
        })
        if (best >= 0) this.state.homeIndex = best
        this.renderHome()
      })
    },

    selectHome(i) {
      this.state.lastTouch = Date.now()
      if (i === this.state.homeIndex || !isFocusable(this.state.homeRows[i])) return
      this.state.homeIndex = i
      this.paintSoon()
      storage.setItem(STORAGE.HOME_INDEX, i)
    },

    updateRow(rows, i, selected) {
      if (!rows[i] || !rows[i].bg || !this.state.list) return
      rows[i] = setRowSelected(rows[i], selected)
      try {
        this.state.list.setProperty(prop.UPDATE_ITEM, { index: i, item_data: rows[i] })
      } catch (e) {}
    },

    saveExpanded() {
      storage.setItem(STORAGE.EXPANDED, Object.keys(this.state.expanded).filter((p) => this.state.expanded[p]))
    },

    activateHomeRow(i) {
      const row = this.state.homeRows[i]
      if (!row) return
      if (row.kind === 'note') {
        const note = this.state.notes.find((n) => n.path === row.path)
        if (note) this.openNote(note)
      } else if (row.kind === 'folder') {
        // abre/recolhe a pasta; a linha continua no mesmo lugar
        if (this.state.expanded[row.path]) delete this.state.expanded[row.path]
        else this.state.expanded[row.path] = true
        this.saveExpanded()
        this.state.homeIndex = i
        this.renderHome()
      } else if (row.action === 'expand-all' || row.action === 'collapse-all') {
        const exp = {}
        if (row.action === 'expand-all') allFolderPaths(buildTree(this.state.notes)).forEach((p) => (exp[p] = true))
        this.state.expanded = exp
        this.saveExpanded()
        this.state.homeIndex = i
        this.renderHome()
      } else if (row.action === 'new-note') {
        this.createNote()
      } else if (row.action === 'refresh') {
        if (!online()) {
          showToast({ content: t('offline_cached') })
          return
        }
        showToast({ content: t('refreshing') })
        this.syncOutbox()
          .then(() => this.refreshList())
          .then((ok) => showToast({ content: ok === true ? t('refreshed') : ok ? errText(ok) : t('phone_no_answer') }))
      }
    },

    // ------------------------------------------------------------ abrir nota

    openNote(meta) {
      const path = safeText(meta.path)
      this.stashNote()
      const draft = draftGet(path)
      const cached = draft ? null : cacheGet(path)
      const source = draft || cached

      this.state.screen = 'note'
      storage.setItem(STORAGE.LAST_SCREEN, 'note')
      storage.setItem(STORAGE.LAST_NOTE_PATH, path)
      storage.setItem(STORAGE.LAST_NOTE_TITLE, safeText(meta.title))
      this.state.usage[path] = Date.now()
      storage.setItem(STORAGE.USAGE, this.state.usage)

      this.resetEditState()
      // o rascunho já traz o que ficou para enviar desta nota
      if (draft) this.takeFollowup(path)

      if (source) {
        this.state.note = normalizeNote(Object.assign({}, source, { path, title: meta.title || source.title }))
        if (draft) {
          // Rascunho de uma sessão interrompida: salva assim que possível.
          this.state.ops = Array.isArray(draft.ops) ? draft.ops : [{ t: 'replace', content: draft.content }]
          this.state.dirty = true
          this.state.changeSeq = 1
        }
        this.state.noteIndex = Number(storage.getItem(indexKey(path), 0) || 0)
        this.state.hideDone = this.defaultHide(this.state.note)
        this.renderNote()
        if (this.state.dirty) this.scheduleSave(300)
        else this.refreshOpenNote()
        return
      }

      if (!online()) {
        this.state.screen = 'message'
        this.message(meta.title || t('note'), t('not_downloaded'), COLOR.MUTED, t('back'), () => this.renderHome())
        return
      }

      this.message(meta.title || t('note'), t('opening'))
      this.state.screen = 'message'
      const seq = ++this.state.openSeq
      const still = () => seq === this.state.openSeq && this.state.screen === 'message'
      const known = this.noteMeta(path)
      this.api('NOTE_GET', { path, v: safeText(known && known.v) }, 15000)
        .then((data) => {
          const note = normalizeNote(Object.assign({}, data, { path, title: meta.title || data.title }))
          cacheSet(path, note)
          if (!still()) return // você saiu antes de terminar: só guarda para abrir rápido depois
          this.state.note = note
          this.state.screen = 'note'
          this.state.noteIndex = 0
          this.state.hideDone = this.defaultHide(note)
          this.renderNote()
        })
        .catch((e) => {
          if (!still()) return
          if (isMissingNoteError(e)) {
            this.noteWasDeleted(path)
            return
          }
          this.message(meta.title || t('note'), errText(e), COLOR.RED, t('retry'), () => this.openNote(meta))
        })
    },

    resetEditState() {
      this.state.session++
      this.state.ops = []
      this.state.changeSeq = 0
      this.state.dirty = false
      this.state.saveStatus = ''
      this.state.keepLines = {}
      this.state.rowLimit = NOTE_ROWS
      this.state.saveTimerSeq++
    },

    defaultHide(note) {
      const stored = storage.getItem(hideKey(note.path), null)
      if (stored === true || stored === false) return stored
      // Checklists grandes começam com as concluídas ocultas.
      let done = 0
      for (let i = 0; i < note.tasks.length; i++) if (note.tasks[i].checked) done++
      return note.tasks.length >= 15 && done > 0
    },

    /** Busca a versão do GitHub só se a lista indicar que a nota mudou. */
    refreshOpenNote() {
      const note = this.state.note
      if (!note || this.state.dirty || this.state.saving || outboxFor(note.path) || !online()) return
      const meta = this.noteMeta(note.path)
      if (meta && meta.v && note.v && meta.v === note.v) return // nada mudou: não gasta conexão
      const path = note.path
      this.api('NOTE_GET', { path, v: safeText(meta && meta.v) }, 15000)
        .then((data) => {
          if (!this.state.note || this.state.note.path !== path || this.state.dirty || this.state.saving) return
          const fresh = normalizeNote(Object.assign({}, data, { path, title: note.title }))
          cacheSet(path, fresh)
          if (fresh.content === this.state.note.content) {
            this.state.note.v = fresh.v
            return
          }
          this.state.note = fresh
          if (this.state.screen === 'note') this.renderNote()
        })
        .catch((e) => {
          if (isMissingNoteError(e)) this.noteWasDeleted(path)
        })
    },

    noteWasDeleted(path) {
      removeFromOutbox(path)
      this.dropLocal(path)
      this.state.notes = this.state.notes.filter((n) => n.path !== path)
      this.saveNotesList()
      if (this.state.note && this.state.note.path !== path) {
        showToast({ content: t('deleted_on_phone') }) // você já está em outra nota: não atrapalha
        return
      }
      this.resetEditState()
      showToast({ content: t('deleted_on_phone') })
      this.renderHome()
    },

    noteMeta(path) {
      return this.state.notes.find((n) => n.path === path) || null
    },

    // ------------------------------------------------------------ tela da nota

    /** jump=true: vai até a linha escolhida em vez de manter a rolagem. */
    renderNote(jump) {
      const note = this.state.note
      if (!note) {
        this.renderHome()
        return
      }
      const inPlace = !jump && this.state.screen === 'note' && this.state.listFor === note.path
      this.state.screen = 'note'

      const meta = this.noteMeta(note.path)
      const rows = buildNoteRows(note, this.state.hideDone, this.state.keepLines, meta && meta.fav, this.state.rowLimit)
      const index = clampIndex(this.state.noteIndex, rows.length - 1)
      this.state.noteIndex = index
      rows[index] = setRowSelected(rows[index], true)
      this.state.rows = rows

      if (!inPlace || !this.updateList(note.path, rows, index, 5)) {
        this.clearScreen()
        this.header(note.title || t('note'), '')
        this.createList(note.path, rows, index, noteItems(), 5, (i) => this.selectNoteRow(i), (i) => this.activateNoteRow(i))
      }
      this.updateSubtitle()
    },

    selectNoteRow(i) {
      this.state.lastTouch = Date.now()
      if (i === this.state.noteIndex || !this.state.rows[i]) return
      this.state.noteIndex = i
      this.paintSoon()
      if (this.state.note) storage.setItem(indexKey(this.state.note.path), i)
    },

    activateNoteRow(i) {
      const row = this.state.rows[i]
      if (!row) return
      if (row.kind === 'task') this.toggleTask(i)
      else if (row.action === 'add-task') this.addTask()
      else if (row.action === 'append-text') this.appendText()
      else if (row.action === 'edit-all') this.editAll()
      else if (row.action === 'fav') this.toggleFav(this.state.note.path)
      else if (row.action === 'delete') this.confirmDelete(this.state.note.path, 'note')
      else if (row.action === 'more') {
        this.state.rowLimit += NOTE_ROWS
        this.state.noteIndex = i
        this.renderNote()
      } else if (row.action === 'toggle-done') {
        this.state.hideDone = !this.state.hideDone
        this.state.keepLines = {}
        storage.setItem(hideKey(this.state.note.path), this.state.hideDone)
        this.state.noteIndex = i
        this.renderNote()
      }
    },

    toggleTask(rowIndex) {
      const note = this.state.note
      const row = this.state.rows[rowIndex]
      if (!note || !row || row.kind !== 'task') return

      const lines = note.content.split('\n')
      const m = safeText(lines[row.lineIndex]).match(TASK_RE)
      if (!m) return
      const checked = m[2].toLowerCase() !== 'x'
      lines[row.lineIndex] = m[1] + (checked ? '[x]' : '[ ]') + m[3]
      note.content = lines.join('\n')
      for (let i = 0; i < note.tasks.length; i++) {
        if (note.tasks[i].line === row.lineIndex) note.tasks[i].checked = checked
      }
      // Continua visível mesmo com "ocultar concluídas" — permite desfazer.
      this.state.keepLines[row.lineIndex] = true

      const updated = Object.assign({}, row, {
        checked,
        box: checked ? THEME.box : 'ui/box_off.png',
      })
      this.state.rows[rowIndex] = updated
      try {
        this.state.list.setProperty(prop.UPDATE_ITEM, { index: rowIndex, item_data: updated })
      } catch (e) {
        this.renderNote(true)
      }

      this.changed({ t: 'toggle', text: safeText(m[3]).trim(), checked })
    },

    keyboard(initial, done, cancelled) {
      if (this.state.keyboardActive) return
      this.state.keyboardActive = true
      createKeyboard({
        inputType: inputType.CHAR,
        text: safeText(initial),
        onComplete: (kb, result) => {
          this.state.keyboardActive = false
          deleteKeyboard()
          const text = result && typeof result.data !== 'undefined' ? safeText(result.data) : ''
          after(10, () => done(text))
        },
        onCancel: () => {
          this.state.keyboardActive = false
          deleteKeyboard()
          if (cancelled) after(10, cancelled)
        },
      })
    },

    addTask() {
      if (!this.state.note) return
      this.keyboard('', (text) => {
        const value = text.trim()
        if (!value) return
        this.appendAndShow('- [ ] ' + value)
      })
    },

    appendText() {
      if (!this.state.note) return
      this.keyboard('', (text) => {
        const value = text.trim()
        if (!value) return
        this.appendAndShow(value)
      })
    },

    appendAndShow(line) {
      const note = this.state.note
      this.state.note = normalizeNote(Object.assign({}, note, { content: appendLine(note.content, line) }))
      const meta = this.noteMeta(note.path)
      const rows = buildNoteRows(this.state.note, this.state.hideDone, this.state.keepLines, meta && meta.fav, this.state.rowLimit)
      // Rola até a linha recém-adicionada (antes dos botões finais).
      this.state.noteIndex = Math.max(0, rows.length - 6)
      this.renderNote(true)
      this.changed({ t: 'append', line })
    },

    editAll() {
      const note = this.state.note
      if (!note) return
      this.keyboard(note.content, (text) => {
        if (text === note.content) return
        this.state.note = normalizeNote(Object.assign({}, note, { content: text }))
        this.state.keepLines = {}
        this.renderNote()
        this.changed({ t: 'replace', content: text })
      })
    },

    // ------------------------------------------------------------ favoritos

    toggleFav(path) {
      const meta = this.noteMeta(path)
      if (!meta) return
      if (!online()) {
        showToast({ content: t('fav_needs_phone') })
        return
      }
      const want = !meta.fav
      this.api('NOTE_FAV', { path, fav: want }, 15000)
        .then(() => {
          meta.fav = want
          this.saveNotesList()
          showToast({ content: want ? t('fav_added') : t('fav_removed') })
          if (this.state.screen === 'note' && this.state.note && this.state.note.path === path) this.renderNote()
          else if (this.state.screen === 'home') this.renderHome()
        })
        .catch((e) => showToast({ content: errText(e, 'failed') }))
    },

    // ------------------------------------------------------------ salvamento automático

    changed(op) {
      this.state.ops.push(op)
      this.state.changeSeq++
      this.state.dirty = true
      this.setSaveStatus(t('edited'))
      this.scheduleSave(AUTOSAVE_MS)
    },

    scheduleSave(ms) {
      const seq = ++this.state.saveTimerSeq
      after(ms, () => {
        if (seq === this.state.saveTimerSeq) this.saveNow()
      })
    },

    writeDraft() {
      const note = this.state.note
      if (!note || !this.state.dirty) return
      draftSet(note.path, { path: note.path, title: note.title, content: note.content, v: note.v, ops: this.state.ops })
    },

    saveNow() {
      const note = this.state.note
      if (!note || !this.state.dirty) return Promise.resolve(true)
      if (this.state.saving) {
        this.state.resave = true
        return Promise.resolve(false)
      }

      if (!online()) {
        this.queueOffline()
        return Promise.resolve(false)
      }

      // Rascunho em arquivo só na hora de enviar (e não a cada toque):
      // se o app fechar no meio do envio, nada se perde.
      this.writeDraft()

      const path = note.path
      if (this.state.syncPath === path) {
        this.scheduleSave(800) // a fila offline está enviando esta mesma nota
        return Promise.resolve(false)
      }
      const session = this.state.session
      const sentContent = note.content
      const sentSeq = this.state.changeSeq
      const sentOps = this.state.ops.slice()
      const outboxItem = outboxFor(path)
      // Se havia alterações offline desta nota, a base é a mais antiga.
      const base = outboxItem ? outboxItem.baseV : note.v
      const allOps = outboxItem ? (outboxItem.ops || []).concat(sentOps) : sentOps

      this.state.saving = true
      this.state.sentCount = sentOps.length
      this.state.inflight = { path, title: note.title, content: sentContent, base, ops: sentOps, allOps, session }
      this.setSaveStatus(t('saving'))

      return this.pushSave(path, sentContent, base, allOps, 0)
        .then((res) => {
          this.state.saving = false
          this.state.inflight = null
          removeFromOutbox(path)

          // Se o usuário saiu desta nota enquanto salvava, só atualiza o cache.
          const current = this.state.note && this.state.note.path === path ? this.state.note : null
          const remaining = !current ? [] : session === this.state.session ? this.state.ops.slice(sentOps.length) : this.state.ops
          let finalContent = res.content
          if (remaining.length) finalContent = rebase(res.content, remaining)

          cacheSet(path, { path, title: note.title, content: res.content, v: res.v })

          if (!current) {
            draftDel(path)
            // Alterações feitas durante o salvamento, antes de sair da nota.
            const f = this.takeFollowup(path)
            if (f && f.ops.length) {
              this.queueItem(path, f.title, rebase(res.content, f.ops), res.v, f.ops)
            }
            this.updateNoteMeta(path, res)
            if (this.state.note && this.state.dirty) this.scheduleSave(400) // outra nota esperando a vez
            this.syncOutbox()
            return true
          }

          current.v = res.v
          this.state.ops = remaining
          if (session === this.state.session ? this.state.changeSeq === sentSeq : !remaining.length) {
            this.state.dirty = false
            draftDel(path)
          }

          if (finalContent !== current.content) {
            // A nota tinha mudado em outro aparelho: mostra a versão combinada.
            this.state.note = normalizeNote(Object.assign({}, current, { content: finalContent }))
            if (this.state.screen === 'note') this.renderNote()
            showToast({ content: t('merged') })
          }

          this.updateNoteMeta(path, res)
          this.setSaveStatus(this.state.dirty ? t('edited') : t('saved'))

          if (this.state.dirty || this.state.resave) {
            this.state.resave = false
            this.scheduleSave(400)
          }
          return true
        })
        .catch((e) => {
          this.state.saving = false
          this.state.inflight = null
          if (isMissingNoteError(e)) {
            this.noteWasDeleted(path)
            return false
          }
          if (this.state.note && this.state.note.path === path) {
            if (session !== this.state.session) this.state.ops = sentOps.concat(this.state.ops)
            this.queueOffline()
          } else {
            // Saiu da nota durante o envio: guarda tudo para sincronizar depois.
            const f = this.takeFollowup(path)
            const extra = f ? f.ops : []
            this.queueItem(path, note.title, rebase(sentContent, extra), base, allOps.concat(extra), true)
            draftDel(path)
            if (this.state.note && this.state.dirty) this.scheduleSave(400)
          }
          return false
        })
    },

    /** Envia ao GitHub; em conflito, reaplica as operações na versão nova e tenta de novo. */
    pushSave(path, content, baseV, ops, attempt) {
      return this.api('NOTE_SAVE', { path, content, baseV: baseV || '' }, 20000).then((r) => {
        if (r && r.conflict) {
          if (attempt >= 2) return this.pushSave(path, content, '', ops, attempt + 1)
          const merged = rebase(r.content, ops)
          return this.pushSave(path, merged, r.v, ops, attempt + 1)
        }
        return { content, v: safeText(r && r.v) }
      })
    },

    takeFollowup(path) {
      const f = this.state.followup
      if (!f || f.path !== path) return null
      this.state.followup = null
      return f
    },

    /**
     * Coloca/mescla uma edição na fila offline.
     * replaceAll=true quando ops já inclui as operações que estavam na fila.
     */
    queueItem(path, title, content, baseV, ops, replaceAll) {
      const items = getOutbox()
      const item = items.find((i) => i && i.path === path)
      if (item) {
        item.content = content
        item.ops = replaceAll ? ops.slice() : (item.ops || []).concat(ops)
        if (replaceAll) item.baseV = baseV || ''
      } else {
        items.push({ type: 'save', path, title, content, baseV: baseV || '', ops: ops.slice() })
      }
      setOutbox(items)
      cacheSet(path, { path, title, content, v: baseV || '' })
    },

    /** Guarda a edição atual na fila offline (com a base e as operações). */
    queueOffline() {
      const note = this.state.note
      if (!note) return
      this.queueItem(note.path, note.title, note.content, note.v, this.state.ops)
      draftDel(note.path)
      this.state.ops = []
      this.state.dirty = false
      this.updateNoteMeta(note.path, null)
      this.setSaveStatus(t('pending_offline'))
    },

    /** Envia a fila offline, uma nota por vez. */
    syncOutbox() {
      if (this.state.syncing || !online() || !getOutbox().length) return Promise.resolve(true)
      this.state.syncing = true
      this.updateSubtitle()

      const step = () => {
        const items = getOutbox()
        // Nota aberta e sendo editada agora: o salvamento automático cuida dela.
        const item = items.find((i) => !(this.state.note && this.state.dirty && i.path === this.state.note.path) && !(this.state.inflight && this.state.inflight.path === i.path))
        if (!item || !online()) {
          this.state.syncing = false
          this.updateSubtitle()
          return Promise.resolve(true)
        }
        const sent = (item.ops || []).slice()
        this.state.syncPath = item.path
        return this.pushSave(item.path, item.content, item.baseV, sent, 0)
          .then((res) => {
            this.state.syncPath = ''
            const now = outboxFor(item.path)
            const extra = now ? (now.ops || []).slice(sent.length) : []
            if (extra.length) {
              // você editou de novo enquanto enviava: o que falta continua na fila
              now.ops = extra
              now.baseV = res.v
              now.content = rebase(res.content, extra)
              setOutbox(getOutbox())
              cacheSet(item.path, { path: item.path, title: item.title, content: now.content, v: res.v })
              return step()
            }
            removeFromOutbox(item.path)
            cacheSet(item.path, { path: item.path, title: item.title, content: res.content, v: res.v })
            if (this.state.note && this.state.note.path === item.path && !this.state.dirty) {
              const changed = this.state.note.content !== res.content
              this.state.note = normalizeNote(Object.assign({}, this.state.note, res))
              if (changed && this.state.screen === 'note') this.renderNote()
              this.setSaveStatus(t('saved'))
            }
            this.updateNoteMeta(item.path, res)
            return step()
          })
          .catch((e) => {
            this.state.syncPath = ''
            if (isMissingNoteError(e)) {
              removeFromOutbox(item.path)
              this.dropLocal(item.path)
              showToast({ content: t('pending_deleted') })
              return step()
            }
            this.state.syncing = false
            this.updateSubtitle()
            return false
          })
      }
      return step()
    },

    /** Atualiza a contagem de tarefas da nota na lista inicial sem ir ao celular. */
    updateNoteMeta(path, res) {
      const n = this.state.notes.find((x) => x.path === path)
      if (!n) return
      const content = res && res.content !== undefined ? res.content : this.state.note && this.state.note.content
      const tasks = parseTasks(content)
      let done = 0
      for (let i = 0; i < tasks.length; i++) if (tasks[i].checked) done++
      if (n.tasks === tasks.length && n.completed === done && (!res || !res.v || n.v === res.v)) return
      n.tasks = tasks.length
      n.completed = done
      if (res && res.v) n.v = res.v
      this.saveNotesList()
      if (this.state.screen === 'home') this.refreshHomeSoon()
    },

    /** Antes de trocar de nota ou de tela: salva ou guarda o que falta enviar. */
    stashNote() {
      if (this.state.note) {
        this.persistPosition()
        if (this.state.dirty) {
          this.state.saveTimerSeq++
          const fl = this.state.inflight
          if (fl && fl.path === this.state.note.path) {
            // O envio em andamento não contém as últimas mudanças: guarda para depois.
            const ops = fl.session === this.state.session ? this.state.ops.slice(this.state.sentCount || 0) : this.state.ops
            this.state.followup = { path: fl.path, title: this.state.note.title, ops }
            this.state.ops = ops
            this.writeDraft()
          } else if (this.state.saving || this.state.syncPath === this.state.note.path) {
            this.queueOffline() // outra nota está sendo enviada: esta vai pela fila
          } else {
            this.saveNow()
          }
        }
      }
      this.state.note = null
      this.state.dirty = false
    },

    leaveNote() {
      this.renderHome()
    },

    persistPosition() {
      storage.setItem(STORAGE.HOME_INDEX, this.state.homeIndex || 0)
      if (this.state.note) storage.setItem(indexKey(this.state.note.path), this.state.noteIndex || 0)
    },

    // ------------------------------------------------------------ criar

    addNoteToList(r) {
      let note = this.state.notes.find((n) => n.path === r.path)
      if (!note) {
        note = {
          path: safeText(r.path),
          title: safeText(r.title),
          folder: safeText(r.folder),
          tasks: Number(r.tasks || 0),
          completed: Number(r.completed || 0),
          v: safeText(r.v),
          size: 0,
          fav: false,
          color: (r.folder && this.state.folderColors[r.folder]) || '',
        }
        this.state.notes = sortByTitle(this.state.notes.concat([note]))
        // abre a pasta onde a nota foi criada, para ela aparecer na lista
        let f = note.folder
        while (f) {
          this.state.expanded[f] = true
          f = f.indexOf('/') >= 0 ? f.slice(0, f.lastIndexOf('/')) : ''
        }
        this.saveExpanded()
        this.saveNotesList()
      }
      return note
    },

    /** Nova nota: primeiro o nome, depois o texto inicial (pode cancelar para criar vazia). */
    createNote() {
      if (!online()) {
        showToast({ content: t('create_needs_phone') })
        return
      }
      showToast({ content: t('type_title') })
      this.keyboard('', (text) => {
        const title = text.trim()
        if (!title) return
        const finish = (content) => {
          showToast({ content: t('creating') })
          this.api('NOTE_CREATE', { title, content: content || '' }, 20000)
            .then((r) => {
              cacheSet(r.path, { path: r.path, title: r.title, content: content || '', v: safeText(r.v) })
              const note = this.addNoteToList(r)
              // só abre sozinha se você continuou na lista
              if (this.state.screen !== 'home' || this.state.keyboardActive) return
              this.state.homeIndex = 0
              this.openNote(note)
            })
            .catch((e) => showToast({ content: errText(e, 'create_error') }))
        }
        after(350, () => {
          showToast({ content: t('type_text') })
          this.keyboard(
            '',
            (body) => finish(body.trim()),
            () => finish('')
          )
        })
      })
    },

    // ------------------------------------------------------------ opções / apagar

    /** Segurar SELECT numa nota: favoritar ou apagar. */
    noteOptions(path) {
      const meta = this.noteMeta(path)
      if (!meta) return
      this.state.target = meta
      this.state.returnTo = 'home'
      this.state.chooseTitle = meta.title
      this.state.chooseSub = meta.folder || t('options')
      this.state.choices = [
        {
          label: meta.fav ? t('unfav_btn') : t('fav_btn'),
          color: THEME.accent,
          run: () => {
            this.renderHome()
            this.toggleFav(path)
          },
        },
        {
          label: isArchivedPath(path) ? t('unarchive_btn') : t('archive_btn'),
          color: 0x6b6b78,
          run: () => this.executeArchive(path, !isArchivedPath(path)),
        },
        { label: t('delete_opt'), color: COLOR.DANGER, run: () => this.confirmDelete(path, 'home') },
        { label: t('cancel'), color: 0x3a3a44, run: () => this.closeChoose() },
      ]
      this.state.choice = 0
      this.renderChoose()
    },

    confirmDelete(path, returnTo) {
      const meta = this.noteMeta(path)
      if (!meta) return
      this.state.target = meta
      this.state.returnTo = returnTo || 'home'
      this.state.chooseTitle = t('delete_q')
      this.state.chooseSub = t('to_trash')
      this.state.chooseBody = meta.title
      this.state.choices = [
        { label: t('delete_btn'), color: COLOR.DANGER, run: () => this.executeDelete() },
        { label: t('cancel'), color: THEME.accent, run: () => this.closeChoose() },
      ]
      this.state.choice = 1 // Cancelar já vem selecionado
      this.renderChoose()
    },

    renderChoose() {
      this.clearScreen()
      this.state.screen = 'choose'
      this.header(this.state.chooseTitle, this.state.chooseSub)
      const n = this.state.choices.length
      if (this.state.chooseBody && n === 2) {
        this.add(widget.TEXT, {
          x: 60,
          y: 110,
          w: 360,
          h: 100,
          text: safeText(this.state.chooseBody),
          color: COLOR.TEXT,
          text_size: 24,
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.WRAP,
        })
      }
      const top = n === 2 ? 228 : 120
      this.state.choices.forEach((c, i) => {
        const on = this.state.choice === i
        this.add(widget.BUTTON, {
          x: 105,
          y: top + i * 78,
          w: 270,
          h: 64,
          radius: 22,
          text: (on ? '●  ' : '') + c.label,
          color: COLOR.TEXT,
          text_size: 21,
          normal_color: on ? c.color : COLOR.NEUTRAL,
          press_color: c.color,
          click_func: () => this.later(() => this.pickChoice(i)),
        })
      })
    },

    pickChoice(i) {
      const c = this.state.choices[i]
      this.state.chooseBody = ''
      if (c) c.run()
    },

    closeChoose() {
      this.state.chooseBody = ''
      this.state.target = null
      if (this.state.returnTo === 'note' && this.state.note) this.renderNote()
      else this.renderHome()
    },

    executeArchive(path, on) {
      const meta = this.noteMeta(path)
      this.state.target = null
      if (!meta) {
        this.renderHome()
        return
      }
      if (!online()) {
        showToast({ content: t('archive_needs_phone') })
        this.closeChoose()
        return
      }
      if (outboxFor(path)) {
        showToast({ content: t('archive_pending') })
        this.closeChoose()
        return
      }
      this.message('Cofre', t('archiving'))
      this.state.screen = 'message'
      this.api('NOTE_ARCHIVE', { path, on }, 20000)
        .then((r) => {
          const dest = safeText(r && r.path) || path
          const cached = cacheGet(path)
          this.dropLocal(path)
          if (cached) cacheSet(dest, Object.assign({}, cached, { path: dest }))
          meta.path = dest
          meta.folder = dest.indexOf('/') >= 0 ? dest.slice(0, dest.lastIndexOf('/')) : ''
          meta.archived = on
          if (this.state.usage[path]) {
            this.state.usage[dest] = this.state.usage[path]
            delete this.state.usage[path]
            storage.setItem(STORAGE.USAGE, this.state.usage)
          }
          this.saveNotesList()
          showToast({ content: on ? t('archived_ok') : t('unarchived_ok') })
          if (this.state.screen === 'home') this.refreshHomeSoon()
          if (this.state.screen !== 'message') return
          this.state.homeIndex = 0
          this.renderHome()
        })
        .catch((e) => {
          showToast({ content: errText(e, 'failed') })
          if (this.state.screen === 'message') this.closeChoose()
        })
    },

    executeDelete() {
      const note = this.state.target
      this.state.target = null
      if (!note) {
        this.renderHome()
        return
      }
      if (!online()) {
        showToast({ content: t('delete_needs_phone') })
        this.closeChoose()
        return
      }
      this.message('Cofre', t('deleting'))
      this.state.screen = 'message'
      this.api('NOTE_DELETE', { path: note.path }, 20000)
        .then(() => {
          removeFromOutbox(note.path)
          this.dropLocal(note.path)
          if (this.state.note && this.state.note.path === note.path) {
            this.resetEditState()
            this.state.note = null
          }
          this.state.notes = this.state.notes.filter((n) => n.path !== note.path)
          this.saveNotesList()
          showToast({ content: t('moved_trash') })
          if (this.state.screen === 'home') this.refreshHomeSoon()
          if (this.state.screen !== 'message') return
          this.state.homeIndex = 0
          this.renderHome()
        })
        .catch((e) => {
          showToast({ content: errText(e, 'delete_error') })
          if (this.state.screen === 'message') this.closeChoose()
        })
    },
  })
)
