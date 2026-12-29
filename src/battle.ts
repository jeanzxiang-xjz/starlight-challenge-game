import { LEVELS, type ColorId } from './config';
import type { Game } from './game';
import { BattleLink, NetError } from './net/peer';
import type { BattleMsg, Snapshot } from './net/protocol';
import { hashSeed, mulberry32, randomRoomCode, randomSeed } from './rng';
import { sfx } from './audio';

export type Side = 'host' | 'guest';
export type Winner = Side | 'draw';

export interface BattleUi {
  onLobby(state: LobbyState): void;
  onError(message: string): void;
  onCountdown(n: number | null): void;
  onHud(hud: BattleHud): void;
  onSnap(snap: Snapshot | null): void;
  onJam(kind: 'send' | 'recv', pts?: number): void;
  onRound(info: RoundInfo): void;
  onMatch(info: MatchInfo): void;
  onDisconnect(message: string, canRetry: boolean): void;
  onBanner(text: string | null): void;
}

export interface LobbyState {
  phase: 'idle' | 'creating' | 'hosting' | 'joining' | 'connected';
  code: string;
  hint: string;
}

export interface BattleHud {
  active: boolean;
  you: number;
  foe: number;
  round: number;
  seriesYou: number;
  seriesFoe: number;
}

export interface RoundInfo {
  winner: 'you' | 'foe' | 'draw';
  hostWins: number;
  guestWins: number;
  reason: string;
  round: number;
}

export interface MatchInfo {
  winner: 'you' | 'foe' | 'draw';
  seriesYou: number;
  seriesFoe: number;
  reason: string;
}

interface Claim {
  kind: 'clear' | 'overflow';
  elapsed: number;
  score: number;
}

const WIN_NEED = 3;
const MAX_ROUNDS = 5;
const SNAP_MS = 120;
const TIE_MS = 80;

export class BattleMatch {
  readonly link = new BattleLink();
  role: Side | null = null;
  code = '';
  active = false;
  playing = false;
  round = 0;
  hostWins = 0;
  guestWins = 0;
  hostTotal = 0;
  guestTotal = 0;
  matchSeed = 0;
  private snapTimer = 0;
  private roundOver = false;
  private localClaim: Claim | null = null;
  private remoteClaim: Claim | null = null;
  private settleTimer = 0;
  private rematchWanted = false;
  private foeRematch = false;
  private lastSnap: Snapshot | null = null;
  private reconnecting = false;
  private closed = false;

  constructor(
    private game: Game,
    private ui: BattleUi,
  ) {
    this.link.onMessage = (msg) => this.onMsg(msg);
    this.link.onClose = () => this.onDrop();
  }

  get hud(): BattleHud {
    const you = this.role === 'guest' ? this.guestWins : this.hostWins;
    const foe = this.role === 'guest' ? this.hostWins : this.guestWins;
    return {
      active: this.active,
      you: this.game.score,
      foe: this.lastSnap?.sc ?? 0,
      round: this.round,
      seriesYou: you,
      seriesFoe: foe,
    };
  }

  inviteUrl() {
    const url = new URL(location.href);
    url.searchParams.set('room', this.code);
    return url.toString();
  }

  async createRoom() {
    this.resetSession();
    this.role = 'host';
    this.ui.onLobby({ phase: 'creating', code: '', hint: '正在创建房间…' });
    let lastErr: unknown;
    for (let i = 0; i < 8; i++) {
      const code = randomRoomCode();
      try {
        await this.link.host(code);
        this.code = code;
        this.ui.onLobby({ phase: 'hosting', code, hint: '把 4 位码发给朋友，或复制邀请链接' });
        await this.link.waitForGuest();
        this.link.send({ t: 'hello', role: 'host' });
        this.ui.onLobby({ phase: 'connected', code, hint: '对手已加入，准备开始' });
        this.beginMatch(randomSeed());
        return;
      } catch (err) {
        lastErr = err;
        this.link.destroy();
        if (err instanceof NetError && err.code === 'taken') continue;
        break;
      }
    }
    const msg = lastErr instanceof Error ? lastErr.message : '创建房间失败';
    this.ui.onError(msg);
    this.ui.onLobby({ phase: 'idle', code: '', hint: msg });
  }

  async joinRoom(code: string) {
    this.resetSession();
    this.role = 'guest';
    this.code = code;
    this.ui.onLobby({ phase: 'joining', code, hint: '正在加入房间…' });
    try {
      await this.link.join(code);
      this.link.send({ t: 'hello', role: 'guest' });
      this.ui.onLobby({ phase: 'connected', code, hint: '已进入房间，等待开局' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '加入失败';
      this.ui.onError(msg);
      this.ui.onLobby({ phase: 'idle', code, hint: msg });
    }
  }

  leave() {
    this.link.send({ t: 'bye' });
    this.shutdown('已离开对战');
  }

  requestRematch() {
    this.rematchWanted = true;
    this.link.send({ t: 'rematch' });
    this.ui.onBanner('已准备再来一局，等待对手…');
    if (this.role === 'host' && this.foeRematch) this.beginMatch(randomSeed());
  }

  noteLocalClear(elapsed: number, score: number) {
    if (!this.active || this.roundOver) return;
    this.localClaim = { kind: 'clear', elapsed, score };
    this.link.send({ t: 'clear', elapsed, score });
    this.game.paused = true;
    if (this.role === 'host') this.trySettle();
  }

  noteLocalOverflow(score: number) {
    if (!this.active || this.roundOver) return;
    this.localClaim = { kind: 'overflow', elapsed: this.game.elapsedMs, score };
    this.link.send({ t: 'overflow', score });
    this.game.paused = true;
    if (this.role === 'host') this.trySettle();
  }

  noteBurst(pts: number, color: ColorId) {
    if (!this.active || !this.playing || this.roundOver) return;
    this.link.send({ t: 'burst', pts, color, row: this.game.makeJamRow() });
    this.ui.onJam('send', pts);
    sfx.sendJam();
  }

  tick() {
    if (!this.active) return;
    this.ui.onHud(this.hud);
  }

  shutdown(reason?: string) {
    this.closed = true;
    this.active = false;
    this.playing = false;
    this.stopSnap();
    window.clearTimeout(this.settleTimer);
    this.link.destroy();
    this.game.battleMode = false;
    this.game.rng = Math.random;
    this.game.paused = true;
    this.ui.onSnap(null);
    this.ui.onCountdown(null);
    this.ui.onBanner(null);
    this.ui.onHud({ active: false, you: 0, foe: 0, round: 0, seriesYou: 0, seriesFoe: 0 });
    if (reason) this.ui.onDisconnect(reason, false);
  }

  private resetSession() {
    this.closed = false;
    this.active = false;
    this.playing = false;
    this.round = 0;
    this.hostWins = 0;
    this.guestWins = 0;
    this.hostTotal = 0;
    this.guestTotal = 0;
    this.roundOver = false;
    this.localClaim = null;
    this.remoteClaim = null;
    this.rematchWanted = false;
    this.foeRematch = false;
    this.lastSnap = null;
    this.reconnecting = false;
    this.stopSnap();
  }

  private beginMatch(seed: number) {
    this.active = true;
    this.matchSeed = seed;
    this.round = 0;
    this.hostWins = 0;
    this.guestWins = 0;
    this.hostTotal = 0;
    this.guestTotal = 0;
    this.rematchWanted = false;
    this.foeRematch = false;
    this.game.battleMode = true;
    if (this.role === 'host') {
      this.link.send({ t: 'match', seed, round: 0, hostWins: 0, guestWins: 0 });
      this.startRound(0, hashSeed(seed, 0));
    }
  }

  private startRound(round: number, seed: number) {
    this.round = round;
    this.roundOver = false;
    this.localClaim = null;
    this.remoteClaim = null;
    this.playing = false;
    this.game.rng = mulberry32(seed);
    this.game.loadLevel(Math.min(round, LEVELS.length - 1));
    this.game.paused = true;
    this.ui.onSnap(this.lastSnap);
    this.ui.onHud(this.hud);
    this.ui.onBanner(null);
    void this.runCountdown(round, seed);
  }

  private async runCountdown(round: number, seed: number) {
    if (this.role === 'host') this.link.send({ t: 'go', round, seed });
    for (const n of [3, 2, 1]) {
      if (this.closed || !this.active) return;
      this.ui.onCountdown(n);
      sfx.count(n);
      await wait(800);
    }
    if (this.closed || !this.active) return;
    this.ui.onCountdown(0);
    sfx.count(0);
    await wait(420);
    this.ui.onCountdown(null);
    if (this.closed || !this.active) return;
    this.game.paused = false;
    this.playing = true;
    this.startSnap();
  }

  private startSnap() {
    this.stopSnap();
    const pump = () => {
      if (!this.active || this.closed) return;
      this.link.send({ t: 'snap', s: this.game.snapshot() });
      this.snapTimer = window.setTimeout(pump, SNAP_MS);
    };
    pump();
  }

  private stopSnap() {
    window.clearTimeout(this.snapTimer);
    this.snapTimer = 0;
  }

  private onMsg(msg: BattleMsg) {
    switch (msg.t) {
      case 'hello':
        break;
      case 'full':
        this.ui.onError('房间已满，这个房间已经有两个人了');
        this.shutdown();
        break;
      case 'match':
        if (this.role === 'guest') this.beginMatch(msg.seed);
        break;
      case 'go':
        if (this.role === 'guest' && this.active) this.startRound(msg.round, msg.seed);
        break;
      case 'snap':
        this.lastSnap = msg.s;
        this.ui.onSnap(msg.s);
        this.ui.onHud(this.hud);
        break;
      case 'burst':
        if (this.playing && !this.roundOver) {
          const row = Array.isArray(msg.row) && msg.row.length ? msg.row : this.game.makeJamRow();
          this.game.interfere(row);
          this.ui.onJam('recv', msg.pts);
        }
        break;
      case 'clear':
        this.remoteClaim = { kind: 'clear', elapsed: msg.elapsed, score: msg.score };
        if (this.role === 'host') this.trySettle();
        break;
      case 'overflow':
        this.remoteClaim = { kind: 'overflow', elapsed: 1e12, score: msg.score };
        if (this.role === 'host') this.trySettle();
        break;
      case 'round':
        if (this.role === 'guest') this.applyRound(msg);
        break;
      case 'matchover':
        if (this.role === 'guest') this.applyMatch(msg);
        break;
      case 'rematch':
        this.foeRematch = true;
        if (this.role === 'host' && this.rematchWanted) this.beginMatch(randomSeed());
        else this.ui.onBanner('对手想再来一局');
        break;
      case 'bye':
        this.shutdown('对手离开了房间');
        break;
      default:
        break;
    }
  }

  /**
   * Host referee. First decisive claim wins:
   * - a clear beats a later overflow
   * - if both clear within TIE_MS, higher score wins; still tied → host wins
   * - if both overflow, the round is a draw
   */
  private trySettle() {
    if (this.role !== 'host' || this.roundOver || !this.active) return;
    const host = this.roleClaim('host');
    const guest = this.roleClaim('guest');
    if (!host && !guest) return;

    if (host && guest) {
      this.finishRound(this.decide(host, guest));
      return;
    }

    const only = host ?? guest!;
    if (only.kind === 'clear') {
      window.clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => {
        if (this.roundOver) return;
        const h = this.roleClaim('host');
        const g = this.roleClaim('guest');
        if (h && g) this.finishRound(this.decide(h, g));
        else if (h?.kind === 'clear') this.finishRound({ winner: 'host', reason: '先达到本关目标分' });
        else if (g?.kind === 'clear') this.finishRound({ winner: 'guest', reason: '先达到本关目标分' });
      }, 220);
      return;
    }

    // one overflow, waiting to see if the other already cleared
    window.clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => {
      if (this.roundOver) return;
      const h = this.roleClaim('host');
      const g = this.roleClaim('guest');
      if (h && g) this.finishRound(this.decide(h, g));
      else if (h?.kind === 'overflow' && !g) this.finishRound({ winner: 'guest', reason: '对手星星溢出' });
      else if (g?.kind === 'overflow' && !h) this.finishRound({ winner: 'host', reason: '对手星星溢出' });
    }, 280);
  }

  private roleClaim(side: Side): Claim | null {
    if (this.role === side) return this.localClaim;
    return this.remoteClaim;
  }

  private decide(host: Claim, guest: Claim): { winner: Winner; reason: string } {
    if (host.kind === 'clear' && guest.kind === 'clear') {
      const dt = host.elapsed - guest.elapsed;
      if (Math.abs(dt) > TIE_MS) {
        return dt < 0
          ? { winner: 'host', reason: '几乎同时达标，用时更短者获胜' }
          : { winner: 'guest', reason: '几乎同时达标，用时更短者获胜' };
      }
      if (host.score !== guest.score) {
        return host.score > guest.score
          ? { winner: 'host', reason: '同时达标且用时接近，分数更高者获胜' }
          : { winner: 'guest', reason: '同时达标且用时接近，分数更高者获胜' };
      }
      return { winner: 'host', reason: '同时达标且分数相同，本局由房主获胜' };
    }
    if (host.kind === 'clear' && guest.kind === 'overflow') return { winner: 'host', reason: '对手星星溢出' };
    if (guest.kind === 'clear' && host.kind === 'overflow') return { winner: 'guest', reason: '对手星星溢出' };
    return { winner: 'draw', reason: '双方都溢出了，本小局平局' };
  }

  private finishRound(result: { winner: Winner; reason: string }) {
    if (this.roundOver) return;
    this.roundOver = true;
    this.playing = false;
    this.game.paused = true;
    this.stopSnap();
    window.clearTimeout(this.settleTimer);

    const hostScore = this.role === 'host' ? this.game.score : (this.lastSnap?.sc ?? this.remoteClaim?.score ?? 0);
    const guestScore = this.role === 'guest' ? this.game.score : (this.lastSnap?.sc ?? this.remoteClaim?.score ?? 0);
    this.hostTotal += hostScore;
    this.guestTotal += guestScore;
    if (result.winner === 'host') this.hostWins += 1;
    if (result.winner === 'guest') this.guestWins += 1;

    const payload: Extract<BattleMsg, { t: 'round' }> = {
      t: 'round',
      round: this.round,
      winner: result.winner,
      hostScore,
      guestScore,
      hostWins: this.hostWins,
      guestWins: this.guestWins,
      reason: result.reason,
    };
    this.link.send(payload);
    this.applyRound(payload);
  }

  private applyRound(msg: Extract<BattleMsg, { t: 'round' }>) {
    this.roundOver = true;
    this.playing = false;
    this.game.paused = true;
    this.stopSnap();
    this.hostWins = msg.hostWins;
    this.guestWins = msg.guestWins;
    const youWon = (this.role === 'host' && msg.winner === 'host') || (this.role === 'guest' && msg.winner === 'guest');
    const foeWon = (this.role === 'host' && msg.winner === 'guest') || (this.role === 'guest' && msg.winner === 'host');
    this.ui.onHud(this.hud);
    this.ui.onRound({
      winner: msg.winner === 'draw' ? 'draw' : youWon ? 'you' : foeWon ? 'foe' : 'draw',
      hostWins: msg.hostWins,
      guestWins: msg.guestWins,
      reason: msg.reason,
      round: msg.round,
    });
    if (youWon) sfx.roundWin();
    else sfx.roundLose();

    const decided = msg.hostWins >= WIN_NEED || msg.guestWins >= WIN_NEED;
    const last = msg.round >= MAX_ROUNDS - 1;
    window.setTimeout(() => {
      if (this.closed || !this.active) return;
      if (decided || last) this.finishMatch();
      else if (this.role === 'host') this.startRound(msg.round + 1, hashSeed(this.matchSeed, msg.round + 1));
    }, 1800);
  }

  /**
   * After 5 rounds nobody may have 3 wins if some rounds were draws.
   * Tie-break: more round wins, then higher total score, then a draw.
   */
  private finishMatch() {
    if (this.role !== 'host') return;
    let winner: Winner = 'draw';
    let reason = '五局打完，双方战平';
    if (this.hostWins !== this.guestWins) {
      winner = this.hostWins > this.guestWins ? 'host' : 'guest';
      reason = winner === 'host' ? '房主拿下更多小局' : '挑战者拿下更多小局';
    } else if (this.hostWins >= WIN_NEED || this.guestWins >= WIN_NEED) {
      winner = this.hostWins > this.guestWins ? 'host' : 'guest';
      reason = '先赢满 3 小局';
    } else if (this.hostTotal !== this.guestTotal) {
      winner = this.hostTotal > this.guestTotal ? 'host' : 'guest';
      reason = '小局胜场相同，总分更高者获胜';
    }
    if (this.hostWins >= WIN_NEED) {
      winner = 'host';
      reason = '先赢满 3 小局';
    } else if (this.guestWins >= WIN_NEED) {
      winner = 'guest';
      reason = '先赢满 3 小局';
    }
    const payload: Extract<BattleMsg, { t: 'matchover' }> = {
      t: 'matchover',
      winner,
      hostWins: this.hostWins,
      guestWins: this.guestWins,
      hostTotal: this.hostTotal,
      guestTotal: this.guestTotal,
      reason,
    };
    this.link.send(payload);
    this.applyMatch(payload);
  }

  private applyMatch(msg: Extract<BattleMsg, { t: 'matchover' }>) {
    this.playing = false;
    this.game.paused = true;
    const youWon = (this.role === 'host' && msg.winner === 'host') || (this.role === 'guest' && msg.winner === 'guest');
    const foeWon = (this.role === 'host' && msg.winner === 'guest') || (this.role === 'guest' && msg.winner === 'host');
    this.ui.onHud(this.hud);
    this.ui.onMatch({
      winner: msg.winner === 'draw' ? 'draw' : youWon ? 'you' : foeWon ? 'foe' : 'draw',
      seriesYou: this.role === 'guest' ? msg.guestWins : msg.hostWins,
      seriesFoe: this.role === 'guest' ? msg.hostWins : msg.guestWins,
      reason: msg.reason,
    });
    if (youWon) sfx.win();
    else sfx.lose();
  }

  private onDrop() {
    if (this.closed || this.reconnecting) return;
    this.reconnecting = true;
    this.playing = false;
    this.game.paused = true;
    this.ui.onDisconnect('对手连接断开，正在尝试重连…', true);
    void this.tryReconnect();
  }

  private async tryReconnect() {
    try {
      if (this.role === 'guest') await this.link.reconnectGuest(this.code);
      else await this.link.waitForGuest(8000);
      this.reconnecting = false;
      this.ui.onBanner('已重新连上对手');
      this.ui.onDisconnect('', false);
      if (this.active && !this.roundOver) {
        this.game.paused = false;
        this.playing = true;
        this.startSnap();
      }
    } catch {
      this.reconnecting = false;
      this.shutdown('对手离开或连接断开，本场对战结束');
    }
  }
}

function wait(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}
