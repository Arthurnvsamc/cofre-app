// Lógica do lado do celular (roda no app Zepp). Fala com o repositório do Cofre no GitHub.
// Mesmo "contrato" do antigo Obsidian Bridge: NOTES_LIST, NOTE_GET, NOTE_SAVE, NOTE_CREATE,
// NOTE_DELETE — mais NOTE_FAV (favoritos).
// Não depende de APIs do Zepp: fetch, configurações e armazenamento são injetados (testável no Node).

import { b64ToBytes, utf8Decode } from './md'

const META = '.cofre/meta.json'
const HUMAN = {
  401: 'Token inválido ou expirado',
  403: 'Sem permissão no repositório',
  404: 'Repositório ou branch não encontrado',
}
const hidden = (p) => p.split('/').some((s) => s.charAt(0) === '.')
const baseName = (p) => p.split('/').pop()
const noteTitle = (p) => baseName(p).replace(/\.md$/i, '')
const ARCH = 'Arquivo'
const ARCH_RE = /^Arquivo\//
const dirName = (p) => (p.indexOf('/') >= 0 ? p.slice(0, p.lastIndexOf('/')) : '')
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|#^[\]]/g, '').replace(/\s+/g, ' ').trim()
const TASK_RE = /^\s*[-*+]\s+\[([ xX])\]/

export function countTasks(text) {
  let tasks = 0
  let done = 0
  let fence = false
  const lines = String(text || '').split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) {
      fence = !fence
      continue
    }
    if (fence) continue
    const m = TASK_RE.exec(lines[i])
    if (m) {
      tasks++
      if (m[1] !== ' ') done++
    }
  }
  return { tasks, done }
}

export function createCofre({ fetch, getSetting, store }) {
  function cfg() {
    const g = (k, d) => String(getSetting(k) || d || '').trim()
    const c = { owner: g('owner'), repo: g('repo'), branch: g('branch', 'main') || 'main', token: g('token'), folder: g('folder'), accent: g('accent') }
    c.folder = c.folder.split('/').map(safeName).filter(Boolean).join('/')
    if (!c.owner || !c.repo || !c.token) throw new Error('Configure o Cofre no app Zepp (Perfil → T-Rex 3 → Apps → Cofre).')
    return c
  }

  async function gh(c, path, method, body) {
    const headers = {
      Authorization: 'Bearer ' + c.token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'cofre-relogio',
    }
    if (body) headers['Content-Type'] = 'application/json'
    const res = await fetch({
      url: 'https://api.github.com/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo) + path,
      method: method || 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    })
    let data = res && res.body
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data)
      } catch (e) {}
    }
    const status = res && typeof res.status === 'number' ? res.status : 0
    if (!(status >= 200 && status < 300)) {
      const err = new Error(HUMAN[status] || (status ? 'Erro do GitHub (' + status + ')' : 'Sem internet no celular'))
      err.status = status
      throw err
    }
    return data
  }

  async function snapshot(c) {
    const ref = await gh(c, '/git/ref/heads/' + encodeURIComponent(c.branch))
    const head = ref.object.sha
    const commit = await gh(c, '/git/commits/' + head)
    const tree = await gh(c, '/git/trees/' + commit.tree.sha + '?recursive=1')
    const all = {}
    for (let i = 0; i < tree.tree.length; i++) {
      const e = tree.tree[i]
      if (e.type === 'blob') all[e.path] = e
    }
    return { head, treeSha: commit.tree.sha, all }
  }

  async function readBlob(c, sha) {
    const b = await gh(c, '/git/blobs/' + sha)
    return utf8Decode(b64ToBytes(b.content))
  }

  // Grava várias mudanças num único commit. changes: [{path, content} | {path, sha} | {path, del:true}]
  // Se outro aparelho salvou no meio, lança erro com retry=true.
  async function commit(c, snap, changes, message) {
    const tree = []
    const out = {}
    for (let i = 0; i < changes.length; i++) {
      const ch = changes[i]
      if (ch.del) {
        tree.push({ path: ch.path, mode: '100644', type: 'blob', sha: null })
        continue
      }
      let sha = ch.sha
      if (!sha) sha = (await gh(c, '/git/blobs', 'POST', { content: ch.content, encoding: 'utf-8' })).sha
      out[ch.path] = sha
      tree.push({ path: ch.path, mode: (snap.all[ch.path] && snap.all[ch.path].mode) || '100644', type: 'blob', sha })
    }
    const nt = await gh(c, '/git/trees', 'POST', { base_tree: snap.treeSha, tree })
    const nc = await gh(c, '/git/commits', 'POST', { message: 'relógio: ' + message, tree: nt.sha, parents: [snap.head] })
    try {
      await gh(c, '/git/refs/heads/' + encodeURIComponent(c.branch), 'PATCH', { sha: nc.sha, force: false })
    } catch (e) {
      if (e.status === 422 || e.status === 409) e.retry = true
      throw e
    }
    return out
  }

  // Tenta de novo (até 3x) se outro aparelho salvar ao mesmo tempo.
  async function withRetry(fn) {
    let last
    for (let i = 0; i < 3; i++) {
      try {
        return await fn()
      } catch (e) {
        last = e
        if (!e.retry) throw e
      }
    }
    throw last
  }

  async function readMeta(c, snap) {
    const e = snap.all[META]
    if (!e) return { fav: {}, color: {} }
    const cache = store.get('meta') || {}
    if (cache.sha === e.sha && cache.data) return cache.data
    let data = { fav: {}, color: {} }
    try {
      data = JSON.parse(await readBlob(c, e.sha))
    } catch (err) {}
    data = { fav: data.fav || {}, color: data.color || {}, accent: data.accent || null, order: data.order || {}, sort: data.sort || null }
    store.set('meta', { sha: e.sha, data })
    return data
  }

  function colorFor(meta, path) {
    let p = path
    while (p) {
      const e = meta.color[p]
      if (e && e.c) return e.c
      p = dirName(p)
    }
    return ''
  }

  // ---------------------------------------------------------------- ações
  async function list() {
    const c = cfg()
    const snap = await snapshot(c)
    const meta = await readMeta(c, snap)
    const paths = Object.keys(snap.all).filter((p) => /\.md$/i.test(p) && !hidden(p))
    // contagem de tarefas guardada por versão do arquivo: só baixa o que mudou
    const idx = store.get('idx') || {}
    const next = {}
    const todo = []
    paths.forEach((p) => {
      const sha = snap.all[p].sha
      if (idx[p] && idx[p].v === sha) next[p] = idx[p]
      else todo.push(p)
    })
    let k = 0
    const worker = async () => {
      while (k < todo.length) {
        const p = todo[k++]
        try {
          const text = await readBlob(c, snap.all[p].sha)
          const n = countTasks(text)
          next[p] = { v: snap.all[p].sha, tasks: n.tasks, done: n.done, size: text.length }
        } catch (e) {}
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()])
    store.set('idx', next)
    const notes = paths
      .filter((p) => next[p])
      .map((p) => ({
        path: p,
        title: noteTitle(p),
        folder: dirName(p),
        v: next[p].v,
        tasks: next[p].tasks,
        completed: next[p].done,
        size: next[p].size,
        fav: !!(meta.fav[p] && meta.fav[p].on),
        archived: ARCH_RE.test(p),
        color: colorFor(meta, p),
      }))
    // cor de todas as pastas (inclusive as que só têm subpastas)
    const folderColors = {}
    paths.forEach((p) => {
      let f = dirName(p)
      while (f && folderColors[f] === undefined) {
        folderColors[f] = colorFor(meta, f)
        f = dirName(f)
      }
    })
    const webAccent = meta.accent && /^#[0-9a-f]{6}$/i.test(meta.accent.c || '') ? meta.accent.c : ''
    const accent = /^#[0-9a-f]{6}$/i.test(c.accent) ? c.accent : webAccent || '#7c5cff'
    // ordem personalizada (só as listas não vazias) e modo de ordenação, iguais aos do app web
    const order = {}
    Object.keys(meta.order || {}).forEach((k) => {
      const e = meta.order[k]
      if (e && Array.isArray(e.list) && e.list.length) order[k] = e.list
    })
    const sortMode = meta.sort && ['custom', 'alpha', 'recent'].indexOf(meta.sort.mode) >= 0 ? meta.sort.mode : 'custom'
    return { ok: true, notes, folderColors, accent, order, sort: sortMode }
  }

  // Com a versão (sha) que a lista já trouxe, basta 1 pedido ao GitHub em vez de 4.
  async function get(path, v) {
    const c = cfg()
    if (v && /^[0-9a-f]{40}$/.test(v)) {
      try {
        return { ok: true, path, title: noteTitle(path), content: await readBlob(c, v), v }
      } catch (e) {
        if (e.status !== 404 && e.status !== 422) throw e
      }
    }
    const snap = await snapshot(c)
    const e = snap.all[path]
    if (!e) throw new Error('Nota não encontrada')
    return { ok: true, path, title: noteTitle(path), content: await readBlob(c, e.sha), v: e.sha }
  }

  // Salva. Se a nota mudou em outro lugar desde baseV, devolve {conflict} com a versão nova
  // para o relógio reaplicar as marcações por cima (como o app antigo fazia).
  async function save(path, content, baseV) {
    const c = cfg()
    return withRetry(async () => {
      const snap = await snapshot(c)
      const e = snap.all[path]
      if (!e) throw new Error('Nota não encontrada')
      if (baseV && e.sha !== baseV) return { conflict: true, content: await readBlob(c, e.sha), v: e.sha }
      const out = await commit(c, snap, [{ path, content }], 'editou "' + noteTitle(path) + '"')
      return { ok: true, v: out[path] }
    })
  }

  async function create(title, content, exactPath) {
    const c = cfg()
    const name = safeName(title)
    if (!name && !exactPath) throw new Error('Nome vazio')
    const path = exactPath || (c.folder ? c.folder + '/' : '') + name + '.md'
    return withRetry(async () => {
      const snap = await snapshot(c)
      if (snap.all[path]) {
        if (exactPath) return { ok: true, path, title: noteTitle(path), folder: dirName(path), v: snap.all[path].sha, existed: true }
        throw new Error('Já existe uma nota com esse nome.')
      }
      const text = content || ''
      const out = await commit(c, snap, [{ path, content: text }], 'criou "' + noteTitle(path) + '"')
      const n = countTasks(text)
      return { ok: true, path, title: noteTitle(path), folder: dirName(path), v: out[path], tasks: n.tasks, completed: n.done }
    })
  }

  // Apagar = mover para .trash/ (mesma lixeira do Obsidian); some da lista, mas dá para recuperar.
  async function remove(path) {
    const c = cfg()
    return withRetry(async () => {
      const snap = await snapshot(c)
      const e = snap.all[path]
      if (!e) return { ok: true }
      let dest = '.trash/' + baseName(path)
      if (snap.all[dest]) dest = '.trash/' + noteTitle(path) + ' ' + Date.now() + '.md'
      await commit(c, snap, [{ path, del: true }, { path: dest, sha: e.sha }], 'moveu "' + noteTitle(path) + '" para a lixeira')
      return { ok: true }
    })
  }

  // Arquivar = mover para Arquivo/<caminho> (igual ao app web); desarquivar = voltar ao caminho de origem.
  // Favorito e cor da nota acompanham a mudança no .cofre/meta.json.
  async function archive(path, on) {
    const c = cfg()
    return withRetry(async () => {
      const snap = await snapshot(c)
      const e = snap.all[path]
      if (!e) throw new Error('Nota não encontrada')
      if (on === ARCH_RE.test(path)) return { ok: true, path, v: e.sha }
      const want = on ? ARCH + '/' + path : path.slice(ARCH.length + 1)
      let dest = want
      for (let i = 2; snap.all[dest]; i++) dest = want.replace(/\.md$/i, '') + ' ' + i + '.md'
      const changes = [{ path, del: true }, { path: dest, sha: e.sha }]
      const me = snap.all[META]
      if (me) {
        try {
          const data = JSON.parse(await readBlob(c, me.sha))
          let touched = false
          ;['fav', 'color'].forEach((k) => {
            if (data[k] && data[k][path] !== undefined) {
              data[k][dest] = data[k][path]
              delete data[k][path]
              touched = true
            }
          })
          if (touched) changes.push({ path: META, content: JSON.stringify(data, null, 1) })
        } catch (err) {}
      }
      await commit(c, snap, changes, (on ? 'arquivou "' : 'desarquivou "') + noteTitle(path) + '"')
      store.set('meta', null)
      return { ok: true, path: dest, v: e.sha, archived: on }
    })
  }

  // Favoritar/desfavoritar: grava em .cofre/meta.json (o app web lê o mesmo arquivo).
  async function setFav(path, on) {
    const c = cfg()
    return withRetry(async () => {
      const snap = await snapshot(c)
      const e = snap.all[META]
      let data = { fav: {}, color: {} }
      if (e) {
        try {
          data = JSON.parse(await readBlob(c, e.sha))
        } catch (err) {}
      }
      data.fav = data.fav || {}
      data.color = data.color || {}
      data.fav[path] = { on: !!on, t: Date.now() }
      const text = JSON.stringify(data, null, 1)
      const out = await commit(c, snap, [{ path: META, content: text }], (on ? 'favoritou "' : 'desfavoritou "') + noteTitle(path) + '"')
      store.set('meta', { sha: out[META], data })
      return { ok: true, fav: !!on }
    })
  }

  return {
    async handle(method, p) {
      p = p || {}
      switch (method) {
        case 'NOTES_LIST':
          return list()
        case 'NOTE_GET':
          if (!p.path) throw new Error('NOTE_GET sem path')
          return get(p.path, String(p.v || ''))
        case 'NOTE_SAVE':
          if (!p.path) throw new Error('NOTE_SAVE sem path')
          return save(p.path, typeof p.content === 'string' ? p.content : '', p.baseV || '')
        case 'NOTE_CREATE':
          return create(p.title, p.content || '')
        case 'NOTE_DELETE':
          if (!p.path) throw new Error('NOTE_DELETE sem path')
          return remove(p.path)
        case 'NOTE_ARCHIVE':
          if (!p.path) throw new Error('NOTE_ARCHIVE sem path')
          return archive(p.path, !!p.on)
        case 'NOTE_FAV':
          if (!p.path) throw new Error('NOTE_FAV sem path')
          return setFav(p.path, !!p.fav)
        default:
          throw new Error('Método desconhecido: ' + method)
      }
    },
  }
}
