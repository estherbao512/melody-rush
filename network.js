/**
 * NAT-proof Multiplayer Room Manager over Secure WebSocket (MQTT over WSS port 443).
 * Solves Symmetric NAT / 4G-5G CGNAT connection failures where PeerJS/WebRTC P2P
 * blocks specific pairs of players (e.g. A <-> B) from connecting.
 *
 * Keeps the exact same public API as the previous RoomNetwork class:
 *  - createRoom(code)
 *  - joinRoom(code, playerProfile)
 *  - broadcast(msg)
 *  - sendToPeer(peerId, msg)
 *  - sendToHost(msg)
 *  - disconnect()
 */
window.RoomNetwork = class RoomNetwork {
  static BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
  ];

  constructor(callbacks = {}) {
    this.client = null;
    this.role = null; // 'host' | 'guest'
    this.roomCode = null;
    this.myId = null;
    this.knownGuests = new Set();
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

  static generateClientId(prefix) {
    const rand = Math.random().toString(36).slice(2, 10);
    return `mr_${prefix}_${Date.now().toString(36)}_${rand}`;
  }

  _topic(suffix) {
    return `melodyrush/v2/${this.roomCode}/${suffix}`;
  }

  _ensureLib() {
    if (typeof window.mqtt === 'undefined') {
      throw new Error('Không thể tải thư viện kết nối phòng. Hãy kiểm tra kết nối mạng và bấm F5!');
    }
  }

  _connectBroker(brokerUrl, clientId, willConfig, timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const client = window.mqtt.connect(brokerUrl, {
        clientId,
        clean: true,
        connectTimeout: timeoutMs,
        reconnectPeriod: 2500,
        keepalive: 25,
        will: willConfig,
      });

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { client.end(true); } catch { /* ignore */ }
        reject(new Error('Broker timeout'));
      }, timeoutMs);

      client.once('connect', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(client);
      });

      client.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { client.end(true); } catch { /* ignore */ }
        reject(err || new Error('Broker error'));
      });
    });
  }

  async _connectWithFallback(clientId, willConfig) {
    this._ensureLib();
    let lastErr = null;
    for (const url of RoomNetwork.BROKERS) {
      try {
        return await this._connectBroker(url, clientId, willConfig, 6500);
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(`Không thể kết nối máy chủ phòng (${lastErr?.message || 'mạng không ổn định'}). Thử lại nhé!`);
  }

  _publish(topic, obj) {
    if (!this.client || !this.client.connected) return;
    try {
      this.client.publish(topic, JSON.stringify(obj), { qos: 0 });
    } catch { /* ignore */ }
  }

  async createRoom(code = RoomNetwork.generateCode()) {
    this.disconnect();

    this.role = 'host';
    this.roomCode = code.toUpperCase();
    this.myId = RoomNetwork.generateClientId('host');
    this.knownGuests.clear();

    const willConfig = {
      topic: this._topic('broadcast'),
      payload: JSON.stringify({ from: this.myId, payload: { type: '__host_left' } }),
      qos: 0,
      retain: false,
    };

    const client = await this._connectWithFallback(this.myId, willConfig);
    this.client = client;

    await new Promise((resolve, reject) => {
      client.subscribe(this._topic('to-host'), { qos: 0 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    client.on('message', (_topic, rawBuf) => {
      let envelope;
      try {
        envelope = JSON.parse(rawBuf.toString());
      } catch {
        return;
      }
      const fromId = envelope?.from;
      const msg = envelope?.payload;
      if (!fromId || !msg) return;

      if (msg.type === '__ping_host') {
        this._publish(this._topic(`to/${fromId}`), {
          from: this.myId,
          payload: { type: '__pong_host' },
        });
        return;
      }

      if (msg.type === '__guest_left') {
        if (this.knownGuests.has(fromId)) {
          this.knownGuests.delete(fromId);
          this.callbacks.onGuestDisconnected?.(fromId);
        }
        return;
      }

      if (!this.knownGuests.has(fromId)) {
        this.knownGuests.add(fromId);
        this.callbacks.onGuestConnected?.(fromId);
      }

      this.callbacks.onMessage?.(msg, fromId);
    });

    return { roomCode: this.roomCode, peerId: this.myId };
  }

  async joinRoom(code, playerProfile) {
    this.disconnect();

    this.role = 'guest';
    this.roomCode = code.trim().toUpperCase();
    this.myId = RoomNetwork.generateClientId('guest');

    const willConfig = {
      topic: this._topic('to-host'),
      payload: JSON.stringify({ from: this.myId, payload: { type: '__guest_left' } }),
      qos: 0,
      retain: false,
    };

    const client = await this._connectWithFallback(this.myId, willConfig);
    this.client = client;

    const broadcastTopic = this._topic('broadcast');
    const directTopic = this._topic(`to/${this.myId}`);

    await new Promise((resolve, reject) => {
      client.subscribe([broadcastTopic, directTopic], { qos: 0 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    return new Promise((resolve, reject) => {
      let handshakeDone = false;

      const timer = setTimeout(() => {
        if (handshakeDone) return;
        handshakeDone = true;
        this.disconnect();
        reject(new Error(`Không tìm thấy phòng "${this.roomCode}" hoặc chủ phòng đã thoát. Kiểm tra lại mã phòng nhé!`));
      }, 8500);

      client.on('message', (_topic, rawBuf) => {
        let envelope;
        try {
          envelope = JSON.parse(rawBuf.toString());
        } catch {
          return;
        }
        const fromId = envelope?.from;
        const msg = envelope?.payload;
        if (!msg) return;

        if (msg.type === '__host_left') {
          if (handshakeDone) {
            this.callbacks.onHostDisconnected?.();
          }
          return;
        }

        if (!handshakeDone && msg.type === '__pong_host') {
          handshakeDone = true;
          clearTimeout(timer);
          resolve({ roomCode: this.roomCode, peerId: this.myId });
          // Send join profile right after caller enters lobby state
          setTimeout(() => {
            this._publish(this._topic('to-host'), {
              from: this.myId,
              payload: { type: 'join', player: playerProfile },
            });
          }, 80);
          return;
        }

        if (msg.type === '__pong_host') return;
        this.callbacks.onMessage?.(msg, fromId || 'host');
      });

      // Ping host first (and retry once after 2.5s if packet dropped)
      const sendPing = () => {
        if (!handshakeDone) {
          this._publish(this._topic('to-host'), {
            from: this.myId,
            payload: { type: '__ping_host' },
          });
        }
      };
      sendPing();
      setTimeout(sendPing, 2500);
    });
  }

  broadcast(msg) {
    if (this.role !== 'host') return;
    this._publish(this._topic('broadcast'), { from: this.myId, payload: msg });
  }

  sendToPeer(peerId, msg) {
    if (this.role !== 'host' || !peerId) return;
    this._publish(this._topic(`to/${peerId}`), { from: this.myId, payload: msg });
  }

  sendToHost(msg) {
    if (this.role !== 'guest') return;
    this._publish(this._topic('to-host'), { from: this.myId, payload: msg });
  }

  disconnect() {
    if (this.client) {
      try {
        if (this.role === 'host' && this.roomCode) {
          this._publish(this._topic('broadcast'), {
            from: this.myId,
            payload: { type: '__host_left' },
          });
        } else if (this.role === 'guest' && this.roomCode) {
          this._publish(this._topic('to-host'), {
            from: this.myId,
            payload: { type: '__guest_left' },
          });
        }
        this.client.end(true);
      } catch { /* ignore */ }
      this.client = null;
    }
    this.knownGuests.clear();
    this.role = null;
    this.roomCode = null;
    this.myId = null;
  }
};
