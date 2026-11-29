# Как добавить новый бэкенд (Platform Agent)

Весь нативный/композиторный код — в `src/main/platform/agent/`

---

## 1. Что такое бэкенд

Бэкенд — это реализация интерфейса `Backend` из `backends/index.js`, которую агент
запускает **одну** на процесс, выбрав по фактам окружения из `hello`:

```js
/**
 * @typedef {Object} Backend
 * @property {'kwin'|'x11'|'generic'} id
 * @property {() => Capabilities} describe
 * @property {(ctx: BackendContext) => Promise<void>} start   // бросает типизированную ошибку
 * @property {() => Promise<void>} stop
 * @property {(cmd: string, payload: object) => Promise<unknown>} command
 */
```

Контекст, который бэкенд получает в `start(ctx)` (см. `BackendContext` в `backends/index.js`):

| Поле        | Что это                                                             |
|-------------|---------------------------------------------------------------------|
| `env`       | `EnvFacts` из `hello` — факты окружения (сервер/десктоп/плазма/озон) |
| `clock`     | внедряемое время — **все** таймеры через него, не через глобальные    |
| `log`       | внедряемый логгер                                                     |
| `exec`      | запуск внешних утилит (`xprop`, `baloosearch`, …)                     |
| `connectBus`| клиент сессионной шины (нужен не всем бэкендам)                       |
| `displays()`| дисплеи в DIP (геттер — хост может переслать их во время работы)      |
| `identity()`| кто оверлей: `{ pid, title, xid }` из `hello`                          |
| `emit(type, payload)` | события хосту: `frame`, `pointer`, `fact`, `health`, `hotkey`, `overlay.actual` |
| `services`  | OS-сервисы (медиа, ярлыки, поиск, скриншот, терминал) — окно-независимые |

---

## 2. Нужен ли вам бэкенд вообще

Сначала ответьте на три вопроса. Чаще всего новый бэкенд **не нужен**.

1. **Это честная деградация?** Тогда это данные в `generic`, а не код.
   `describeGeneric(env)` в `backends/generic/index.js` уже покрывает «оверлей виден,
   но сквозной/без слежения за окнами». Добавить новое окружение туда — одна строка в
   таблице `SCREENSHOT`/`overlay.input`, с золотым тестом.

2. **Это OS-сервис, а не работа с композитором?** Медиа, поиск файлов, ярлыки,
   скриншот, терминал живут в `services/` и отвечаются `agent-main` независимо от
   бэкенда (см. `OS_REQUESTS`). Не кладите их в бэкенд.

3. **Бэкенду есть что дать такого, чего нет у `generic`?** Источник окон
   (слежение/фокус/закрытие), глобальный хоткей, размещение оверлея композитором,
   точная форма ввода. Если ничего из этого нет — писать бэкенд незачем.

Новый бэкенд оправдан, когда появляется **реальный механизм**, который `generic`
принципиально не может использовать (например, свой протокол окон у композитора).

---

## 3. Факты окружения — до кода

Выбор бэкенда — чистая функция `selectBackend(env)` от `EnvFacts`:

```js
{ server: 'wayland'|'xwayland'|'x11'|'none',
  desktop: 'kde'|'other',
  plasma: 6|null,
  ozone: 'x11'|'wayland'|null }
```

**Проверьте, хватает ли текущих фактов, чтобы отличить ваше окружение.** Например,
`server:'wayland' + desktop:'other'` сегодня не различает GNOME и Sway — оба падают в
`generic`. Если для выбора нужен новый факт (имя композитора и т.п.):

- это изменение `core/env.js` (`detectEnv`) — **единственного** места чтения политики;
- плюс валидатор `envFacts` в `protocol.js`;
- плюс золотые матрицы в `tests/env.test.js` и `capabilities-golden`;
- плюс **отдельный PR в план** (имена/формы сообщений §7.1 и §7.7 меняются только так).

Не пытайтесь угадать окружение чтением `process.env` внутри бэкенда — политика приходит
только через `hello.payload.env`.

---

## 4. Каркас: файлы бэкенда

Минимальная раскладка (повторяет `kwin/` и `x11/`):

```
backends/example/
  index.js      # фабрика бэкенда + describe (обязательно)
  watch.js      # «живая» половина под supervise (если есть источник окон)
  geometry.js   # конвертация координат этого бэкенда (R5), если нужна
```

### Скелет `index.js`

```js
'use strict';

const { supervise } = require('../../../../core/supervisor');
// const { createExampleWatch } = require('./watch');
// const { snapshotToDip } = require('./geometry');

/** @param {import('../../../../core/env').EnvFacts} env @returns {import('../../../../core/ports').Capabilities} */
function describeExample(env) {
  // Только факты, известные до запуска. Всё, что нельзя подтвердить, — выключено.
  return {
    tier: 2,                       // 1 — полный, 2 — честная деградация
    backend: 'example',
    windows: false,
    pointer: false,
    apps: { list: false, close: false },
    hotkey: false,
    screenshot: [],                // методы захвата экрана в порядке попытки
    overlay: { place: 'client', stacking: 'client', focus: 'client', input: 'passthrough' },
  };
}

/** @param {string} what */
const unsupported = (what) =>
  Object.assign(new Error(`${what} is not available on the example backend`), { code: 'unsupported' });

/** @returns {import('../index').Backend} */
function createExampleBackend() {
  /** @type {import('../index').BackendContext|null} */ let ctx = null;
  /** @type {import('../../../../core/env').EnvFacts|null} */ let facts = null;
  /** @type {ReturnType<typeof supervise>|null} */ let sup = null;
  let rev = 0;

  return {
    id: 'example',

    // Должен работать и ДО start(): фолбэк-строка, когда фактов ещё нет.
    describe: () => describeExample(facts || { server: 'none', desktop: 'other', plasma: null, ozone: null }),

    /** @param {import('../index').BackendContext} c */
    async start(c) {
      ctx = c;
      facts = c.env;

      // Живая половина — компонент под supervise(), без «защёлок» (R8).
      // const watch = createExampleWatch({
      //   clock: c.clock, log: c.log, exec: c.exec,
      //   onSnapshot: (snap) => { /* -> snapshotToDip -> ctx.emit('frame', { rev: ++rev, ... }) */ },
      //   onFailed: (err) => sup?.failed(err),
      // });
      // sup = supervise({ name: 'example', start: watch.start, stop: watch.stop, clock: c.clock, log: c.log });
      // sup.on((state, why) => {
      //   if (!ctx) return;
      //   if (state === 'ready') ctx.emit('health', { state: 'ready' });
      //   else if (state === 'degraded') ctx.emit('health', { state: 'degraded', reason: String(why).slice(0, 300) });
      // });

      // Пока наблюдатель не встал — трекинга нет; хост гейтит фичи по этому здоровью.
      c.emit('health', { state: 'degraded', reason: 'the example watch is starting' });
      // sup.start();
    },

    async stop() {
      await sup?.stop();
      sup = null;
      ctx = null;
      facts = null;
    },

    async command(cmd, payload) {
      switch (cmd) {
        // Хост шлёт их независимо от возможностей — принимайте как no-op или по делу.
        case 'overlay.focus':
        case 'overlay.stack':
        case 'overlay.zones':
          return null;
        case 'observe.workArea':
          return null;             // null = «используй рабочую область Electron»
        // Окно-зависимые запросы, если есть источник окон:
        // case 'os.windows': ...
        // case 'control.closeApps': ...
        default:
          throw unsupported(cmd);  // типизированный отказ, никогда не тихий успех
      }
    },
  };
}

module.exports = { createExampleBackend, describeExample };
```

---

## 5. Регистрация — 4 обязательные точки

Бэкенд не оживёт, пока не согласованы **все** эти места. Пропуск любой даёт
`backend-mismatch` или `invalid` на проводе.

1. **Реестр + выбор** — `backends/index.js`:
   ```js
   const { createExampleBackend } = require('./example');

   function selectBackend(env) {
     if (env.plasma === 6 && (env.server === 'wayland' || env.server === 'xwayland')) return 'kwin';
     if (env.server === 'x11') return 'x11';
     // if (env.desktop === 'example' && env.server === 'wayland') return 'example';
     return 'generic';
   }

   const BACKENDS = Object.freeze({
     generic: createGenericBackend, x11: createX11Backend, kwin: createKwinBackend,
     example: createExampleBackend,
   });
   ```
   `expected` в `main.js` и реестр в `agent-main` используют этот же `BACKENDS`,
   поэтому хост и агент автоматически договорятся — если вы не забыли `selectBackend`.

2. **Валидатор протокола** — `protocol.js`, в схеме `caps` для события `ready`:
   ```js
   backend: v.oneOf(['kwin', 'x11', 'generic', 'example']),
   ```
   Без этого `ready` нового бэкенда будет отброшен кодеком как невалидный.

3. **Контракт порта** — `tests/contract/shell.contract.js`, в `capsCheck`:
   ```js
   backend: v.oneOf(['kwin', 'x11', 'generic', 'example']),
   ```

4. **Таблица выбора** — `tests/agent-backends.test.js`: добавьте строки в `TABLE`
   (`[server, desktop, plasma, ожидаемый id]`) и проверку `createBackend('example').id`.

Если хотите тестировать бэкенд через `--fake` e2e-обвязку, добавьте его и в
`tests/fakes/agent-main-entry.js` (маппинг `backends`).

---

## 6. Контракт команд

Что бэкенд может получить в `command(cmd, payload)` и что с этим делать:

| Команда               | Кто решает            | Что делать, если не поддерживается |
|-----------------------|-----------------------|------------------------------------|
| `overlay.focus`       | хост шлёт всегда      | вернуть `null` (no-op)             |
| `overlay.stack`       | хост шлёт всегда      | вернуть `null`                     |
| `overlay.zones`       | хост шлёт всегда      | вернуть `null`                     |
| `observe.workArea`    | запрос                | вернуть `null` → хост возьмёт область Electron |
| `overlay.want`        | только при `place:'compositor'` | подтвердить через `overlay.actual` |
| `hotkey.set`          | только при `caps.hotkey === true` | иначе хост даже не шлёт |
| `os.windows`          | запрос                | список окон или `unsupported`      |
| `control.closeApps`   | запрос                | закрыть или `unsupported`          |

Правила:
- **Никогда не возвращайте «успех» для того, чего не сделали.** Отказ — это
  `throw` с `code` (например, `unsupported`). Хост превращает его в `res` с `err`.
- `observe.workArea` вернувший `null` — это честный ответ «не знаю», а не ошибка.
- Размещение/стек/фокус/ввод оверлея следуют из `caps.overlay.*` в `describe`,
  а не из ветвлений по имени десктопа в рантайме.

---

## 7. Жизненный цикл и здоровье

- Каждый долгоживущий наблюдатель (опрос окон, скрипт композитора, шина) — компонент
  под `supervise()` (**R8**). Запрещены «защёлки» вида `gaveUp = true навсегда`:
  сбой → `degraded` + backoff-повтор.
- На старте, пока наблюдатель не готов, бэкенд сам говорит
  `emit('health', { state: 'degraded', reason: '...' })`. Когда встал —
  `{ state: 'ready' }`. Хост гейтит фичи по `ready` (см. `availability.js`).
- Ошибки — типизированные: `Object.assign(new Error(msg), { code })`.
- Всё время — через `ctx.clock`. После `stop()` в тестах проверяйте `clock.pending === 0`.

---

## 8. Координаты и кадры

- Конвертация систем координат — **только** в `backends/<name>/geometry.js`
  и `core/geometry.js`. В `index.js`/`watch.js` сырые пиксели не превращаются.
- Кадры уходят хосту в **глобальных DIP** (`WindowsFrame` из `core/ports.js`).
 rev растёт при любом изменении; сравнение делает хост, не бэкенд.
- Коалесцирование `frame`/`pointer` до ≤60 Гц делает `agent-main` (outbox).
  Бэкенду не нужно дёргать частоту самому, но и лить без дедупликации не стоит
  (см. `sameSnapshot` в `x11/watch.js`, сравнение по `lastJson` в `kwin/bridge.js`).
- Редкие факты (устройства) шлите событием `fact`, не внутри каждого кадра.

---

## 9. Тесты — обязательный набор

| Уровень | Что                                                                 | Пример в репо |
|---------|---------------------------------------------------------------------|---------------|
| L0      | строка(-и) в таблице `selectBackend`                                 | `agent-backends.test.js` |
| golden  | `describeXxx` по всем релевантным фактам **+ прогон по проводу** (`encode`/`decode` `ready`) | `golden/generic-backend.test.js` |
| L1      | «живая» половина на фейках (шина/исполнитель/время)                  | `kwin-backend.test.js`, `x11-backend.test.js` |
| L2      | контракт через форкнутый `agent-main` (`tests/fakes/agent-main-entry.js`) | `contract/agent-main.test.js` |
| L3      | реальный композитор/шина, если есть                                   | `kwin-agent-e2e.test.js`, `scripts/x11-probe.js` |

Проверяйте в тестах не только «включилось», но и:
- `describe()` до `start()` возвращает валидную строку;
- отказ от неизвестной команды несёт `code: 'unsupported'`;
- после `stop()` не осталось таймеров и соединений.

---

## 10. Чек-лист

- [ ] Окружение отличается от `generic` по **фактам**, а не по догадке (`selectBackend`).
- [ ] `backends/<name>/index.js`: `describe` до старта, `start`/`stop`, `command`.
- [ ] Конвертация координат вынесена в `geometry.js` (если есть).
- [ ] Наблюдатели под `supervise()`, здоровье эмитится `degraded`→`ready`.
- [ ] Зарегистрировано: `BACKENDS` + `selectBackend` (`backends/index.js`).
- [ ] Валидатор `caps.backend` обновлён в `protocol.js`.
- [ ] `capsCheck` обновлён в `tests/contract/shell.contract.js`.
- [ ] Таблица выбора обновлена в `tests/agent-backends.test.js`.
- [ ] Golden-тест `describe` + wire-fit.
- [ ] `npm test`, `npm run typecheck`, `arch` — зелёные; `debt.json` не вырос.
- [ ] Записан ADR (`docs/adr/NNN-...`) и строка в раздел 5 плана.

---

## 11. Типичные ошибки

- **`backend-mismatch` при рукопожатии.** `agent-shell` сверяет `payload.caps.backend`
  с `expected` (из реестра). Значит, бэкенд добавлен в `BACKENDS`, но `selectBackend`
  его не выбирает (или наоборот), либо `id` в фабрике не совпадает со строкой реестра.
- **`ready` отброшен кодеком / `invalid-caps`.** Имя бэкенда не добавлено в
  `v.oneOf([...])` в `protocol.js` — валидатор каталога не знает новое значение.
- **Чтение политики из `process.env` в бэкенде**. Факты — только из
  `hello.payload.env`. Отладочные ручки (`CAPRI_*`) допустимы, но не должны менять
  способности, заявленные в `describe`.
- **Конвертация координат в `index.js`/`watch.js`** вместо `geometry.js` (нарушение R5).
- **«Защёлка»**: один сбой навсегда выключает трекинг. Нужен `degraded` + повтор.
- **Забыта одна из четырёх точек регистрации** — бэкенд «есть», но хост
  его не видит или провод отказывает.
- **Возврат «успеха» для неподдерживаемой команды.** Всегда `throw` с `code`.

---
