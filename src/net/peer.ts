import { Peer, type DataConnection, type PeerError } from 'peerjs';
import { isBattleMsg, type BattleMsg } from './protocol';
import { peerIdForRoom } from '../rng';

/** PeerJS cloud signaling plus public STUN/TURN that ships with PeerJS (no user account). */
export const PEER_ICE: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.qq.com:3478' },
  {
    urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'],
    username: 'peerjs',
    credential: 'peerjsp',
  },
];

export type NetErrorCode =
  | 'signal'
  | 'timeout'
  | 'unavailable'
  | 'taken'
  | 'full'
  | 'nat'
  | 'closed'
  | 'unknown';

export class NetError extends Error {
  constructor(
    readonly code: NetErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function peerOptions() {
  return {
    debug: 0,
    config: { iceServers: PEER_ICE, sdpSemantics: 'unified-plan' as const },
  };
}

function mapPeerError(err: PeerError<string> | Error): NetError {
  const type = 'type' in err ? String(err.type) : '';
  if (type === 'unavailable-id') return new NetError('taken', '这个房间码刚被占用，请再创建一个');
  if (type === 'peer-unavailable') return new NetError('unavailable', '找不到这个房间，请核对 4 位码');
  if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
    return new NetError('signal', '连不上匹配服务器，请检查网络后重试');
  }
  if (type === 'webrtc' || type === 'negotiation-failed') {
    return new NetError('nat', '双方网络没能打通。若都在严格防火墙或对称 NAT 后，需要换一个网络再试');
  }
  return new NetError('unknown', err.message || '连接失败，请稍后重试');
}

function waitOpen(peer: Peer, ms: number) {
  return new Promise<string>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new NetError('timeout', '匹配服务器响应超时，请稍后重试')), ms);
    peer.on('open', (id) => {
      window.clearTimeout(t);
      resolve(id);
    });
    peer.on('error', (err) => {
      window.clearTimeout(t);
      reject(mapPeerError(err));
    });
  });
}

export class BattleLink {
  peer: Peer | null = null;
  conn: DataConnection | null = null;
  onMessage: ((msg: BattleMsg) => void) | null = null;
  onClose: (() => void) | null = null;
  private closed = false;

  get connected() {
    return !!this.conn?.open;
  }

  send(msg: BattleMsg) {
    if (!this.conn?.open) return false;
    try {
      this.conn.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  destroy() {
    this.closed = true;
    try {
      this.conn?.close();
    } catch {
      /* already closed */
    }
    try {
      this.peer?.destroy();
    } catch {
      /* already destroyed */
    }
    this.conn = null;
    this.peer = null;
  }

  private bindConn(conn: DataConnection) {
    this.conn = conn;
    conn.on('data', (raw) => {
      if (isBattleMsg(raw)) this.onMessage?.(raw);
    });
    conn.on('close', () => {
      if (!this.closed) this.onClose?.();
    });
    conn.on('error', () => {
      if (!this.closed) this.onClose?.();
    });
  }

  async host(code: string) {
    this.destroy();
    this.closed = false;
    const peer = new Peer(peerIdForRoom(code), peerOptions());
    this.peer = peer;
    await waitOpen(peer, 10000);
    peer.on('disconnected', () => {
      if (!this.closed && !peer.destroyed) peer.reconnect();
    });
    return peer;
  }

  waitForGuest(timeoutMs = 120000) {
    const peer = this.peer;
    if (!peer) return Promise.reject(new NetError('closed', '房间已关闭'));
    return new Promise<DataConnection>((resolve, reject) => {
      const t = window.setTimeout(() => reject(new NetError('timeout', '等待对手超时，可以重新创建房间')), timeoutMs);
      const onConn = (conn: DataConnection) => {
        if (this.conn?.open) {
          conn.on('open', () => {
            try {
              conn.send({ t: 'full' } satisfies BattleMsg);
            } catch {
              /* ignore */
            }
            conn.close();
          });
          return;
        }
        window.clearTimeout(t);
        peer.off('connection', onConn);
        const fail = window.setTimeout(() => reject(new NetError('nat', '对手连进来了，但直连没有打通。请换网络后重试')), 12000);
        conn.on('open', () => {
          window.clearTimeout(fail);
          this.bindConn(conn);
          resolve(conn);
        });
        conn.on('error', (err) => {
          window.clearTimeout(fail);
          reject(mapPeerError(err));
        });
      };
      peer.on('connection', onConn);
      peer.on('error', (err) => {
        window.clearTimeout(t);
        reject(mapPeerError(err));
      });
    });
  }

  async join(code: string) {
    this.destroy();
    this.closed = false;
    const peer = new Peer(peerOptions());
    this.peer = peer;
    await waitOpen(peer, 10000);
    peer.on('disconnected', () => {
      if (!this.closed && !peer.destroyed) peer.reconnect();
    });
    const conn = peer.connect(peerIdForRoom(code), { reliable: true });
    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(
        () => reject(new NetError('nat', '找到房间了，但双方直连失败。若网络较严，请换 Wi-Fi 或热点再试')),
        12000,
      );
      conn.on('open', () => {
        window.clearTimeout(t);
        resolve();
      });
      conn.on('error', (err) => {
        window.clearTimeout(t);
        reject(mapPeerError(err));
      });
      peer.on('error', (err) => {
        window.clearTimeout(t);
        reject(mapPeerError(err));
      });
    });
    this.bindConn(conn);
    return conn;
  }

  /** Best-effort reconnect of the data channel after a drop. Signaling must still work. */
  async reconnectGuest(code: string) {
    if (!this.peer || this.peer.destroyed) return this.join(code);
    if (this.peer.disconnected) this.peer.reconnect();
    const conn = this.peer.connect(peerIdForRoom(code), { reliable: true });
    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(() => reject(new NetError('timeout', '重连超时')), 8000);
      conn.on('open', () => {
        window.clearTimeout(t);
        resolve();
      });
      conn.on('error', (err) => {
        window.clearTimeout(t);
        reject(mapPeerError(err));
      });
    });
    this.bindConn(conn);
  }
}
