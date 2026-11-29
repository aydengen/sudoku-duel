(() => {
  const timeout = 60_000;
  const offline = 20_000;
  const levels = ['easy', 'medium', 'hard'];

  class StaticRoom {
    constructor(data, createPuzzle) {
      this.data = data;
      this.createPuzzle = createPuzzle;
    }

    static create(code, name, token, difficulty, now, createPuzzle) {
      return new StaticRoom({
        code, difficulty: levels.includes(difficulty) ? difficulty : 'medium',
        phase: 'lobby', round: 0, players: [seat(name, token, now)],
      }, createPuzzle);
    }

    enter(type, name, token, now) {
      const data = this.data;
      const existing = data.players.find((p) => p.token === token && p.name === name);
      if (existing) {
        existing.seen = now;
        this.startIfReady(now);
        return '';
      }
      if (type === 'resume') return '无法恢复这个座位，请重新加入。';
      if (data.players.length >= 2) return '这个房间已有两位玩家。';
      if (data.closed) return '这个房间已关闭。';
      if (data.players.some((p) => p.name === name)) return '此昵称已在房间中。';
      if (data.phase === 'result') this.resetCountdown();
      data.players.push(seat(name, token, now));
      data.peerLeft = false;
      return '';
    }

    resetCountdown() {
      Object.assign(this.data, { phase: 'lobby', startAt: null });
      for (const p of this.data.players) p.ready = false;
    }

    start(now) {
      const data = this.data;
      Object.assign(data, this.createPuzzle(data.difficulty), {
        phase: 'countdown', startAt: now + 3000, endAt: null,
        winner: null, reason: null, round: data.round + 1,
      });
      for (const p of data.players) Object.assign(p, { board: Array(81).fill(0), mistakes: 0, correct: 0, rematch: false });
    }

    startIfReady(now) {
      const { closed, phase, players } = this.data;
      const vote = phase === 'lobby' ? 'ready' : phase === 'result' ? 'rematch' : null;
      if (closed || !vote || players.length !== 2 || !players.every((p) => connected(p, now) && p[vote])) return false;
      this.start(now);
      return true;
    }

    finish(winner, reason, now) {
      Object.assign(this.data, { phase: 'result', endAt: now, winner: winner.id, reason });
      for (const p of this.data.players) p.rematch = false;
    }

    remove(p, now, expired = false) {
      const data = this.data;
      const peer = data.players.find((other) => other !== p);
      if (data.phase === 'playing' && peer) this.finish(peer, 'left', now);
      if (expired && data.phase === 'result') {
        const results = data.expiredResults ??= [];
        results.push({ token: p.token, state: { ...this.view(p.token, now), closed: true } });
        if (results.length > 8) results.shift();
      }
      if (data.phase === 'countdown') this.resetCountdown();
      if (p === data.players[0]) {
        data.players = peer ? [peer] : [];
        data.closed = true;
      } else data.players = [peer];
      data.peerLeft = true;
      if (peer) peer.ready = peer.rematch = false;
    }

    tick(now) {
      const data = this.data;
      const guest = data.players[1];
      if (guest && now - guest.seen >= timeout) {
        this.remove(guest, now, true);
        return true;
      }
      if (data.phase === 'countdown') {
        if (guest && !connected(guest, now)) {
          this.resetCountdown();
          return true;
        }
        if (now >= data.startAt) {
          data.phase = 'playing';
          return true;
        }
      }
      return this.startIfReady(now);
    }

    rejectGuest(token, now) {
      const previous = this.data.expiredResults?.find((entry) => entry.token === token);
      return {
        error: '座位已失效，请重新加入房间。',
        state: previous ? { ...previous.state, now } : undefined,
      };
    }

    action(token, { type, index, value }, now) {
      const data = this.data;
      const player = data.players.find((p) => p.token === token);
      if (!player || data.closed) return false;
      player.seen = now;
      if (type === 'leave') this.remove(player, now);
      else if (type === 'ready' && data.phase === 'lobby') {
        player.ready = true;
        this.startIfReady(now);
      } else if (type === 'rematch' && data.phase === 'result') {
        player.rematch = true;
        this.startIfReady(now);
      } else if (type === 'ping') {
        return this.startIfReady(now);
      } else if (type === 'move' && data.phase === 'playing' &&
          Number.isInteger(index) && index >= 0 && index < 81 &&
          Number.isInteger(value) && value >= 0 && value <= 9 &&
          !data.puzzle[index] && player.board[index] !== data.solution[index] && player.board[index] !== value) {
        player.board[index] = value;
        if (value === data.solution[index]) {
          player.correct++;
          if (player.correct === data.puzzle.filter((digit) => !digit).length) this.finish(player, 'solved', now);
        } else if (value && ++player.mistakes >= 3) {
          this.finish(data.players.find((other) => other !== player), 'mistakes', now);
        }
      } else return false;
      return true;
    }

    view(token, now) {
      const { code, difficulty, phase, startAt, endAt, round, puzzle, solution, winner, reason, peerLeft, closed } = this.data;
      const self = this.data.players.find((p) => p.token === token);
      const peer = this.data.players.find((p) => p !== self);
      const filled = (p) => p.board.map((digit, i) => Boolean(digit && digit === solution?.[i]));
      const stats = (p) => ({ name: p.name, ready: p.ready, connected: connected(p, now),
        mistakes: p.mistakes, correct: p.correct, rematch: p.rematch, filled: filled(p) });
      const state = { type: 'state', code, difficulty, phase, now, startAt, endAt, round,
        puzzle: phase === 'lobby' ? null : puzzle, winner, reason, peerLeft, closed };
      if (!self) return { ...state, players: this.data.players.map(stats) };
      return { ...state, self: { ...stats(self), id: self.id, board: self.board }, opponent: peer ? stats(peer) : null };
    }
  }

  const connected = (p, now) => now - p.seen < offline;
  function seat(name, token, now) {
    return { id: crypto.randomUUID(), name, token, seen: now,
      ready: false, rematch: false, board: Array(81).fill(0), mistakes: 0, correct: 0 };
  }

  if (typeof module === 'object') module.exports = { StaticRoom };
  else globalThis.StaticRoom = StaticRoom;
})();
