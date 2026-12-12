# Контракт рендерера: push-каналы main → overlay

Документ фиксирует формат сообщений, которые main отправляет окну оверлея,
по состоянию текущего кода. Источник истины — код; согласованность документа с ним
проверяется `tests/golden/renderer-contract.test.js`.

Транспорт — Electron IPC через `src/preload.js`: каждое сообщение доставляется одним
аргументом-объектом в подписку `host.on*(fn)`. Каналы запрос/ответ (`invoke`) и остальные
push-каналы (`capri:command`, `chat:delta`, `setup:progress`, `updates:status`) здесь не
описаны — это отдельные контракты.

## Общие правила

- **Координаты.** Три пространства (`core/geometry.js`): глобальные DIP (что понимает
  Electron `screen`), локальные DIP (от левого верхнего угла оверлея) и X-пиксели
  (никогда не покидают бэкенд). В этих сообщениях только DIP; 1 DIP = 1 CSS px оверлея
  (zoom 1). Физические пиксели рендерер получает сам через `window.devicePixelRatio`.
  Дробные значения допустимы: конвертация px→DIP сохраняет дроби, округление — на
  границе потребителя.
- **Полные снимки, не дельты.** Любое сообщение можно применить повторно; обработчики
  идемпотентны. Порядок доставки сохранён, но повторы допустимы.
- **Валидация на границе.** Невалидный payload отбрасывается с логом, не «чинится».
- **Секреты.** Значения API-ключей никогда не покидают main; рендерер видит только
  имена провайдеров с сохранённым ключом.

## windows:update

**Подписка:** `host.onWindows(fn)`
**Направление:** main → overlay.
**Когда:** изменился снимок окон рабочего стола (новая ревизия кадра); тот же кадр
переотправляется при движении/ресайзе оверлея и при изменении фактов устройств
(вставка/извлечение носителя). Первый снимок после старта рендерер забирает сам через
`host.windowsNow()` — тот же формат.
**Частота:** событийная, не по таймеру. Сегодня: X11 — опрос 250 мс (1500 мс в простое),
отправка только при изменении; KWin — полный снимок коалесцируется окном 40 мс,
лёгкий канал перетаскивания окна — не чаще ~8 мс; целевой бюджет на границе агента —
≤ 60 Гц. Рендерер не должен предполагать минимальный интервал.
**Единицы:** `wins` — локальные DIP (от левого верхнего угла оверлея), `self` —
глобальные DIP. Идентификаторы окон — непрозрачные числа, стабильны пока окно живо.
Ревизия кадра (`rev`) живёт только в main: в payload её нет, одинаковые payload могут
приходить повторно.

### Поля

| Поле | Тип | Описание |
|---|---|---|
| `fg` | `number` | id окна в фокусе; 0 — нет. Может не входить в `wins` (панель, отфильтрованное окно) |
| `taskbar` | `boolean` | в фокусе панель/док |
| `ai` | `string[]` | ключи AI-сервисов окна в фокусе: `chatgpt`, `claude`, `codex`, `gemini`, `copilot`, `perplexity`, `deepseek`, `grok`, `lechat`, `characterai`, `metaai`. Только ключи, никогда заголовки; ≤ 8 |
| `game` | `string \| null` | имя папки игры в библиотеке лаунчера (Steam/Epic/…); форма уточняется (`GameInfo` в портах непрозрачен) |
| `usb` | `string[]` | метки смонтированных съёмных носителей, в порядке монтирования |
| `plug` | `object \| null` | последнее событие вставки/извлечения: `{ n, in, name, class }` |
| `plug.n` | `number` | монотонный счётчик событий (отличает повторные события) |
| `plug.in` | `boolean` | true — вставлено, false — извлечено |
| `plug.name` | `string` | имя устройства |
| `plug.class` | `string` | `WPD`, `Camera`, `AudioEndpoint`, `Keyboard`, `Mouse`, `HIDClass`, `Bluetooth`, `DiskDrive`, `USB` |
| `wins` | `array` | окна-«сиденья», сверху вниз, только пересекающие экран оверлея; ≤ 40 |
| `wins[i]` | `object` | `{ id, x, y, w, h, max }` — локальные DIP; прямоугольник целиком, может выходить за край и быть отрицательным |
| `wins[i].max` | `boolean` | развёрнуто на весь экран (fullscreen или оба maximize) |
| `self` | `object \| null` | `{ x, y, w, h }` — где компоситор держит оверлей, **глобальные** DIP; null там, где компоситор об этом не знает (X11, generic) |

Фильтр «сидений» (на стороне бэкенда): NORMAL/DIALOG, не свёрнуто, не SKIP_TASKBAR,
на текущем рабочем столе (или sticky), минимальный размер; оверлей исключён всегда.

### Пример

```json
{
  "fg": 7,
  "taskbar": false,
  "ai": ["chatgpt"],
  "game": "Night City",
  "usb": ["STICK"],
  "plug": { "n": 1, "in": true, "name": "STICK", "class": "DiskDrive" },
  "wins": [{ "id": 7, "x": 50, "y": 70, "w": 400, "h": 300, "max": false }],
  "self": { "x": 100, "y": 50, "w": 800, "h": 600 }
}
```

## overlay:resize

**Подписка:** host.onResize(fn)
**Направление:** main → overlay.
**Когда:** окно оверлея подогнано заново (fit): создание/показ окна, смена режима
отдыха (rest), смена/переподключение мониторов, переход на другой экран, rearm после
сна/разблокировки, уточнение рабочей области платформой.
**Частота:** редкая, событийная; не на каждый кадр.
**Единицы:** DIP (= CSS px viewport оверлея). gap — насколько низ окна свисает ниже
рабочей области: 0 обычно, высота панели при rest: 'taskbar'. Пол рендерера:
floor = height - gap.

### Поля

| Поле | Тип | Описание |
|---|---|---|
|width|number|ширина окна оверлея, DIP|
|height|number|высота окна оверлея, DIP|
|gap|number|свисание ниже рабочей области, DIP (≥ 0)|

### Пример

```json
{ "width": 1920, "height": 1079, "gap": 40 }
```


## capri:config

**Подписка:** host.onConfig(fn)
**Направление:** main → overlay.
**Когда:** любое изменение конфига (меню трея, окно настроек, config:set самого
оверлея) и переходы жизненного цикла платформенного адаптера (кроме stopped —
окно уже может быть уничтожено).
**Частота:** событийная; возможны повторы подряд. Всегда полный снимок — применять
целиком, не сравнивать с предыдущим.
**Единицы:** по ключам ниже. apiKeys отсутствует всегда; keys — только имена.

### Поля

Все ключи конфига (config.js DEFAULTS) кроме apiKeys, плюс вычисленные:

| Поле | Тип | Описание/единицы |
|---|---|---|
|scale|number|множитель размера спрайта, 0.3–1|
|volume|number|громкость, 0–1|
|muted, wander, possess, visible, welcomed, linked, claude, follow, jealous, pcReact, watchScreen, lookAsked, motionAsked|boolean|переключатели поведения|
|lang|string|вычисленный язык: fr/en/es/pt/ru|
|langSetting|string|что выбрал пользователь: auto или язык|
|assistant|string|вычисленный id наблюдаемого ассистента: claude/codex/agy|
|displayId|number \| null|id экрана; null — основной|
|chatModel|string \| null|выбранная модель; null — первая доступная|
|provider|string|id провайдера чата (ollama, openai, …)|
|customUrl|string|адрес своего OpenAI-совместимого сервера|
|claudeCwd|string \| null|рабочая папка Claude Code|
|claudeMode|string|default \| acceptEdits|
|userName, persona|string|имя пользователя; персона в его словах|
|myLines, memories|tring[]|его реплики; что запомнить (≤ 30)|
|reminders|array|{ id: string, at: number, text: string, made: number }; at/made — ms epoch|
|bond|object \| null|{ xp, first, last, days, streak, caps } — синхронизация|
|rest|string|corner \| taskbar|
|motion|string|auto \| full \| reduced|
|render|string|auto \| gl \| software (читается только при старте)|
|initiative|string|quiet \| normal \| active|
|platform|string|process.platform; linux|
|keys|string[]|id провайдеров с сохранённым ключом (значения никогда не передаются)|
|floorGap|number|DIP, тот же смысл, что gap в overlay:resize|
|caps|object|словарь рендерера, все boolean: windows, possess, closeApps, launchApps, mediaKeys, ollamaLaunch|

### Пример

```json
{
  "scale": 0.6, "muted": false, "volume": 0.7, "lang": "en", "displayId": null,
  "wander": true, "possess": true, "visible": true, "welcomed": true,
  "assistant": "claude", "linked": true, "chatModel": null, "provider": "ollama",
  "customUrl": "", "claudeCwd": null, "userName": "", "persona": "",
  "myLines": [], "memories": [], "claudeMode": "default", "claude": true,
  "rest": "corner", "motion": "auto", "motionAsked": false, "render": "auto",
  "follow": true, "jealous": true, "reminders": [], "bond": null,
  "initiative": "normal", "pcReact": true, "watchScreen": false, "lookAsked": false,
  "platform": "linux", "keys": ["openai"], "langSetting": "auto", "floorGap": 0,
  "caps": { "windows": true, "possess": true, "closeApps": true, "launchApps": true, "mediaKeys": true, "ollamaLaunch": true }
}
```

## power:state

**Подписка:** host.onPower(fn)
**Направление:** main → overlay.
**Когда:** переход «отошёл/вернулся» (сон/пробуждение, блокировка/разблокировка
экрана) и повторно при renderer:ready — перезагруженный рендерер узнаёт текущее
состояние сразу.
**Частота:** редкая, только переходы; повтор одного состояния не шлётся.
**Единицы:** нет. away: true — рендерер останавливает декоративную работу; main
продолжает жить: claude:event и напоминания приходят и в паузе.

### Поля

| Поле | Тип | Описание/единицы |
|---|---|---|
|away|boolean|экран заблокирован или компьютер спит|
|why|string[]|причины: asleep, locked; test — только --dev|

### Пример

```json
{ "away": true, "why": ["locked"] }
```

## claude:event

**Подписка:** host.onClaudeEvent(fn)
**Направление:** main → overlay.
**Когда:** событие хука ассистента дошло через HTTP-мост (127.0.0.1, /event) и
прошло валидацию; события её собственного чата (llm.isChatSession) отфильтрованы.
Демо (playDemo) шлёт тот же формат с demo: true, включая не-хуковое CapriShowcase.
**Частота:** событийная, возможны очереди (каждый вызов инструмента — событие);
коалесцирования нет, троттлинг отображения — забота рендерера.
**Единицы:** duration_ms — миллисекунды; координат и меток времени нет.
**Валидация:** объект с hook_event_name: string обязателен; тело ≤ 512 KiB; запрос
с заголовком Origin отклоняется. Невалидное отбрасывается (400), не чинится.

### Поля

Словарь хука (hooks/capri-hook.js KEEP); реальное событие несёт только свои поля.
Сессии Codex/AGY помечены префиксом session_id (codex:…, agy:…); без префикса —
Claude. Значения обрезаны: строки ≤ 280 символов, массивы ≤ 8 элементов, глубина ≤ 2;
content/old_string/new_string/new_source/edits заменены на *_len;
last_assistant_message ≤ 6000.

| Поле | Тип |
|---|---|
|hook_event_name|string — обязательно: SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, PostToolUseFailure, Notification, Stop, StopFailure, SubagentStart, SubagentStop, PreCompact, SessionEnd, Interrupt; демо: CapriShowcase|
|session_id, cwd, session_title, permission_mode|string|
|tool_name|string — нормализовано хуками (Bash, Read, Edit, …)|
|tool_input|object — форма зависит от инструмента, обрезана|
|tool_use_id, prompt, message, title, notification_type, last_assistant_message, agent_id, agent_type, source, reason, trigger, error|string|
|duration_ms|number — ms|
|is_interrupt|boolean|
|demo|boolean — только демо-события|

### Пример

```json
{
  "hook_event_name": "PreToolUse",
  "session_id": "codex:1a2b",
  "cwd": "/home/you/projects/night-city-api",
  "session_title": "Add /gigs endpoint",
  "permission_mode": "default",
  "tool_name": "Bash",
  "tool_input": { "command": "npm test -- gigs", "description": "Run the gigs tests" },
  "tool_use_id": "toolu_01",
  "duration_ms": 3100,
  "error": "Exit code 1",
  "is_interrupt": false,
  "prompt": "Add a /gigs endpoint with pagination and tests",
  "message": "Claude needs your permission to use Bash",
  "title": "Permission needed",
  "notification_type": "permission_prompt",
  "last_assistant_message": "I added GET /gigs with cursor pagination.",
  "agent_id": "a1",
  "agent_type": "Explore",
  "source": "startup",
  "reason": "",
  "trigger": "",
  "demo": false
}
```
