const $ = (id) => document.getElementById(id);
const levels = { easy: '简单', medium: '中等', hard: '困难' };
const RoomSocket = globalThis.CloudRoomSocket || globalThis.MqttRoomSocket || WebSocket;
const hosted = Boolean(globalThis.CloudRoomSocket || globalThis.MqttRoomSocket);
const codePattern = hosted ? /^[A-HJ-NP-Z2-9]{6}$/ : /^\d{4}$/;
const nicknameKey = 'sudoku-duel:nickname';
const storageKey = 'sudoku-duel:' + location.pathname;
const invitation = new URL(location.href).searchParams.get('room');
const socketUrl = new URL('./socket', location.href);
socketUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
let session = null;
try { session = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
if (invitation && session?.code !== invitation) session = null;
let state = null;
let practiceSolution = null;
let deferredDuelState = null;
let socket;
let retry = 500;
let pending = false;
let pendingAction = null;
let superseded = false;
let selected = -1;
let difficulty = 'medium';
let mode = 'create';
let clockAt = 0;
let elapsed = 0;
let notesMode = false;
let modalDismissed = false;
const notes = Array.from({ length: 81 }, () => new Set());
const mobile = matchMedia('(max-width: 759px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const cells = Array.from({ length: 81 }, (_, i) => {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'cell';
  cell.tabIndex = i === 0 ? 0 : -1;
  cell.addEventListener('click', () => select(i));
  $('board').append(cell);
  return cell;
});
const mini = Array.from({ length: 81 }, () => $('mini').appendChild(document.createElement('span')));
const pad = Array.from({ length: 9 }, (_, i) => {
  const button = document.createElement('button');
  button.textContent = i + 1;
  button.addEventListener('click', () => move(i + 1));
  $('pad').append(button);
  return button;
});
const erase = document.createElement('button');
erase.type = 'button';
erase.id = 'erase';
erase.textContent = '⌫';
erase.setAttribute('aria-label', '清除选中格');
$('pad').append(erase);

function track(name, props) {
  try {
    if (typeof window.tinytraffic !== 'function') {
      const queue = (...args) => { (queue.q = queue.q || []).push(args); };
      window.tinytraffic = queue;
    }
    window.tinytraffic(name, props ? { props } : undefined);
  } catch {}
}

function receiveState(next) {
  const previous = state;
  if (next.phase === 'countdown' && (previous?.phase !== 'countdown' || previous.round !== next.round) ||
      next.phase === 'playing' && previous?.round !== next.round) {
    selected = -1;
    notes.forEach((cell) => cell.clear());
    notesMode = false;
  }
  if (previous?.phase !== 'result' && next.phase === 'result') modalDismissed = false;
  const now = performance.now();
  const live = next.phase === 'playing';
  const continuous = live && previous?.phase === 'playing' && next.round === previous.round;
  elapsed = Math.max(next.elapsedMs || 0,
    continuous ? elapsed + (previous.reconnecting ? 0 : now - clockAt) : 0);
  clockAt = now;
  state = next;
  const started = next.phase === 'playing' && (
    practiceSolution ? (previous?.phase !== 'playing' || previous?.round !== next.round)
      : (previous && previous.phase !== 'playing')
  );
  if (started) {
    track('Match Start', {
      mode: practiceSolution ? 'practice' : 'duel',
      difficulty: next.difficulty,
      players: practiceSolution ? 1 : players().length,
    });
  }
  if (previous && previous.phase !== 'result' && next.phase === 'result') {
    const outcome = next.winner === next.self.id ? 'win' : !next.winner && !practiceSolution ? 'draw' : 'loss';
    track('Match Finish', {
      mode: practiceSolution ? 'practice' : 'duel',
      difficulty: next.difficulty,
      outcome,
      reason: next.reason || 'unknown',
    });
  }
  if (next.self.mistakes > (previous?.self.mistakes ?? 0) && !reducedMotion.matches) {
    const index = next.self.board?.findIndex((value, i) =>
      value && !next.self.filled[i] && value !== previous?.self.board?.[i]);
    if (index >= 0) cells[index].animate([
      { transform: 'translateX(0)' }, { transform: 'translateX(-3px)' },
      { transform: 'translateX(3px)' }, { transform: 'translateX(0)' },
    ], { duration: 210 });
  }
}

function showError(message = '') {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function buttonLabel(id, label) {
  const button = $(id);
  const arrow = document.createElement('span');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '↗';
  button.replaceChildren(label, arrow);
}

function setMode(next) {
  mode = next;
  $('create-tab').setAttribute('aria-pressed', mode === 'create');
  $('join-tab').setAttribute('aria-pressed', mode === 'join');
  $('create-fields').hidden = mode !== 'create';
  $('join-fields').hidden = mode !== 'join';
  $('code').disabled = mode !== 'join';
  $('code').required = mode === 'join';
  buttonLabel('enter', mode === 'create' ? '创建房间' : '加入房间');
}

function saveSession(next) {
  session = next;
  try {
    if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
    else sessionStorage.removeItem(storageKey);
  } catch {}
}

function saveNickname() {
  const name = $('name').value.trim();
  try {
    if (name) localStorage.setItem(nicknameKey, name);
    else localStorage.removeItem(nicknameKey);
    $('nickname-note').textContent = name ? '昵称已保存在本机，可直接修改。' : '昵称会保存在本机，下次自动填入。';
  } catch {
    $('nickname-note').textContent = '浏览器不允许本地存储，本次仍可使用昵称。';
  }
}

function opponents() {
  return state.players ? state.players.filter((p) => p.id !== state.self.id) : [state.opponent].filter(Boolean);
}

function players() { return [state.self, ...opponents()]; }

function updateRoomUrl(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}

function leaveRoom() {
  placeResult(false);
  state = null;
  saveSession(null);
  updateRoomUrl();
  showError();
}

function send(message) {
  if (socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(message));
  return true;
}

function online() {
  return socket?.readyState === WebSocket.OPEN;
}

function deviceOffline() {
  return hosted && !navigator.onLine;
}

function canPractice() {
  return !state && (session ? deviceOffline() : !pending);
}

function resumeSession() {
  if (session && !pending && !practiceSolution && !deviceOffline()) {
    pending = send({ ...session, type: 'resume' });
  }
}

function receiveDuelState(next) {
  if (practiceSolution) deferredDuelState = next;
  else if (next) receiveState(next);
  else state = null;
}

function connect() {
  const connection = socket = new RoomSocket(socketUrl);
  connection.addEventListener('open', () => {
    resumeSession();
    render();
  });
  connection.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'error') {
      if (message.resumeRejected) {
        saveSession(null);
        receiveDuelState(message.result || null);
      } else if (session && pending) {
        if (deviceOffline() || practiceSolution) {
          pending = false;
          render();
          return;
        }
        showError('暂时无法恢复座位，正在重试…');
        setTimeout(() => {
          if (socket !== connection || !session || !pending) return;
          pending = false;
          resumeSession();
          render();
        }, retry);
        retry = Math.min(retry * 2, 5000);
        render();
        return;
      }
      pending = false;
      pendingAction = null;
      if (!practiceSolution) showError(message.result ? '' : message.error);
    } else if (message.type === 'session') {
      const { code, name, token } = message;
      if (pendingAction === 'create') track('Room Created', { difficulty });
      pendingAction = null;
      saveSession({ code, name, token });
      $('name').value = name;
      saveNickname();
      updateRoomUrl(code);
      pending = false;
      retry = 500;
      showError();
    } else if (message.type === 'state') {
      receiveDuelState(message);
    } else if (message.type === 'left') {
      leaveRoom();
    }
    render();
  });
  connection.addEventListener('close', (event) => {
    pending = false;
    pendingAction = null;
    if (event.code === 4001) {
      superseded = true;
      state = null;
      saveSession(null);
      showError('座位已在另一个页面恢复。请在那个页面继续。');
    } else {
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 5000);
    }
    render();
  });
}

function clockText(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
}

function updateClock() {
  if (!state) return;
  const since = performance.now() - clockAt;
  if (state.phase === 'countdown') {
    const count = String(Math.max(1, Math.ceil(((state.countdownMs || 0) - since) / 1000)));
    if ($('count').textContent !== count) $('count').textContent = count;
  }
  const timed = state.phase === 'playing' && !state.reconnecting;
  $('clock').textContent = clockText(elapsed + (timed ? since : 0));
}

function select(i) {
  if (state?.phase !== 'playing') return;
  selected = i;
  renderBoard();
}

function editable() {
  return state?.phase === 'playing' && !state.self.eliminated && !state.closed && !state.reconnecting &&
    (practiceSolution || (online() && !pending)) && selected >= 0 &&
    !state.puzzle[selected] && !state.self.filled[selected];
}

function startPractice() {
  const { puzzle, solution } = generatePuzzle(difficulty);
  practiceSolution = solution;
  showError();
  receiveState({
    phase: 'playing', round: (state?.round || 0) + 1, puzzle, difficulty,
    self: { id: 'practice', name: '练习者', board: [...puzzle], filled: puzzle.map(Boolean), correct: 0, mistakes: 0 },
  });
  render();
}

function practiceMove(value) {
  if (state.self.board[selected] === value) return;
  const self = { ...state.self, board: [...state.self.board], filled: [...state.self.filled] };
  self.board[selected] = value;
  if (value === practiceSolution[selected]) {
    self.filled[selected] = true;
    self.correct++;
  } else self.mistakes += Number(value !== 0);
  const solved = self.filled.every(Boolean);
  if (solved || self.mistakes === 3) {
    receiveState({
      ...state, self, phase: 'result', winner: solved ? self.id : null,
      reason: solved ? 'solved' : 'mistakes', elapsedMs: elapsed + performance.now() - clockAt,
    });
  } else receiveState({ ...state, self });
  render();
}

function move(value) {
  if (!editable()) return;
  const pencil = notes[selected];
  if (value === 0 && pencil.size) {
    pencil.clear();
    renderBoard();
  } else if (notesMode && value !== 0) {
    if (state.self.board[selected]) return;
    if (pencil.has(value)) pencil.delete(value);
    else pencil.add(value);
    renderBoard();
  } else {
    pencil.clear();
    if (practiceSolution) practiceMove(value);
    else send({ type: 'move', index: selected, value });
  }
}

const boxIndex = (i) => Math.floor(i / 27) * 3 + Math.floor(i % 9 / 3);

function renderBoard() {
  const { puzzle, self, phase } = state;
  const active = phase === 'playing' && !self.eliminated;
  const selectedValue = puzzle?.[selected] || self.board?.[selected];
  const counts = Array(10).fill(0);
  for (const [i, cell] of cells.entries()) {
    const given = puzzle?.[i];
    const value = given || self.board?.[i];
    const wrong = value && !given && !self.filled[i];
    if (value && !wrong) counts[value]++;
    if (value || !puzzle || !notes[i].size) cell.textContent = value || '';
    else {
      const marks = document.createElement('span');
      marks.className = 'pencil-marks';
      marks.setAttribute('aria-hidden', 'true');
      for (let digit = 1; digit <= 9; digit++) {
        const mark = document.createElement('span');
        mark.textContent = notes[i].has(digit) ? digit : '';
        marks.append(mark);
      }
      cell.replaceChildren(marks);
    }
    cell.classList.toggle('given', !!given);
    cell.classList.toggle('related', selected >= 0 &&
      (Math.floor(i / 9) === Math.floor(selected / 9) || i % 9 === selected % 9 || boxIndex(i) === boxIndex(selected)));
    cell.classList.toggle('same', !!selectedValue && value === selectedValue);
    cell.classList.toggle('selected', i === selected);
    cell.classList.toggle('wrong', !!wrong);
    cell.disabled = !active;
    cell.tabIndex = i === (selected < 0 ? 0 : selected) ? 0 : -1;
    cell.setAttribute('aria-pressed', i === selected);
    const detail = value || (puzzle && notes[i].size ? '笔记 ' + [...notes[i]].sort().join('、') : '空');
    cell.setAttribute('aria-label', `第 ${Math.floor(i / 9) + 1} 行，第 ${i % 9 + 1} 列，${detail}${wrong ? '，错误' : given ? '，题目' : ''}`);
  }
  const enabled = editable();
  pad.forEach((button, i) => {
    button.disabled = !enabled || (notesMode && !!self.board[selected]);
    button.classList.toggle('completed', counts[i + 1] === 9);
    button.setAttribute('aria-label', i + 1 + (counts[i + 1] === 9 ? '（已填齐）' : ''));
  });
  erase.disabled = !enabled || (!self.board[selected] && !notes[selected].size);
  $('notes').disabled = !active || state.reconnecting || (!practiceSolution && (!online() || pending));
  $('notes').setAttribute('aria-pressed', notesMode);
  $('board-help').textContent = self.eliminated ? '累计 3 次错误，已淘汰。可继续观看其他玩家的进度。' :
    notesMode ? '笔记模式 · 候选数字不会计入错误。' : '先选格子，再输入数字。';
}

function seat(player, isSelf) {
  const element = document.createElement('div');
  const name = document.createElement('strong');
  const status = document.createElement('span');
  element.className = 'seat';
  name.textContent = player ? player.name + (isSelf ? '（你）' : '') : '空闲席位';
  status.textContent = !player ? '等待加入' : !player.connected ? '离线' : player.ready ? '已准备' : '未准备';
  element.append(name, status);
  return element;
}

function percent(player, total) {
  return total ? Math.round((player?.correct || 0) * 100 / total) : 0;
}

function score(player, isSelf, total) {
  const element = document.createElement('div');
  const top = document.createElement('div');
  const name = document.createElement('strong');
  const mistakes = document.createElement('span');
  const progress = document.createElement('progress');
  element.className = 'stat';
  element.dataset.side = isSelf ? 'self' : 'opponent';
  top.className = 'stat-top';
  name.textContent = player ? player.name + (isSelf ? '（你）' : '') : '搭档';
  mistakes.textContent = `${percent(player, total)}% · ${player?.eliminated ? '已淘汰' : player && !player.connected && !practiceSolution ? '离线' : `错误 ${player?.mistakes || 0}/3`}`;
  progress.max = 100;
  progress.value = percent(player, total);
  progress.setAttribute('aria-label', name.textContent + '的正确进度');
  top.append(name, mistakes);
  element.append(top, progress);
  return element;
}

function renderResult() {
  const won = state.winner === state.self.id;
  $('result').classList.toggle('win', won);
  $('result').classList.toggle('loss', !won);
  $('result-label').textContent = practiceSolution ? 'PRACTICE RESULT' : 'MATCH RESULT';
  $('verdict').textContent = won ? (practiceSolution ? '完成！' : '胜利！') : !state.winner && !practiceSolution ? '本局结束' : '失败';
  $('reason').textContent = {
    solved: practiceSolution ? '你解开了数独。' : won ? '你率先解开了数独。' : '对手率先解开了数独。',
    mistakes: practiceSolution ? '你累计了 3 次错误。' : won ? '其他玩家均已淘汰。' : '本局已分出胜负。',
    left: won ? '其他玩家已离开或淘汰。' : '本局已结束。',
    'host-left': '房主已关闭房间。',
  }[state.reason];
  const total = state.puzzle.filter((digit) => !digit).length;
  const times = players().map((p) => [p.name + (p.id === state.self.id ? '（你）' : '') + (p.id === state.winner ? ' · 获胜' : ''), p]);
  $('result-times').replaceChildren(...times.flatMap(([name, player]) => {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = name;
    dd.textContent = player ? `${percent(player, total)}% 完成度 · ${clockText(state.elapsedMs || 0)}` : '—';
    return [dt, dd];
  }));
  $('rematch').disabled = !practiceSolution &&
    (!online() || pending || state.closed || state.reconnecting || state.self.rematch || !opponents().length || !opponents().every((p) => p.connected));
  $('rematch-note').hidden = !opponents().some((p) => p.rematch) || state.closed;
  buttonLabel('rematch', state.self.rematch ? '等待所有玩家同意…' : '再来一局');
}

function placeResult(visible) {
  const panel = $('result');
  const dialog = $('result-dialog');
  const popup = visible && mobile.matches && !modalDismissed;
  $('mobile-result').hidden = !visible || !mobile.matches || popup;
  $('desktop-result').hidden = !visible || mobile.matches;
  if (!popup && dialog.open) dialog.close();
  panel.hidden = !visible;
  if (!visible) return;
  const target = popup ? dialog : mobile.matches ? $('mobile-result') : $('desktop-result');
  if (panel.parentElement !== target) target.append(panel);
  if (popup && !dialog.open) dialog.showModal();
}

function render() {
  const connected = online() && !pending && !state?.reconnecting;
  const offline = deviceOffline();
  $('connection').classList.toggle('online', connected && !offline);
  $('connection').lastElementChild.textContent = practiceSolution ? '单人练习' : offline ? '离线' :
    connected ? '已连接' : superseded ? '连接已关闭' : state || session ? '正在重连' : '连接中';
  $('enter').disabled = !connected || offline;
  $('practice').disabled = !canPractice();
  $('lobby').hidden = !!state;
  $('room').hidden = !state;
  if (!state) return placeResult(false);
  const { phase, self, opponent } = state;
  const others = opponents();
  $('room-title').textContent = practiceSolution ? '单人练习' : phase === 'lobby' ? '对局房间' : '数独竞速';
  $('room-meta').textContent = practiceSolution ? `练习 / ${levels[state.difficulty]}` : `房间 ${state.code} / ${levels[state.difficulty]} / ${players().length} 人`;
  $('room-code').textContent = state.code;
  $('series').hidden = !state.round || !state.series?.length;
  $('series').textContent = `第 ${state.round} 局 · ` + (state.series || [])
    .map(({ name, wins }) => `${name} ${wins} 胜`).join(' · ');
  $('share').hidden = !!practiceSolution;
  $('leave').disabled = !practiceSolution && (!online() || pending);
  const notice = practiceSolution ? '' : !connected ? '连接断开，正在尝试恢复你的座位。' :
    state.closed ? '房间已关闭，请退出后重新创建或加入。' :
    others.some((p) => !p.connected) ? '有玩家暂时断开连接，可在 60 秒内返回。' :
    state.peerLeft ? '有玩家已离开房间，其余玩家可继续。' : '';
  $('room-notice').textContent = notice;
  $('room-notice').hidden = !notice;
  $('waiting').hidden = phase !== 'lobby';
  $('match').hidden = phase === 'lobby';
  if (phase === 'lobby') {
    placeResult(false);
    $('waiting-copy').textContent = `支持 2–${state.capacity || 8} 人 · 所有已加入玩家准备后同时开局。开局后不再接受新玩家。`;
    $('seats').replaceChildren(...players().map((p, i) => seat(p, i === 0)), ...(!others.length ? [seat(null, false)] : []));
    $('ready').disabled = !connected || state.closed || self.ready;
    buttonLabel('ready', self.ready ? '已准备，等待其他玩家…' : '我准备好了');
    return;
  }
  $('countdown').hidden = phase !== 'countdown';
  $('board').classList.toggle('unrevealed', !state.puzzle);
  renderBoard();
  updateClock();
  const total = state.puzzle?.filter((digit) => !digit).length || 0;
  $('duel-stats').hidden = !!practiceSolution;
  $('match').classList.toggle('practice', !!practiceSolution);
  const scores = () => players().map((p, i) => score(p, i === 0, total));
  $('duel-strip').replaceChildren(...scores());
  if (!practiceSolution) {
    $('score').replaceChildren(...scores());
    const leader = [...others].sort((a, b) => b.correct - a.correct)[0];
    $('mini-caption').textContent = leader ? `${leader.name} · 领先对手进度` : '等待其他玩家';
    for (const [i, cell] of mini.entries()) {
      cell.className = state.puzzle?.[i] ? 'clue' : leader?.filled?.[i] ? 'filled' : '';
    }
  }
  if (phase === 'result') renderResult();
  placeResult(phase === 'result');
}

$('create-tab').addEventListener('click', () => setMode('create'));
$('join-tab').addEventListener('click', () => setMode('join'));
document.querySelectorAll('[data-level]').forEach((button, _, buttons) => {
  button.addEventListener('click', () => {
    difficulty = button.dataset.level;
    buttons.forEach((item) => item.setAttribute('aria-pressed', item === button));
  });
});
$('entry').addEventListener('submit', (event) => {
  event.preventDefault();
  showError();
  const name = $('name').value.trim();
  if (!name) return showError('请输入昵称。');
  saveNickname();
  pending = send({ type: mode, name, difficulty, code: $('code').value.trim().toUpperCase() });
  pendingAction = pending ? mode : null;
  render();
});
$('share').addEventListener('click', async () => {
  const url = new URL(location.href);
  url.searchParams.set('room', state.code);
  try {
    await navigator.clipboard.writeText(url.href);
    $('share').textContent = '已复制 ✓';
    setTimeout(() => { $('share').textContent = '复制邀请链接'; }, 1500);
  } catch {
    window.prompt('复制邀请链接：', url.href);
  }
});
$('ready').addEventListener('click', () => send({ type: 'ready' }));
$('practice').addEventListener('click', () => {
  if (canPractice()) startPractice();
});
$('rematch').addEventListener('click', () => practiceSolution ? startPractice() : send({ type: 'rematch' }));
$('result-dialog').addEventListener('close', () => {
  if (state?.phase !== 'result' || !mobile.matches || $('result-dialog').open) return;
  modalDismissed = true;
  placeResult(true);
});
mobile.addEventListener('change', () => placeResult(state?.phase === 'result'));
$('leave').addEventListener('click', () => {
  if (practiceSolution) {
    practiceSolution = null;
    state = null;
    receiveDuelState(deferredDuelState);
    deferredDuelState = null;
    if (!state) resumeSession();
    render();
    return;
  }
  if (state?.closed && !session) {
    leaveRoom();
    render();
    return;
  }
  if (state?.phase === 'playing' && !window.confirm('退出将判负。确定退出吗？')) return;
  send({ type: 'leave' });
});
$('erase').addEventListener('click', () => move(0));
$('notes').addEventListener('click', () => {
  notesMode = !notesMode;
  renderBoard();
});
document.addEventListener('keydown', (event) => {
  if (state?.phase !== 'playing' || event.ctrlKey || event.metaKey || event.altKey) return;
  if (['SELECT', 'INPUT', 'TEXTAREA'].includes(event.target?.tagName) || event.target?.isContentEditable) return;
  const directions = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9 };
  if (Object.hasOwn(directions, event.key)) {
    event.preventDefault();
    const next = selected < 0 ? 0 : selected + directions[event.key];
    if (next >= 0 && next < 81) {
      select(next);
      cells[next].focus();
    }
  } else if (/^[1-9]$/.test(event.key)) {
    event.preventDefault();
    move(Number(event.key));
  } else if (['Backspace', 'Delete', '0'].includes(event.key)) {
    event.preventDefault();
    move(0);
  } else if (event.key.toLowerCase() === 'n' && !$('notes').disabled) {
    $('notes').click();
  }
});

if (hosted) {
  $('practice-entry').hidden = false;
  window.addEventListener('online', () => {
    resumeSession();
    render();
  });
  window.addEventListener('offline', render);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .catch((error) => console.warn('Service worker registration failed:', error));
  }
  $('code').placeholder = '输入 6 位房间号';
  $('code').inputMode = 'text';
  $('code').maxLength = 6;
  $('code').pattern = codePattern.source;
  $('code').autocapitalize = 'characters';
  $('code').addEventListener('input', () => { $('code').value = $('code').value.toUpperCase(); });
}
if (codePattern.test(invitation?.toUpperCase() || '')) {
  $('code').value = invitation.toUpperCase();
  setMode('join');
}
try { $('name').value = localStorage.getItem(nicknameKey) || session?.name || ''; }
catch { if (session) $('name').value = session.name; }
$('name').addEventListener('input', saveNickname);
setInterval(updateClock, 200);
connect();
