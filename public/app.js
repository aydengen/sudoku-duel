const $ = (id) => document.getElementById(id);
const levels = { easy: '简单', medium: '中等', hard: '困难' };
const RoomSocket = globalThis.MqttRoomSocket || WebSocket;
const codePattern = globalThis.MqttRoomSocket ? /^[A-HJ-NP-Z2-9]{6}$/ : /^\d{4}$/;
const storageKey = 'sudoku-duel:' + location.pathname;
const invitation = new URL(location.href).searchParams.get('room');
const socketUrl = new URL('./socket', location.href);
socketUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
let session = null;
try { session = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
if (invitation && session?.code !== invitation) session = null;
let state = null;
let socket;
let retry = 500;
let pending = false;
let superseded = false;
let selected = -1;
let difficulty = 'medium';
let mode = 'create';
let offset = 0;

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

function updateRoomUrl(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}

function leaveRoom() {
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

function connect() {
  const connection = socket = new RoomSocket(socketUrl);
  connection.addEventListener('open', () => {
    if (session) {
      pending = true;
      send({ ...session, type: 'resume' });
    }
    render();
  });
  connection.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'error') {
      if (message.resumeRejected) {
        saveSession(null);
        state = message.result || null;
      } else if (session && pending) {
        showError('暂时无法恢复座位，正在重试…');
        setTimeout(() => {
          if (socket === connection && session && pending) send({ ...session, type: 'resume' });
        }, retry);
        retry = Math.min(retry * 2, 5000);
        render();
        return;
      }
      pending = false;
      showError(message.result ? '' : message.error);
    } else if (message.type === 'session') {
      const { code, name, token } = message;
      saveSession({ code, name, token });
      updateRoomUrl(code);
      pending = false;
      retry = 500;
      showError();
    } else if (message.type === 'state') {
      if (state?.round !== message.round) selected = -1;
      state = message;
      offset = message.now - Date.now();
    } else if (message.type === 'left') {
      leaveRoom();
    }
    render();
  });
  connection.addEventListener('close', (event) => {
    pending = false;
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
  if (!state?.startAt) return;
  const now = Date.now() + offset;
  if (state.phase === 'countdown') {
    const count = String(Math.max(1, Math.ceil((state.startAt - now) / 1000)));
    if ($('count').textContent !== count) $('count').textContent = count;
  }
  $('clock').textContent = clockText((state.endAt || now) - state.startAt);
}

function select(i) {
  if (state?.phase !== 'playing') return;
  selected = i;
  renderBoard();
}

function editable() {
  return state?.phase === 'playing' && !state.closed && !state.reconnecting && online() && !pending && selected >= 0 &&
    !state.puzzle[selected] && !state.self.filled[selected];
}

function move(value) {
  if (editable()) send({ type: 'move', index: selected, value });
}

function renderBoard() {
  const { puzzle, self, phase } = state;
  const active = phase === 'playing';
  const selectedValue = puzzle[selected] || self.board[selected];
  for (const [i, cell] of cells.entries()) {
    const value = puzzle[i] || self.board[i];
    const wrong = value && !puzzle[i] && !self.filled[i];
    cell.textContent = value || '';
    cell.classList.toggle('given', !!puzzle[i]);
    cell.classList.toggle('related', selected >= 0 &&
      (Math.floor(i / 9) === Math.floor(selected / 9) || i % 9 === selected % 9));
    cell.classList.toggle('same', !!selectedValue && value === selectedValue);
    cell.classList.toggle('selected', i === selected);
    cell.classList.toggle('wrong', !!wrong);
    cell.disabled = !active;
    cell.tabIndex = i === (selected < 0 ? 0 : selected) ? 0 : -1;
    cell.setAttribute('aria-pressed', i === selected);
    cell.setAttribute('aria-label', `第 ${Math.floor(i / 9) + 1} 行，第 ${i % 9 + 1} 列，${value || '空'}${wrong ? '，错误' : puzzle[i] ? '，题目' : ''}`);
  }
  const enabled = editable();
  pad.forEach((button) => { button.disabled = !enabled; });
  $('erase').disabled = !enabled || !self.board[selected];
}

function seat(player, isSelf) {
  const element = document.createElement('div');
  const name = document.createElement('strong');
  const status = document.createElement('span');
  element.className = 'seat';
  name.textContent = player ? player.name + (isSelf ? '（你）' : '') : '搭档席位';
  status.textContent = !player ? '等待加入' : !player.connected ? '离线' : player.ready ? '已准备' : '未准备';
  element.append(name, status);
  return element;
}

function score(player, isSelf, total) {
  const element = document.createElement('div');
  const top = document.createElement('div');
  const name = document.createElement('strong');
  const mistakes = document.createElement('span');
  const progress = document.createElement('progress');
  element.className = 'stat';
  top.className = 'stat-top';
  const percent = Math.round((player?.correct || 0) * 100 / total);
  name.textContent = player ? player.name + (isSelf ? '（你）' : '') : '搭档';
  mistakes.textContent = `${percent}% · 错误 ${player?.mistakes || 0}/3`;
  progress.max = 100;
  progress.value = percent;
  progress.setAttribute('aria-label', name.textContent + '的正确进度');
  top.append(name, mistakes);
  element.append(top, progress);
  return element;
}

function renderResult() {
  const won = state.winner === state.self.id;
  $('verdict').textContent = won ? '胜利！' : '失败';
  $('reason').textContent = {
    solved: won ? '你率先解开了数独。' : '对手率先解开了数独。',
    mistakes: won ? '对手累计了 3 次错误。' : '你累计了 3 次错误。',
    left: won ? '对手已离开对局。' : '你已离开对局。',
  }[state.reason];
  const total = state.puzzle.filter((digit) => !digit).length;
  const times = [[state.self.name + '（你）', state.self], [state.opponent?.name ?? '对手', state.opponent],
    ['本局用时', null]];
  $('result-times').replaceChildren(...times.flatMap(([name, player], i) => {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = name;
    dd.textContent = player?.correct === total || i === 2 ? clockText(state.endAt - state.startAt) : '未完成';
    return [dt, dd];
  }));
  $('rematch').disabled = !online() || pending || state.closed || state.reconnecting || state.self.rematch || !state.opponent?.connected;
  buttonLabel('rematch', state.self.rematch ? '等待对手同意…' : '再来一局');
}

function render() {
  const connected = online() && !pending && !state?.reconnecting;
  $('connection').classList.toggle('online', connected);
  $('connection').lastElementChild.textContent = connected ? '已连接' : superseded ? '连接已关闭' : state || session ? '正在重连' : '连接中';
  $('enter').disabled = !connected;
  $('lobby').hidden = !!state;
  $('room').hidden = !state;
  if (!state) return;
  const { phase, self, opponent } = state;
  $('room-title').textContent = phase === 'lobby' ? '对局房间' : '数独竞速';
  $('room-meta').textContent = `房间 ${state.code} / ${levels[state.difficulty]}`;
  $('room-code').textContent = state.code;
  $('leave').disabled = !online() || pending;
  const notice = !connected ? '连接断开，正在尝试恢复你的座位。' :
    state.peerLeft ? '对手已离开房间。' :
    opponent && !opponent.connected ? '对手暂时断开连接，可在 60 秒内返回。' : '';
  $('room-notice').textContent = notice;
  $('room-notice').hidden = !notice;
  $('waiting').hidden = phase !== 'lobby';
  $('match').hidden = phase === 'lobby';
  if (phase === 'lobby') {
    $('waiting-copy').textContent = opponent ? '双方准备后，同一道题会同时开始。' : '把邀请链接发给你的搭档。';
    $('seats').replaceChildren(seat(self, true), seat(opponent, false));
    $('ready').disabled = !connected || state.closed || self.ready;
    buttonLabel('ready', self.ready ? '已准备，等待对手…' : '我准备好了');
    return;
  }
  $('countdown').hidden = phase !== 'countdown';
  $('result').hidden = phase !== 'result';
  renderBoard();
  updateClock();
  const total = state.puzzle.filter((digit) => !digit).length;
  $('score').replaceChildren(score(self, true, total), score(opponent, false, total));
  for (const [i, cell] of mini.entries()) {
    cell.className = state.puzzle[i] ? 'clue' : opponent?.filled[i] ? 'filled' : '';
  }
  if (phase === 'result') renderResult();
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
  pending = send({ type: mode, name, difficulty, code: $('code').value.trim().toUpperCase() });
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
$('rematch').addEventListener('click', () => send({ type: 'rematch' }));
$('leave').addEventListener('click', () => {
  if (state?.closed && !session) {
    leaveRoom();
    render();
    return;
  }
  if (state?.phase === 'playing' && !window.confirm('退出将判负。确定退出吗？')) return;
  send({ type: 'leave' });
});
$('erase').addEventListener('click', () => move(0));
document.addEventListener('keydown', (event) => {
  if (state?.phase !== 'playing' || event.ctrlKey || event.metaKey || event.altKey) return;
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
  }
});

if (globalThis.MqttRoomSocket) {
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
if (session) $('name').value = session.name;
setInterval(updateClock, 200);
connect();
