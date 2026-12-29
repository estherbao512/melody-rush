/**
 * WebRTC P2P Multiplayer Room Manager powered by PeerJS.
 * Allows creating & joining rooms by a 6-character code with zero backend server.
 */
window.RoomNetwork = class RoomNetwork {
  static PREFIX = 'melodyrush-v1-';

  constructor(callbacks = {}) {
    this.peer = null;
    this.role = null; // 'host' | 'guest'
    this.roomCode = null;
    this.myId = null;
    this.hostConn = null;
    this.guestConns = new Map(); // peerId -> DataConnection
    this.callbacks = callbacks;
  }

  static generateCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  _ensurePeerLib() {
    if (typeof window.Peer === 'undefined') {
      throw new Error('Không thể tải thư viện kết nối PeerJS. Hãy kiểm tra kết nối mạng!');
    }
  }

  createRoom(code = RoomNetwork.generateCode()) {
    this._ensurePeerLib();
    this.disconnect();

    this.role = 'host';
    this.roomCode = code.toUpperCase();
    const peerId = RoomNetwork.PREFIX + this.roomCode;

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = new window.Peer(peerId, { debug: 0 });
      this.peer = peer;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.disconnect();
        reject(new Error('Hết thời gian kết nối máy chủ phòng. Thử lại nhé!'));
      }, 12000);

      peer.on('open', (id) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.myId = id;
        resolve({ roomCode: this.roomCode, peerId: id });
      });

      peer.on('connection', (conn) => {
        conn.on('open', () => {
          this.guestConns.set(conn.peer, conn);
          this.callbacks.onGuestConnected?.(conn.peer);
        });

        conn.on('data', (msg) => {
          this.callbacks.onMessage?.(msg, conn.peer);
        });

        conn.on('close', () => {
          this.guestConns.delete(conn.peer);
          this.callbacks.onGuestDisconnected?.(conn.peer);
        });

        conn.on('error', () => {
          this.guestConns.delete(conn.peer);
          this.callbacks.onGuestDisconnected?.(conn.peer);
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (err.type === 'unavailable-id') {
            reject(new Error('Mã phòng bị trùng, hãy thử tạo lại!'));
          } else {
            reject(new Error(`Lỗi kết nối phòng: ${err.message || err.type}`));
          }
        } else {
          this.callbacks.onError?.(err);
        }
      });
    });
  }

  joinRoom(code, playerProfile) {
    this._ensurePeerLib();
    this.disconnect();

    this.role = 'guest';
    this.roomCode = code.trim().toUpperCase();
    const hostPeerId = RoomNetwork.PREFIX + this.roomCode;

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = new window.Peer(undefined, { debug: 0 });
      this.peer = peer;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.disconnect();
        reject(new Error('Không tìm thấy phòng hoặc chủ phòng không phản hồi. Kiểm tra lại mã phòng!'));
      }, 12000);

      peer.on('open', (id) => {
        this.myId = id;
        const conn = peer.connect(hostPeerId, { reliable: true });
        this.hostConn = conn;

        conn.on('open', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          conn.send({ type: 'join', player: playerProfile });
          resolve({ roomCode: this.roomCode, peerId: id });
        });

        conn.on('data', (msg) => {
          this.callbacks.onMessage?.(msg, hostPeerId);
        });

        conn.on('close', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error('Kết nối tới phòng bị đóng.'));
          } else {
            this.callbacks.onHostDisconnected?.();
          }
        });

        conn.on('error', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error('Không thể kết nối tới chủ phòng.'));
          } else {
            this.callbacks.onHostDisconnected?.();
          }
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (err.type === 'peer-unavailable') {
            reject(new Error(`Không tìm thấy phòng "${this.roomCode}". Kiểm tra lại mã phòng nhé!`));
          } else {
            reject(new Error(`Lỗi kết nối: ${err.message || err.type}`));
          }
        } else {
          this.callbacks.onError?.(err);
        }
      });
    });
  }

  broadcast(msg) {
    if (this.role !== 'host') return;
    for (const conn of this.guestConns.values()) {
      if (conn.open) {
        try { conn.send(msg); } catch { /* ignore closed channel */ }
      }
    }
  }

  sendToPeer(peerId, msg) {
    const conn = this.guestConns.get(peerId);
    if (conn && conn.open) {
      try { conn.send(msg); } catch { /* ignore */ }
    }
  }

  sendToHost(msg) {
    if (this.role === 'guest' && this.hostConn && this.hostConn.open) {
      try { this.hostConn.send(msg); } catch { /* ignore */ }
    }
  }

  disconnect() {
    for (const conn of this.guestConns.values()) {
      try { conn.close(); } catch { /* ignore */ }
    }
    this.guestConns.clear();
    if (this.hostConn) {
      try { this.hostConn.close(); } catch { /* ignore */ }
      this.hostConn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch { /* ignore */ }
      this.peer = null;
    }
    this.role = null;
    this.roomCode = null;
    this.myId = null;
  }
};
