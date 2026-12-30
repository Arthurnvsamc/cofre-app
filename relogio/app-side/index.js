// Roda no celular, dentro do app Zepp: liga o relógio ao repositório do Cofre no GitHub.
import { BaseSideService, settingsLib } from '@zeppos/zml/base-side'
import { createCofre } from './cofre'

// pequeno armazenamento persistente (contagem de tarefas por versão, cache dos favoritos/cores)
const store = {
  get(k) {
    try {
      const v = settingsLib.getItem('cache.' + k)
      return v ? JSON.parse(v) : null
    } catch (e) {
      return null
    }
  },
  set(k, v) {
    try {
      settingsLib.setItem('cache.' + k, JSON.stringify(v))
    } catch (e) {}
  },
}

const cofre = createCofre({ fetch: (req) => fetch(req), getSetting: (k) => settingsLib.getItem(k), store })

const METHODS = ['NOTES_LIST', 'NOTE_GET', 'NOTE_SAVE', 'NOTE_CREATE', 'NOTE_DELETE', 'NOTE_FAV', 'NOTE_ARCHIVE']

AppSideService(
  BaseSideService({
    onInit() {},
    onRequest(req, res) {
      const method = (req && req.method) || ''
      if (METHODS.indexOf(method) < 0) return // métodos de plugins do zml
      cofre
        .handle(method, req.params)
        .then((result) => res(null, { result }))
        .catch((e) => res(null, { result: { ok: false, error: String((e && e.message) || e) } }))
    },
    onRun() {},
    onDestroy() {},
  })
)
