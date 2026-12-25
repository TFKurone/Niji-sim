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

    // オンライン相手側へ割り込み・トリガー選択確認をリクエスト（画像URLは安全のため除外）
    sendChoiceRequest(req) {
      const safeOptions = (req.options || []).map((o) => ({
        uid: o.uid,
        label: o.label,
        sub: o.sub || '',
        card: o.card ? Object.assign({}, o.card, { imageUrl: '' }) : null
      }));
      this.send('CHOICE_REQUEST', {
        requestId: req.requestId,
        playerIndex: req.playerIndex,
        title: req.title,
        count: req.count || 1,
        isInterrupt: Boolean(req.isInterrupt),
        options: safeOptions
      });
    }

    // 相手側からの割り込み・選択回答を返送
    sendChoiceResponse(requestId, selectedUids) {
      this.send('CHOICE_RESPONSE', { requestId, selectedUids: selectedUids || [] });
    }

    // 割り込み確認（AUTO / OFF）設定を相手と同期
    sendInterruptPref(playerIndex, enabled) {
      this.send('INTERRUPT_PREF', { playerIndex, enabled: Boolean(enabled) });
    }
  }

  N.OnlineManager = OnlineManager;

  // ===== 6桁数字コードによる端末間P2P直接同期（PC⇔スマホ） =====
  const SYNC_PREFIX = 'nijinana-sync-v1-';

  class DeviceSyncManager {
    constructor() {
      this.peer = null;
      this.conn = null;
      this.code = '';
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

    generateNumericCode() {
      // スマホでテンキー入力しやすい6桁数字コード
      return String(Math.floor(100000 + Math.random() * 900000));
    }

    close() {
      if (this.conn) {
        try { this.conn.close(); } catch (e) {}
        this.conn = null;
      }
      if (this.peer) {
        try { this.peer.destroy(); } catch (e) {}
        this.peer = null;
      }
      this.code = '';
    }

    // 送信側（6桁コードを発行して相手端末の接続を待つ）
    startSender(payloadProvider) {
      if (!this.isSupported()) {
        this.emit('error', 'PeerJSを読み込めていません。通信環境を確認してください。');
        return;
      }
      this.close();
      const code = this.generateNumericCode();
      this.code = code;
      this.emit('status', { state: 'connecting', code, message: '同期コードを発行中...' });

      this.peer = new global.Peer(SYNC_PREFIX + code, { debug: 1 });

      this.peer.on('open', () => {
        this.emit('status', {
          state: 'waiting',
          code,
          message: `もう一方の端末で「${code.slice(0, 3)}-${code.slice(3)}」を入力してください（待機中）`
        });
      });

      this.peer.on('connection', (conn) => {
        this.conn = conn;
        conn.on('open', () => {
          this.emit('status', { state: 'transferring', code, message: '接続成功！データを送信中...' });
          const bundle = typeof payloadProvider === 'function' ? payloadProvider() : payloadProvider;
          conn.send({ type: 'SYNC_BUNDLE', payload: bundle });
        });
        conn.on('data', (msg) => {
          if (msg && msg.type === 'SYNC_ACK') {
            this.emit('done', { role: 'sender', summary: msg.summary });
            setTimeout(() => this.close(), 600);
          }
        });
        conn.on('error', (err) => {
          this.emit('error', `送信エラー: ${err.message || err}`);
        });
      });

      this.peer.on('error', (err) => {
        if (err.type === 'unavailable-id') {
          // まれにコードが重複した場合は自動再発行
          this.startSender(payloadProvider);
          return;
        }
        this.emit('error', `接続エラー: ${err.type || err.message}`);
        this.emit('status', { state: 'error', code: '', message: '接続に失敗しました。もう一度お試しください。' });
      });
    }

    // 受信側（6桁コードを入力して送信側へ接続しデータを受け取る）
    startReceiver(rawCode) {
      if (!this.isSupported()) {
        this.emit('error', 'PeerJSを読み込めていません。通信環境を確認してください。');
        return;
      }
      const code = String(rawCode || '').replace(/[^0-9]/g, '');
      if (code.length !== 6) {
        this.emit('error', '6桁の数字コードを入力してください。');
        return;
      }

      this.close();
      this.code = code;
      this.emit('status', { state: 'connecting', code, message: `コード「${code.slice(0, 3)}-${code.slice(3)}」へ接続中...` });

      this.peer = new global.Peer({ debug: 1 });

      this.peer.on('open', () => {
        const conn = this.peer.connect(SYNC_PREFIX + code, { reliable: true });
        this.conn = conn;

        conn.on('open', () => {
          this.emit('status', { state: 'transferring', code, message: '接続成功！データを受信中...' });
        });

        conn.on('data', (msg) => {
          if (msg && msg.type === 'SYNC_BUNDLE' && msg.payload) {
            this.emit('received', {
              bundle: msg.payload,
              ack: (summary) => {
                try { conn.send({ type: 'SYNC_ACK', summary }); } catch (e) {}
                setTimeout(() => this.close(), 600);
              }
            });
          }
        });

        conn.on('error', (err) => {
          this.emit('error', `受信エラー: ${err.message || err}`);
        });
      });

      this.peer.on('error', (err) => {
        let msg = `接続エラー: ${err.type || err.message}`;
        if (err.type === 'peer-unavailable') {
          msg = '送信側の端末が見つかりません。コード番号と送信側が「待機中」か確認してください。';
        }
        this.emit('error', msg);
        this.emit('status', { state: 'error', code: '', message: msg });
      });
    }
  }

  N.DeviceSyncManager = DeviceSyncManager;
})(window);
