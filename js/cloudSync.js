// Firebase Authentication + Cloud Firestore によるユーザー別リアルタイム自動同期モジュール
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyA2tXD4DBBWYDL6a6NFct0kN5ofxCIDL_A',
    authDomain: 'niji-sim-4d0be.firebaseapp.com',
    projectId: 'niji-sim-4d0be',
    storageBucket: 'niji-sim-4d0be.firebasestorage.app',
    messagingSenderId: '6446414679',
    appId: '1:6446414679:web:b99b5d202b4da82effbd52'
  };

  // このブラウザセッション固有のID（自分が書き込んだ更新の跳ね返り適用を防ぐ）
  const CLIENT_ID = `cli_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  N.CloudSync = {
    initialized: false,
    auth: null,
    db: null,
    user: null,
    unsubscribe: null,
    pushTimer: null,
    isApplyingRemote: false,
    syncCardsEnabled: true,
    callbacks: {},

    on(event, fn) {
      this.callbacks[event] = fn;
    },

    emit(event, payload) {
      if (typeof this.callbacks[event] === 'function') {
        this.callbacks[event](payload);
      }
    },

    isAvailable() {
      return typeof global.firebase !== 'undefined' && typeof global.firebase.auth === 'function' && typeof global.firebase.firestore === 'function';
    },

    init() {
      if (this.initialized) return true;
      if (!this.isAvailable()) {
        this.emit('status', { state: 'offline', message: 'オフラインまたはFirebase SDK未読込（ローカル保存で動作中）' });
        return false;
      }
      try {
        if (!global.firebase.apps || global.firebase.apps.length === 0) {
          global.firebase.initializeApp(FIREBASE_CONFIG);
        }
        this.auth = global.firebase.auth();
        this.db = global.firebase.firestore();
        this.initialized = true;

        // リダイレクトログイン（スマホ等）の結果エラーがあれば通知
        this.auth.getRedirectResult().catch((err) => {
          if (err && err.code) {
            this.emit('error', this.formatAuthError(err));
          }
        });

        this.auth.onAuthStateChanged((user) => {
          this.user = user || null;
          this.emit('auth', this.user);
          if (this.user) {
            this.startRealtimeListener();
          } else {
            this.stopRealtimeListener();
            this.emit('status', { state: 'idle', message: '未ログイン（この端末のみに保存中）' });
          }
        });
        return true;
      } catch (e) {
        console.warn('Firebase初期化エラー:', e);
        this.emit('status', { state: 'error', message: 'クラウド同期の初期化に失敗しました。' });
        return false;
      }
    },

    formatAuthError(err) {
      const code = err && err.code ? err.code : '';
      if (code === 'auth/unauthorized-domain') {
        return 'このドメインはFirebaseの「承認済みドメイン」に未登録です。Firebase Consoleで tfkurone.github.io を追加してください。';
      }
      if (code === 'auth/popup-blocked') {
        return 'ポップアップがブロックされました。リダイレクト方式で再試行します。';
      }
      if (code === 'auth/popup-closed-by-user') {
        return 'ログイン画面が閉じられました。';
      }
      if (code === 'auth/operation-not-allowed') {
        return 'このログイン方法はFirebase側で有効になっていません。Authenticationのログイン方法を確認してください。';
      }
      if (code === 'auth/invalid-email') return 'メールアドレスの形式が正しくありません。';
      if (code === 'auth/weak-password') return 'パスワードは6文字以上で入力してください。';
      if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        return 'メールアドレスまたはパスワードが正しくありません。';
      }
      if (code === 'auth/email-already-in-use') {
        return 'このメールアドレスはすでに登録されています。「ログイン」を押してください。';
      }
      return `認証エラー: ${err.message || code || err}`;
    },

    async signInWithGoogle() {
      if (!this.init()) {
        this.emit('error', 'Firebaseに接続できません。インターネット接続を確認してください。');
        return;
      }
      const provider = new global.firebase.auth.GoogleAuthProvider();
      try {
        await this.auth.signInWithPopup(provider);
      } catch (err) {
        if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
          try {
            await this.auth.signInWithRedirect(provider);
            return;
          } catch (err2) {
            this.emit('error', this.formatAuthError(err2));
            return;
          }
        }
        this.emit('error', this.formatAuthError(err));
      }
    },

    async signInWithEmail(email, password) {
      if (!this.init()) return;
      try {
        await this.auth.signInWithEmailAndPassword(email.trim(), password);
      } catch (err) {
        this.emit('error', this.formatAuthError(err));
      }
    },

    async signUpWithEmail(email, password) {
      if (!this.init()) return;
      try {
        await this.auth.createUserWithEmailAndPassword(email.trim(), password);
      } catch (err) {
        this.emit('error', this.formatAuthError(err));
      }
    },

    async signOut() {
      if (!this.auth) return;
      this.stopRealtimeListener();
      await this.auth.signOut();
    },

    getUserDocRef() {
      if (!this.db || !this.user) return null;
      return this.db.collection('users').doc(this.user.uid).collection('data').doc('main');
    },

    stopRealtimeListener() {
      if (this.unsubscribe) {
        try {
          this.unsubscribe();
        } catch (e) {}
        this.unsubscribe = null;
      }
      if (this.pushTimer) {
        clearTimeout(this.pushTimer);
        this.pushTimer = null;
      }
    },

    // Firestoreのリアルタイム購読開始（PC⇔スマホ間で自動反映）
    startRealtimeListener() {
      this.stopRealtimeListener();
      const ref = this.getUserDocRef();
      if (!ref) return;

      this.emit('status', { state: 'syncing', message: 'クラウドと接続中...' });

      let firstSnapshot = true;
      this.unsubscribe = ref.onSnapshot(
        (doc) => {
          if (!doc.exists) {
            // クラウドにまだデータがない初回ログイン時は、今の端末のデータをそのまま初回アップロード
            if (firstSnapshot) {
              firstSnapshot = false;
              this.pushNow(true);
            }
            return;
          }
          firstSnapshot = false;
          const data = doc.data();
          if (!data) return;

          // 自分の端末からの書き込み跳ね返りはスキップ
          if (data.clientId === CLIENT_ID) {
            this.emit('status', {
              state: 'synced',
              message: `クラウド同期済み（${this.formatTime(data.updatedAt)}）`
            });
            return;
          }

          // 別端末からの更新を受信してローカルへ反映
          this.applyRemoteData(data);
        },
        (err) => {
          console.warn('Firestore購読エラー:', err);
          let msg = `同期エラー: ${err.message || err.code}`;
          if (err.code === 'permission-denied') {
            msg = 'Firestoreのアクセス権限エラーです。Firestoreの「ルール」タブに本人限定ルールを公開してください。';
          }
          this.emit('status', { state: 'error', message: msg });
          this.emit('error', msg);
        }
      );
    },

    applyRemoteData(data) {
      this.isApplyingRemote = true;
      try {
        let updatedSummary = [];
        if (this.syncCardsEnabled && Array.isArray(data.cards)) {
          N.Storage.saveCards(data.cards, false, true);
          updatedSummary.push(`カード${data.cards.length}枚`);
        }
        if (Array.isArray(data.decks)) {
          N.Storage.saveDecks(data.decks, true);
          updatedSummary.push(`デッキ${data.decks.length}件`);
        }
        if (data.settings && typeof data.settings === 'object') {
          N.Storage.saveSettings(data.settings, true);
        }
        this.emit('remote-applied', { summary: updatedSummary.join(' / '), updatedAt: data.updatedAt });
        this.emit('status', {
          state: 'synced',
          message: `最新データを受信しました（${this.formatTime(data.updatedAt)}）`
        });
      } finally {
        this.isApplyingRemote = false;
      }
    },

    // ローカル変更時に呼ばれるデバウンス自動保存（800ms後にクラウドへ反映）
    schedulePush() {
      if (!this.user || this.isApplyingRemote) return;
      if (this.pushTimer) clearTimeout(this.pushTimer);
      this.emit('status', { state: 'syncing', message: 'クラウドへ自動保存中...' });
      this.pushTimer = setTimeout(() => {
        this.pushTimer = null;
        this.pushNow(false);
      }, 800);
    },

    async pushNow(isInitial) {
      const ref = this.getUserDocRef();
      if (!ref) return false;
      try {
        this.emit('status', { state: 'syncing', message: 'クラウドへ保存中...' });
        const payload = {
          version: 1,
          clientId: CLIENT_ID,
          updatedAt: Date.now(),
          decks: N.Storage.getDecks(),
          settings: N.Storage.getSettings()
        };
        if (this.syncCardsEnabled) {
          payload.cards = N.Storage.getCards();
        }
        // Firestore 1MB制限の安全確認
        const approxBytes = new Blob([JSON.stringify(payload)]).size;
        if (approxBytes > 950000) {
          // カードプールが大きすぎる場合はデッキ＋設定だけ同期してエラーを回避
          delete payload.cards;
          this.emit('error', 'カードデータが大きいため、デッキと設定のみクラウド保存しました。');
        }
        await ref.set(payload, { merge: true });
        this.emit('status', {
          state: 'synced',
          message: isInitial
            ? `初回クラウド保存完了（${this.formatTime(payload.updatedAt)}）`
            : `クラウド同期済み（${this.formatTime(payload.updatedAt)}）`
        });
        return true;
      } catch (err) {
        console.warn('Firestore書き込みエラー:', err);
        let msg = `保存失敗: ${err.message || err.code}`;
        if (err.code === 'permission-denied') {
          msg = 'Firestoreのルール設定により書き込みが拒否されました。ルールを公開しているか確認してください。';
        }
        this.emit('status', { state: 'error', message: msg });
        this.emit('error', msg);
        return false;
      }
    },

    async pullNow() {
      const ref = this.getUserDocRef();
      if (!ref) return false;
      try {
        this.emit('status', { state: 'syncing', message: 'クラウドから読み込み中...' });
        const doc = await ref.get();
        if (!doc.exists) {
          this.emit('status', { state: 'synced', message: 'クラウドにまだ保存データがありません。' });
          return false;
        }
        this.applyRemoteData(doc.data());
        return true;
      } catch (err) {
        this.emit('error', `読込失敗: ${err.message || err.code}`);
        return false;
      }
    },

    formatTime(ts) {
      if (!ts) return '';
      const d = new Date(ts);
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    }
  };
})(window);
