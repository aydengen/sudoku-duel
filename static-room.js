(() => {
  const timeout = 60_000;
  const offline = 20_000;
  const levels = ['easy', 'medium', 'hard'];

  class StaticRoom {
    constructor(data, createPuzzle, clock = (now) => now) {
      this.data = data;
      this.createPuzzle = createPuzzle;
      this.clock = clock;
      this.lastTick = data.serverOwned ? data.clockAt : undefined;
    }

    static create(code, name, token, difficulty, now, createPuzzle, clock) {
      return new StaticRoom({
        code, difficulty: levels.includes(difficulty) ? difficulty : 'medium',
        phase: 'lobby', round: 0, players: [seat(name, token, now)],
      }, createPuzzle, clock);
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
      if (data.players.length >= 8) return '这个房间已有 8 位玩家。';
      if (data.closed) return '这个房间已关闭。';
      if (['countdown', 'playing'].includes(data.phase)) return '这局还在进行中，请下一局再加入。';
      if (data.players.some((p) => p.name === name)) return '此昵称已在房间中。';
      this.resetCountdown();
      data.players.push(seat(name, token, now));
      data.round = 0;
      data.series = data.players.map(({ id, name }) => ({ id, name, wins: 0 }));
      data.peerLeft = false;
      return '';
    }

    resetCountdown() {
      Object.assign(this.data, { phase: 'lobby', countdownMs: 0 });
      for (const p of this.data.players) p.ready = false;
    }

    start(now) {
      const data = this.data;
      Object.assign(data, this.createPuzzle(data.difficulty), {
        phase: 'countdown', countdownMs: 3000, elapsedMs: 0,
        winner: null, reason: null,
      });
      if (data.serverOwned) data.countdownAt = now + 3000;
      this.lastTick = this.clock(now);
      for (const p of data.players) Object.assign(p, { board: Array(81).fill(0), mistakes: 0, correct: 0, rematch: false, eliminated: false });
    }

    startIfReady(now) {
      const { closed, phase, players } = this.data;
      const vote = phase === 'lobby' ? 'ready' : phase === 'result' ? 'rematch' : null;
      if (closed || !vote || players.length < 2 || !players.every((p) => connected(p, now) && p[vote])) return false;
      this.start(now);
      return true;
    }

    finish(winner, reason, now) {
      this.updateClock(now);
      Object.assign(this.data, { phase: 'result', winner: winner?.id ?? null, reason });
      this.data.series ??= this.data.players.map(({ id, name }) => ({ id, name, wins: 0 }));
      if (winner) this.data.series.find(({ id }) => id === winner.id).wins++;
      for (const p of this.data.players) p.rematch = false;
    }

    updateClock(now) {
      if (this.data.serverOwned) {
        if (this.data.phase === 'countdown') this.data.countdownMs = Math.max(0, this.data.countdownAt - now);
        if (this.data.phase === 'playing') this.data.elapsedMs = Math.max(0, now - this.data.playAt);
        return;
      }
      const tick = this.clock(now);
      const delta = Math.max(0, tick - (this.lastTick ?? tick));
      this.lastTick = tick;
      if (this.data.phase === 'countdown') this.data.countdownMs = Math.max(0, (this.data.countdownMs ?? 3000) - delta);
      if (this.data.phase === 'playing') this.data.elapsedMs = (this.data.elapsedMs ?? 0) + delta;
    }

    remove(p, now, expired = false) {
      const data = this.data;
      const remaining = data.players.filter((other) => other !== p);
      const active = remaining.filter((other) => !other.eliminated);
      if (data.phase === 'playing' && active.length <= 1) this.finish(active[0], 'left', now);
      if (p === data.players[0] && !data.serverOwned && data.phase === 'playing') this.finish(null, 'host-left', now);
      if (expired && data.phase === 'result') {
        const results = data.expiredResults ??= [];
        results.push({ token: p.token, state: { ...this.view(p.token, now), closed: true } });
        if (results.length > 8) results.shift();
      }
      if (data.phase === 'countdown') this.resetCountdown();
      if (p === data.players[0] && !data.serverOwned) data.closed = true;
      data.players = remaining;
      data.peerLeft = true;
      for (const other of remaining) other.ready = other.rematch = false;
    }

    tick(now) {
      this.updateClock(now);
      const data = this.data;
      const guest = data.players.find((p, i) => (data.serverOwned || i > 0) && now - (p.disconnectedAt ?? p.seen) >= timeout);
      if (guest) {
        this.remove(guest, now, true);
        return true;
      }
      if (data.phase === 'countdown') {
        if (data.players.some((p) => !connected(p, now))) {
          this.resetCountdown();
          return true;
        }
        if (!data.countdownMs) {
          data.phase = 'playing';
          if (data.serverOwned) data.playAt = now;
          data.round++;
          return true;
        }
      }
      return this.startIfReady(now);
    }

    rejectGuest(token) {
      const previous = this.data.expiredResults?.find((entry) => entry.token === token);
      return {
        error: '座位已失效，请重新加入房间。',
        state: previous?.state,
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
      } else if (type === 'move' && data.phase === 'playing' && !player.eliminated &&
          Number.isInteger(index) && index >= 0 && index < 81 &&
          Number.isInteger(value) && value >= 0 && value <= 9 &&
          !data.puzzle[index] && player.board[index] !== data.solution[index] && player.board[index] !== value) {
        player.board[index] = value;
        if (value === data.solution[index]) {
          player.correct++;
          if (player.correct === data.puzzle.filter((digit) => !digit).length) this.finish(player, 'solved', now);
        } else if (value && ++player.mistakes >= 3) {
          player.eliminated = true;
          const active = data.players.filter((p) => !p.eliminated);
          if (active.length <= 1) this.finish(active[0], 'mistakes', now);
        }
      } else return false;
      return true;
    }

    view(token, now) {
      this.updateClock(now);
      const { code, difficulty, phase, round, puzzle, solution, winner, reason, peerLeft, closed,
        countdownMs, elapsedMs, series } = this.data;
      const revealed = phase === 'playing' || phase === 'result';
      const self = this.data.players.find((p) => p.token === token);
      const peer = this.data.players.find((p) => p !== self);
      const filled = (p) => p.board.map((digit, i) => Boolean(digit && digit === solution?.[i]));
      const stats = (p) => ({ id: p.id, name: p.name, ready: p.ready, connected: connected(p, now), eliminated: !!p.eliminated,
        mistakes: p.mistakes, correct: p.correct, rematch: p.rematch, filled: filled(p) });
      const state = { type: 'state', code, difficulty, phase, countdownMs, elapsedMs,
        round: round + Number(phase === 'countdown'), puzzle: revealed ? puzzle : null,
        winner, reason, peerLeft, closed, capacity: 8, players: this.data.players.map(stats),
        series: series?.map(({ name, wins }) => ({ name, wins })) };
      if (!self) return { ...state, players: this.data.players.map(stats) };
      return { ...state, self: { ...stats(self), id: self.id, board: revealed ? self.board : null },
        opponent: peer ? stats(peer) : null };
    }
  }

  const connected = (p, now) => p.disconnectedAt == null && now - p.seen < offline;
  function seat(name, token, now) {
    return { id: crypto.randomUUID(), name, token, seen: now,
      ready: false, rematch: false, board: Array(81).fill(0), mistakes: 0, correct: 0 };
  }

  if (typeof module === 'object') module.exports = { StaticRoom };
  else globalThis.StaticRoom = StaticRoom;
})();
