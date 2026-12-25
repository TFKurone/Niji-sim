// PeerJS (WebRTC DataChannel) を使ったオンライン2人対戦モジュール
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  const ROOM_PREFIX = 'nijinana-sim-v1-';

  class OnlineManager {
    constructor() {
      this.peer = null;
      this.conn = null;
      this.role = null; // 'host' | 'guest'
      this.roomCode = '';
      this.myPlayerIndex = 0; // host=0, guest=1
      this.connected = false;
      this.callbacks = {};
    }

    isSupported() {
      return typeof global.Peer !== 'undefined';
    }

    on(event, fn) {
      this.callbacks[event] = fn;
    }

    emit(event, payload) {
      if (typeof this.callbacks[event] === 'function') {
        this.callbacks[event](payload);
      }
    }

    generateRoomCode() {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let out = '';
      for (let i = 0; i < 6; i++) {
        out += chars[Math.floor(Math.random() * chars.length)];
      }
      return out;
    }

    disconnect() {
      if (this.conn) {
        try {
          this.conn.close();
        } catch (e) {}
        this.conn = null;
      }
      if (this.peer) {
        try {
          this.peer.destroy();
        } catch (e) {}
        this.peer = null;
      }
      this.connected = false;
      this.role = null;
      this.roomCode = '';
      this.emit('status', { state: 'idle', message: '未接続' });
    }

    // ホストとしてルームを作成して待機
    createRoom(customCode, myInfo) {
      if (!this.isSupported()) {
        this.emit('error', 'PeerJSライブラリを読み込めていません。インターネット接続を確認してください。');
        return;
      }
      this.disconnect();
      const code = (customCode || this.generateRoomCode()).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      this.roomCode = code;
      this.role = 'host';
      this.myPlayerIndex = 0;

      this.emit('status', { state: 'connecting', message: `ルーム「${code}」を作成中...`, roomCode: code });

      this.peer = new global.Peer(ROOM_PREFIX + code, {
        debug: 1
      });

      this.peer.on('open', () => {
        this.emit('status', { state: 'waiting', message: `ルーム「${code}」待機中 — 相手にコードを共有してください`, roomCode: code });
      });

      this.peer.on('connection', (conn) => {
        if (this.conn && this.connected) {
          conn.close();
          return;
        }
        this.conn = conn;
        this.setupConnection(conn, myInfo);
      });

      this.peer.on('error', (err) => {
        let msg = `接続エラー: ${err.type || err.message}`;
        if (err.type === 'unavailable-id') {
          msg = `ルームコード「${code}」は現在使用中です。別のコードでお試しください。`;
        }
        this.emit('error', msg);
        this.emit('status', { state: 'error', message: msg });
      });
    }

    // ゲストとしてルームへ参加
    joinRoom(rawCode, myInfo) {
      if (!this.isSupported()) {
        this.emit('error', 'PeerJSライブラリを読み込めていません。インターネット接続を確認してください。');
        return;
      }
      const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      if (!code) {
        this.emit('error', 'ルームコードを入力してください。');
        return;
      }

      this.disconnect();
      this.roomCode = code;
      this.role = 'guest';
      this.myPlayerIndex = 1;

      this.emit('status', { state: 'connecting', message: `ルーム「${code}」へ接続中...`, roomCode: code });

      this.peer = new global.Peer({ debug: 1 });

      this.peer.on('open', () => {
        const conn = this.peer.connect(ROOM_PREFIX + code, { reliable: true });
        this.conn = conn;
        this.setupConnection(conn, myInfo);
      });

      this.peer.on('error', (err) => {
        let msg = `接続エラー: ${err.type || err.message}`;
        if (err.type === 'peer-unavailable') {
          msg = `ルーム「${code}」が見つかりません。ホストが待機中か確認してください。`;
        }
        this.emit('error', msg);
        this.emit('status', { state: 'error', message: msg });
      });
    }

    setupConnection(conn, myInfo) {
      conn.on('open', () => {
        this.connected = true;
        this.emit('status', {
          state: 'connected',
          message: `ルーム「${this.roomCode}」接続完了！（${this.role === 'host' ? 'ホスト / P1' : 'ゲスト / P2'}）`,
          roomCode: this.roomCode
        });
        // 自分のデッキ情報と使用カード定義を送信
        this.send('HELLO', myInfo);
      });

      conn.on('data', (packet) => {
        if (!packet || !packet.type) return;
        this.emit('message', packet);
      });

      conn.on('close', () => {
        this.connected = false;
        this.emit('status', { state: 'disconnected', message: '相手との接続が切れました。' });
      });

      conn.on('error', (err) => {
        this.emit('error', `通信エラー: ${err.message || err}`);
      });
    }

    send(type, payload) {
      if (this.conn && this.connected) {
        this.conn.send({ type, payload, ts: Date.now() });
      }
    }

    syncState(serializedState) {
      // 安全設計：相手へ送る盤面データからは画像URLを除外（受信側端末のローカル画像がID紐付けで表示される）
      const safeState = JSON.parse(JSON.stringify(serializedState));
      const stripCard = (inst) => {
        if (inst && inst.card) inst.card.imageUrl = '';
      };
      if (Array.isArray(safeState.players)) {
        safeState.players.forEach((p) => {
          stripCard(p.channel);
          stripCard(p.stage);
          stripCard(p.setCard);
          ['deck', 'hand', 'field', 'log', 'colorLine', 'rainbowArea'].forEach((z) => {
            if (Array.isArray(p[z])) p[z].forEach(stripCard);
          });
        });
      }
      this.send('STATE_SYNC', safeState);
    }

    sendChat(senderName, text) {
      this.send('CHAT', { senderName, text });
    }
  }

  N.OnlineManager = OnlineManager;
})(window);
