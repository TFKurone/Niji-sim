// データ永続化・CSV/TSV(スプレッドシート)連携・画像解決モジュール
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  const KEYS = {
    CARDS: 'nijinana_cards_v1',
    DECKS: 'nijinana_decks_v1',
    LOCAL_IMAGES: 'nijinana_local_images_v1',
    SETTINGS: 'nijinana_settings_v1'
  };

  // メモリ上のローカル画像マップ（カードID -> ObjectURL または DataURL）
  const runtimeImageMap = new Map();

  // ===== IndexedDB ローカル画像永続ストア（サーバーに上げず端末内のみで保持） =====
  const IDB_NAME = 'nijinana_local_images_db_v1';
  const IDB_STORE = 'images';

  function openImageDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB未対応'));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // 画像ファイルをブラウザ内で軽量リサイズ（長辺最大640px）してDataURL化
  function resizeImageFileToDataUrl(file, maxSide = 640) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => {
        const rawDataUrl = reader.result;
        if (typeof Image === 'undefined' || typeof document === 'undefined') {
          resolve(rawDataUrl);
          return;
        }
        const img = new Image();
        img.onload = () => {
          try {
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (!w || !h) {
              resolve(rawDataUrl);
              return;
            }
            if (Math.max(w, h) > maxSide) {
              const scale = maxSide / Math.max(w, h);
              w = Math.round(w * scale);
              h = Math.round(h * scale);
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            // WebPまたはJPEGで軽量圧縮してスマホ容量を節約
            const out = canvas.toDataURL('image/jpeg', 0.84);
            resolve(out);
          } catch (e) {
            resolve(rawDataUrl);
          }
        };
        img.onerror = () => resolve(rawDataUrl);
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  N.ImageStore = {
    async loadAllIntoMemory() {
      try {
        const db = await openImageDb();
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).getAll();
          req.onsuccess = () => {
            const rows = req.result || [];
            rows.forEach((r) => {
              if (r && r.id && r.dataUrl) {
                runtimeImageMap.set(r.id, r.dataUrl);
              }
            });
            resolve(rows.length);
          };
          req.onerror = () => reject(req.error);
        });
      } catch (e) {
        return 0;
      }
    },

    async putMany(entries) {
      // entries: [{ id, dataUrl }]
      entries.forEach((e) => runtimeImageMap.set(e.id, e.dataUrl));
      try {
        const db = await openImageDb();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          const store = tx.objectStore(IDB_STORE);
          entries.forEach((e) => {
            store.put({ id: e.id, dataUrl: e.dataUrl, updatedAt: Date.now() });
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (e) {
        console.warn('IndexedDB保存スキップ（メモリのみ保持）:', e);
      }
    },

    async clearAll() {
      runtimeImageMap.clear();
      try {
        const db = await openImageDb();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (e) {}
    },

    getCount() {
      return runtimeImageMap.size;
    }
  };

  // Google Drive 共有リンクを直接表示可能なサムネイルURLに変換
  N.resolveImageUrl = function (card) {
    if (!card) return '';
    if (runtimeImageMap.has(card.id)) {
      return runtimeImageMap.get(card.id);
    }
    const upper = String(card.id || '').toUpperCase();
    if (runtimeImageMap.has(upper)) {
      return runtimeImageMap.get(upper);
    }
    const raw = (card.imageUrl || '').trim();
    if (!raw) return '';
    // Google Drive 形式1: https://drive.google.com/file/d/FILE_ID/view...
    const m1 = raw.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (m1) {
      return `https://drive.google.com/thumbnail?id=${m1[1]}&sz=w600`;
    }
    // Google Drive 形式2: https://drive.google.com/open?id=FILE_ID または uc?id=FILE_ID
    const m2 = raw.match(/drive\.google\.com\/(?:open|uc)\?[^#]*id=([a-zA-Z0-9_-]+)/);
    if (m2) {
      return `https://drive.google.com/thumbnail?id=${m2[1]}&sz=w600`;
    }
    return raw;
  };

  // ローカル画像ファイル群を軽量リサイズしてカードIDに紐付け＋端末内IndexedDBへ永続保存
  N.registerLocalImages = async function (fileList) {
    let matched = 0;
    let totalSaved = 0;
    const cards = N.Storage.getCards();
    const idLookup = new Map(cards.map((c) => [c.id.toUpperCase(), c.id]));
    const entries = [];

    for (const file of Array.from(fileList || [])) {
      if (!file.type || !file.type.startsWith('image/')) continue;
      const baseRaw = file.name.replace(/\.[^.]+$/, '').trim();
      const baseUpper = baseRaw.toUpperCase();
      const targetId = idLookup.get(baseUpper) || baseUpper;
      if (idLookup.has(baseUpper)) matched++;
      try {
        const dataUrl = await resizeImageFileToDataUrl(file, 640);
        entries.push({ id: targetId, dataUrl });
        totalSaved++;
      } catch (e) {
        console.warn('画像変換失敗:', file.name, e);
      }
    }

    if (entries.length > 0) {
      await N.ImageStore.putMany(entries);
    }
    return { matched, totalSaved };
  };

  // 単体画像ファイルを指定カードIDへ端末内保存
  N.registerSingleLocalImage = async function (cardId, file) {
    const cleanId = String(cardId || '').trim();
    if (!cleanId || !file) return false;
    const dataUrl = await resizeImageFileToDataUrl(file, 640);
    await N.ImageStore.putMany([{ id: cleanId, dataUrl }]);
    return true;
  };

  // ハイフン等の欠損プレースホルダを空文字へ正規化
  function cleanCell(val) {
    const s = String(val === undefined || val === null ? '' : val).trim();
    if (!s || /^[-－―—–]+$/.test(s)) return '';
    return s;
  }

  // 有効な画像URLかどうか判定（「公式画像を開く」等のリンクテキスト誤認識を防止）
  function sanitizeImageUrl(raw) {
    const s = cleanCell(raw);
    if (!s) return '';
    if (/^(https?:\/\/|data:image\/|blob:)/i.test(s)) return s;
    return '';
  }

  // カードデータ1件の正規化（複数クラス・カンマ付きパワー・ハイフン欠損・使用制限対応）
  N.normalizeCard = function (raw) {
    const id = cleanCell(raw.id);
    const type = N.normalizeType(raw.type);

    // 複数クラス対応（例: "太陽 / 星" -> cardClasses: ['SOL', 'STELLA']）
    let cardClasses = [];
    if (type !== 'COLOR') {
      if (Array.isArray(raw.cardClasses)) {
        cardClasses = raw.cardClasses.map(N.normalizeClass).filter(Boolean);
      } else {
        const rawCls = cleanCell(raw.cardClass || raw.class);
        if (rawCls) {
          cardClasses = rawCls
            .split(/[,/|、・\s]+/)
            .map(N.normalizeClass)
            .filter(Boolean);
        }
      }
      cardClasses = Array.from(new Set(cardClasses));
    }
    const cardClass = cardClasses[0] || '';

    // 色配列（"R O" / "R,O,Y" / "赤/橙" / 配列 すべて対応）
    let colors = [];
    if (Array.isArray(raw.colors)) {
      colors = raw.colors.map(N.normalizeColor).filter(Boolean);
    } else {
      const rawCol = cleanCell(raw.colors || raw.color);
      if (rawCol) {
        colors = rawCol
          .split(/[,/|、・\s]+/)
          .map(N.normalizeColor)
          .filter(Boolean);
      }
    }
    colors = Array.from(new Set(colors));

    // カラーカードで名前が「-」や空欄なら自動で分かりやすい名前を付与
    let name = cleanCell(raw.name);
    if (!name && type === 'COLOR' && colors[0] && N.COLORS[colors[0]]) {
      name = `カラーカード：${N.COLORS[colors[0]].name}`;
    }

    // タグ配列（"#囚人 #弾丸" や カンマ区切り対応、ハイフン除外）
    let tags = [];
    if (Array.isArray(raw.tags)) {
      tags = raw.tags.map(cleanCell).filter(Boolean);
    } else {
      const rawTags = cleanCell(raw.tags);
      if (rawTags) {
        tags = rawTags
          .split(/[,/|、\s]+/)
          .map(cleanCell)
          .filter(Boolean);
      }
    }
    tags = Array.from(new Set(tags.map((t) => (t.startsWith('#') ? t : `#${t}`))));

    // 数値（"5,000" のようなカンマ区切り数値も安全にパース）
    const parseNum = (v) => {
      const s = cleanCell(v).replace(/,/g, '');
      const n = parseInt(s, 10);
      return Number.isFinite(n) ? Math.max(0, n) : 0;
    };

    // 画像URL：imageDirectUrl があれば優先し、有効なURLのみ採用
    const imageUrl = sanitizeImageUrl(raw.imageDirectUrl) || sanitizeImageUrl(raw.imageUrl || raw.image_url || raw.image);

    return {
      id: id || `CARD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: name || '無名カード',
      type,
      cardClass,
      cardClasses,
      colors,
      lv: parseNum(raw.lv),
      power: parseNum(raw.power),
      tags,
      limit: cleanCell(raw.limit),
      restriction: cleanCell(raw.restriction),
      rarity: cleanCell(raw.rarity),
      effectText: cleanCell(raw.effectText || raw.effect_text || raw.text),
      effectCode: cleanCell(raw.effectCode || raw.effect_code),
      imageUrl
    };
  };

  // RFC4180準拠 CSV / TSV パーサー（セル内改行・ダブルクォート対応）
  N.parseDelimitedText = function (text, forcedDelimiter) {
    const clean = String(text || '').replace(/^\uFEFF/, '');
    if (!clean.trim()) return [];

    // デリミタ自動判定（1行目にタブが多ければTSV＝スプレッドシートコピペ）
    const firstLine = clean.split(/\r?\n/)[0] || '';
    const delimiter = forcedDelimiter || ((firstLine.match(/\t/g) || []).length >= 3 ? '\t' : ',');

    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      const next = clean[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === delimiter) {
          row.push(field);
          field = '';
        } else if (ch === '\r' && next === '\n') {
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
          i++;
        } else if (ch === '\n' || ch === '\r') {
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }

    const nonEmpty = rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));
    if (nonEmpty.length < 2) return [];

    // 日本語ヘッダーでも英語ヘッダーでも認識できるようにマッピング
    const headerMap = {
      'id': 'id', 'カード番号': 'id', '番号': 'id', 'card_id': 'id',
      'name': 'name', 'カード名': 'name', '名前': 'name',
      'type': 'type', '種類': 'type', 'カード種類': 'type',
      'cardclass': 'cardClass', 'class': 'cardClass', 'クラス': 'cardClass',
      'colors': 'colors', 'color': 'colors', '色': 'colors', 'カラー': 'colors',
      'lv': 'lv', 'level': 'lv', 'レベル': 'lv', 'コスト': 'lv',
      'power': 'power', 'パワー': 'power',
      'tags': 'tags', 'tag': 'tags', 'タグ': 'tags', '#タグ': 'tags', '#': 'tags', '特徴': 'tags',
      'limit': 'limit', '限定': 'limit', '限定条件': 'limit',
      'restriction': 'restriction', '使用制限': 'restriction', '制限': 'restriction',
      'rarity': 'rarity', 'レアリティ': 'rarity', 'レア': 'rarity',
      'effecttext': 'effectText', 'effect_text': 'effectText', '効果': 'effectText', '効果テキスト': 'effectText', 'テキスト': 'effectText',
      'effectcode': 'effectCode', 'effect_code': 'effectCode', '自動効果': 'effectCode', '効果コード': 'effectCode',
      'imageurl': 'imageUrl', 'image_url': 'imageUrl', 'image': 'imageUrl', '画像': 'imageUrl', '画像url': 'imageUrl',
      'imagedirecturl': 'imageDirectUrl', '画像直url': 'imageDirectUrl', '画像直リンク': 'imageDirectUrl'
    };

    const headers = nonEmpty[0].map((h) => {
      const key = String(h).trim().toLowerCase().replace(/\s+/g, '');
      return headerMap[key] || String(h).trim();
    });

    const records = [];
    for (let i = 1; i < nonEmpty.length; i++) {
      const cells = nonEmpty[i];
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = cells[idx] !== undefined ? cells[idx] : '';
      });
      if (String(obj.id || '').trim() || String(obj.name || '').trim()) {
        records.push(N.normalizeCard(obj));
      }
    }
    return records;
  };

  // カード配列をCSV文字列へ変換（スプレッドシート出力用・BOM付き）
  N.exportCardsToCsv = function (cards) {
    const escape = (val) => {
      const s = String(val === undefined || val === null ? '' : val);
      if (/[",\r\n]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };
    const lines = [N.CSV_HEADERS.join(',')];
    cards.forEach((c) => {
      const row = [
        c.id,
        c.name,
        c.type,
        (c.cardClasses && c.cardClasses.length > 0 ? c.cardClasses.join('/') : c.cardClass),
        (c.colors || []).join(','),
        c.lv,
        c.power,
        (c.tags || []).join(' '),
        c.limit,
        c.restriction || '',
        c.rarity,
        c.effectText,
        c.effectCode,
        c.imageUrl
      ];
      lines.push(row.map(escape).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  };

  // GoogleスプレッドシートURLをCSV取得可能URLに変換
  N.convertSheetUrlToCsv = function (inputUrl) {
    const url = String(inputUrl || '').trim();
    if (!url) return '';
    // すでに「ウェブに公開」のCSV出力URLならそのまま
    if (url.includes('output=csv') || url.includes('tqx=out:csv') || url.includes('format=csv')) {
      return url;
    }
    // 通常の編集・閲覧URLからシートIDとgidを抽出して gviz CSV エンドポイントへ変換
    const idMatch = url.match(/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (idMatch) {
      const gidMatch = url.match(/gid=(\d+)/);
      const gidParam = gidMatch ? `&gid=${gidMatch[1]}` : '';
      return `https://docs.google.com/spreadsheets/d/${idMatch[1]}/gviz/tq?tqx=out:csv${gidParam}`;
    }
    return url;
  };

  // ストレージ操作API
  N.Storage = {
    getCards() {
      try {
        const raw = localStorage.getItem(KEYS.CARDS);
        if (raw !== null) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return parsed.map(N.normalizeCard);
          }
        }
      } catch (e) {
        console.warn('カード読み込み失敗:', e);
      }
      return N.SAMPLE_CARDS.map(N.normalizeCard);
    },

    saveCards(cards, autoFillColors = true, skipCloudPush = false) {
      const normalized = cards.map(N.normalizeCard);
      // カードが存在し、かつカラーカード7色が不足している場合のみ補完
      if (autoFillColors && normalized.length > 0) {
        N.COLOR_ORDER.forEach((col) => {
          const hasColor = normalized.some((c) => c.type === 'COLOR' && c.colors.includes(col));
          if (!hasColor) {
            const sampleColor = N.SAMPLE_CARDS.find((c) => c.id === `COL-${col}`);
            if (sampleColor) normalized.unshift(N.normalizeCard(sampleColor));
          }
        });
      }
      localStorage.setItem(KEYS.CARDS, JSON.stringify(normalized));
      if (!skipCloudPush && N.CloudSync) N.CloudSync.schedulePush();
      return normalized;
    },

    // テスト用サンプルカード＆サンプルデッキを一括削除（自分のカード・デッキは残す）
    clearSampleData() {
      const sampleCardIds = new Set(N.SAMPLE_CARDS.map((c) => c.id));
      const sampleDeckIds = new Set(N.SAMPLE_DECKS.map((d) => d.id));

      const beforeCards = this.getCards();
      const keptCards = beforeCards.filter((c) => !sampleCardIds.has(c.id));
      const removedCards = beforeCards.length - keptCards.length;
      this.saveCards(keptCards, false);

      const beforeDecks = this.getDecks();
      const keptDecks = beforeDecks.filter((d) => !sampleDeckIds.has(d.id));
      const removedDecks = beforeDecks.length - keptDecks.length;
      this.saveDecks(keptDecks);

      return { removedCards, removedDecks, remainingCards: keptCards.length, remainingDecks: keptDecks.length };
    },

    upsertCards(newCards, mode) {
      // mode: 'merge'（同じIDは上書き・新規追加） or 'replace'（総入れ替え）
      if (mode === 'replace') {
        return this.saveCards(newCards);
      }
      const existing = this.getCards();
      const map = new Map(existing.map((c) => [c.id, c]));
      newCards.forEach((c) => {
        const norm = N.normalizeCard(c);
        map.set(norm.id, norm);
      });
      return this.saveCards(Array.from(map.values()));
    },

    deleteCard(cardId) {
      const next = this.getCards().filter((c) => c.id !== cardId);
      return this.saveCards(next);
    },

    resetToSample() {
      localStorage.removeItem(KEYS.CARDS);
      localStorage.removeItem(KEYS.DECKS);
      return {
        cards: this.getCards(),
        decks: this.getDecks()
      };
    },

    getDecks() {
      try {
        const raw = localStorage.getItem(KEYS.DECKS);
        if (raw !== null) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch (e) {
        console.warn('デッキ読み込み失敗:', e);
      }
      return JSON.parse(JSON.stringify(N.SAMPLE_DECKS));
    },

    saveDecks(decks, skipCloudPush = false) {
      localStorage.setItem(KEYS.DECKS, JSON.stringify(decks));
      if (!skipCloudPush && N.CloudSync) N.CloudSync.schedulePush();
      return decks;
    },

    upsertDeck(deck) {
      const decks = this.getDecks();
      const idx = decks.findIndex((d) => d.id === deck.id);
      if (idx >= 0) decks[idx] = deck;
      else decks.push(deck);
      return this.saveDecks(decks);
    },

    deleteDeck(deckId) {
      const decks = this.getDecks().filter((d) => d.id !== deckId);
      return this.saveDecks(decks);
    },

    getSettings() {
      try {
        const raw = localStorage.getItem(KEYS.SETTINGS);
        if (raw) return JSON.parse(raw);
      } catch (e) {}
      return { sheetUrl: '', playerName: 'プレイヤー1' };
    },

    saveSettings(patch, skipCloudPush = false) {
      const current = this.getSettings();
      const next = Object.assign({}, current, patch);
      localStorage.setItem(KEYS.SETTINGS, JSON.stringify(next));
      if (!skipCloudPush && N.CloudSync) N.CloudSync.schedulePush();
      return next;
    }
  };

  // ===== デッキコード（NJ2- バイナリ圧縮 ／ 旧 NJ7D1- 完全後方互換） =====
  const DECK_CODE_V1_PREFIX = 'NJ7D1-';
  const DECK_CODE_V2_PREFIX = 'NJ2-';
  const DEFAULT_SD_COLORS = [
    'NJ-SD-C01', 'NJ-SD-C02', 'NJ-SD-C03', 'NJ-SD-C04', 'NJ-SD-C05', 'NJ-SD-C06', 'NJ-SD-C07'
  ];
  const NJ2_KINDS = ['BP', 'SD', 'PR', 'SP', 'EX', 'TD', 'CP'];

  function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(b64url) {
    const padLen = (4 - (b64url.length % 4)) % 4;
    const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function utf8ToBase64Url(str) {
    return bytesToBase64Url(new TextEncoder().encode(str));
  }

  function base64UrlToUtf8(b64url) {
    return new TextDecoder().decode(base64UrlToBytes(b64url));
  }

  function writeVarint(out, value) {
    let n = value >>> 0;
    while (n >= 0x80) {
      out.push((n & 0x7f) | 0x80);
      n >>>= 7;
    }
    out.push(n);
  }

  function readVarint(bytes, state) {
    let result = 0;
    let shift = 0;
    while (state.pos < bytes.length) {
      const b = bytes[state.pos++];
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result >>> 0;
      shift += 7;
      if (shift > 28) throw new Error('varint overflow');
    }
    throw new Error('unexpected EOF');
  }

  function writeUtf8(out, str) {
    const encoded = new TextEncoder().encode(str);
    writeVarint(out, encoded.length);
    for (let i = 0; i < encoded.length; i++) out.push(encoded[i]);
  }

  function readUtf8(bytes, state) {
    const len = readVarint(bytes, state);
    if (state.pos + len > bytes.length) throw new Error('unexpected EOF');
    const slice = bytes.subarray(state.pos, state.pos + len);
    state.pos += len;
    return new TextDecoder().decode(slice);
  }

  // 公式標準番号（例: NJ-BP01-115 / NJ-SD04-002）を構造化（非標準IDは null）
  function parseStandardCardId(id) {
    const m = String(id || '').match(/^NJ-([A-Z]{2})(\d{2})-(\d{3})$/);
    if (!m) return null;
    return { kind: m[1], setNum: parseInt(m[2], 10), cardNum: parseInt(m[3], 10) };
  }

  function formatStandardCardId(kind, setNum, cardNum) {
    return `NJ-${kind}${String(setNum).padStart(2, '0')}-${String(cardNum).padStart(3, '0')}`;
  }

  // セット識別子（通常は1バイト、32弾以上や未知種別は拡張形式）
  function writeSetHeader(out, kind, setNum) {
    const kindIdx = NJ2_KINDS.indexOf(kind);
    if (kindIdx >= 0 && setNum >= 0 && setNum <= 31) {
      out.push((kindIdx << 5) | setNum);
    } else {
      // 拡張ヘッダ（上位3bit=7）＋ASCII2文字＋弾数Varint
      out.push(0xe0);
      out.push(kind.charCodeAt(0) & 0x7f);
      out.push(kind.charCodeAt(1) & 0x7f);
      writeVarint(out, setNum);
    }
  }

  function readSetHeader(bytes, state) {
    if (state.pos >= bytes.length) throw new Error('unexpected EOF');
    const hdr = bytes[state.pos++];
    const kindIdx = (hdr >>> 5) & 0x07;
    if (kindIdx < 7) {
      return { kind: NJ2_KINDS[kindIdx], setNum: hdr & 0x1f };
    }
    if (state.pos + 2 > bytes.length) throw new Error('unexpected EOF');
    const kind = String.fromCharCode(bytes[state.pos++], bytes[state.pos++]);
    const setNum = readVarint(bytes, state);
    return { kind, setNum };
  }

  // 単一カードID（チャンネル・サムネ用）：標準IDは2〜3バイト、非標準は文字列フォールバック
  function writeSingleCardId(out, id) {
    const p = parseStandardCardId(id);
    if (p) {
      out.push(0); // 0 = 標準ID
      writeSetHeader(out, p.kind, p.setNum);
      writeVarint(out, p.cardNum);
    } else {
      out.push(1); // 1 = 文字列フォールバック
      writeUtf8(out, String(id || ''));
    }
  }

  function readSingleCardId(bytes, state) {
    if (state.pos >= bytes.length) throw new Error('unexpected EOF');
    const mode = bytes[state.pos++];
    if (mode === 0) {
      const { kind, setNum } = readSetHeader(bytes, state);
      const cardNum = readVarint(bytes, state);
      return formatStandardCardId(kind, setNum, cardNum);
    }
    return readUtf8(bytes, state);
  }

  // 破損検出用チェックサム（1バイト）
  function computeChecksum8(bytes, len) {
    let crc = 0x5a;
    for (let i = 0; i < len; i++) {
      crc = ((crc << 1) | (crc >>> 7)) & 0xff;
      crc = (crc ^ bytes[i]) & 0xff;
    }
    return crc;
  }

  // デッキオブジェクトを短いバイナリ圧縮デッキコード（NJ2-...）へ変換
  N.encodeDeckCode = function (deck, options) {
    if (!deck) return '';
    const opts = options || {};
    const includeName = opts.includeName !== false;

    const counts = new Map();
    (deck.cards || []).forEach((cid) => {
      const id = String(cid || '').trim();
      if (id) counts.set(id, (counts.get(id) || 0) + 1);
    });

    const stdGroups = new Map();
    const fallbackEntries = [];
    counts.forEach((cnt, id) => {
      const p = parseStandardCardId(id);
      if (p && cnt >= 1 && cnt <= 4) {
        const gKey = `${p.kind}:${p.setNum}`;
        if (!stdGroups.has(gKey)) stdGroups.set(gKey, { kind: p.kind, setNum: p.setNum, items: [] });
        stdGroups.get(gKey).items.push({ num: p.cardNum, cnt });
      } else {
        fallbackEntries.push({ id, cnt });
      }
    });

    const nameSafe = String(deck.name || '').trim();
    const hasName = includeName && nameSafe.length > 0 && nameSafe !== '共有デッキ';
    const ch = String(deck.channelId || '').trim();
    const hasChannel = ch.length > 0;
    const thumb = String(deck.thumbnailId || '').trim();
    const hasCustomThumb = thumb.length > 0 && thumb !== ch;
    const cols = Array.isArray(deck.colorIds) ? deck.colorIds.map((s) => String(s || '').trim()).filter(Boolean) : [];
    const isDefaultColors =
      cols.length === 0 ||
      (cols.length === DEFAULT_SD_COLORS.length && cols.every((c, i) => c === DEFAULT_SD_COLORS[i]));
    const hasCustomColors = !isDefaultColors;
    const hasFallback = fallbackEntries.length > 0;

    const flags =
      (hasName ? 1 : 0) |
      (hasCustomColors ? 2 : 0) |
      (hasCustomThumb ? 4 : 0) |
      (hasFallback ? 8 : 0) |
      (hasChannel ? 16 : 0);

    const out = [flags];
    if (hasChannel) writeSingleCardId(out, ch);
    if (hasCustomThumb) writeSingleCardId(out, thumb);

    // 標準カード：セット別グループ化 → 昇順ソート → 差分(delta-1)＋枚数2bitをVarintパック
    const sortedGroups = Array.from(stdGroups.values()).sort((a, b) =>
      a.kind === b.kind ? a.setNum - b.setNum : a.kind.localeCompare(b.kind)
    );
    writeVarint(out, sortedGroups.length);
    sortedGroups.forEach((g) => {
      g.items.sort((a, b) => a.num - b.num);
      writeSetHeader(out, g.kind, g.setNum);
      writeVarint(out, g.items.length);
      let prev = 0;
      g.items.forEach((item) => {
        const delta = item.num - prev;
        prev = item.num;
        const packed = ((delta - 1) << 2) | ((item.cnt - 1) & 0x03);
        writeVarint(out, packed);
      });
    });

    // 非標準ID・5枚以上等のフォールバック枠
    if (hasFallback) {
      writeVarint(out, fallbackEntries.length);
      fallbackEntries.forEach((e) => {
        writeUtf8(out, e.id);
        writeVarint(out, e.cnt);
      });
    }

    // カスタムカラー（デフォルト7色以外の場合のみ）
    if (hasCustomColors) {
      writeVarint(out, cols.length);
      cols.forEach((c) => writeUtf8(out, c));
    }

    // デッキ名（オプション）
    if (hasName) {
      writeUtf8(out, nameSafe);
    }

    out.push(computeChecksum8(out, out.length));
    return DECK_CODE_V2_PREFIX + bytesToBase64Url(new Uint8Array(out));
  };

  function decodeDeckCodeV2(body) {
    const bytes = base64UrlToBytes(body);
    if (bytes.length < 3) {
      return { ok: false, error: 'デッキコードのデータが短すぎます。' };
    }
    const expectedCrc = bytes[bytes.length - 1];
    const actualCrc = computeChecksum8(bytes, bytes.length - 1);
    if (expectedCrc !== actualCrc) {
      return { ok: false, error: 'デッキコードが途中で切れているか、破損しています。' };
    }

    const payload = bytes.subarray(0, bytes.length - 1);
    const state = { pos: 0 };
    const flags = payload[state.pos++];
    const hasName = (flags & 1) !== 0;
    const hasCustomColors = (flags & 2) !== 0;
    const hasCustomThumb = (flags & 4) !== 0;
    const hasFallback = (flags & 8) !== 0;
    const hasChannel = (flags & 16) !== 0;

    const channelId = hasChannel ? readSingleCardId(payload, state) : '';
    const thumbnailId = hasCustomThumb ? readSingleCardId(payload, state) : channelId;

    const cards = [];
    const groupCount = readVarint(payload, state);
    for (let g = 0; g < groupCount; g++) {
      const { kind, setNum } = readSetHeader(payload, state);
      const itemCount = readVarint(payload, state);
      let prev = 0;
      for (let i = 0; i < itemCount; i++) {
        const packed = readVarint(payload, state);
        const cnt = (packed & 0x03) + 1;
        const delta = (packed >>> 2) + 1;
        prev += delta;
        const id = formatStandardCardId(kind, setNum, prev);
        for (let k = 0; k < cnt; k++) cards.push(id);
      }
    }

    if (hasFallback) {
      const fbCount = readVarint(payload, state);
      for (let i = 0; i < fbCount; i++) {
        const id = readUtf8(payload, state);
        const cnt = Math.min(20, Math.max(1, readVarint(payload, state)));
        for (let k = 0; k < cnt; k++) cards.push(id);
      }
    }

    let colorIds;
    if (hasCustomColors) {
      const colCount = readVarint(payload, state);
      colorIds = [];
      for (let i = 0; i < colCount; i++) colorIds.push(readUtf8(payload, state));
    } else {
      colorIds = DEFAULT_SD_COLORS.slice();
    }

    const name = hasName ? readUtf8(payload, state) : '共有デッキ';

    return {
      ok: true,
      deck: {
        id: `deck-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: name || '共有デッキ',
        channelId,
        thumbnailId,
        colorIds,
        cards
      }
    };
  }

  // デッキコード（NJ2-... / 旧 NJ7D1-... / #deck=... 共有URL）をデッキオブジェクトへ復元
  N.decodeDeckCode = function (input) {
    let text = String(input || '').trim();
    if (!text) return { ok: false, error: 'デッキコードを入力してください。' };

    // 共有URLがそのまま貼られた場合はコード部分を抽出
    const hashMatch = text.match(/[#?&]deck=([A-Za-z0-9_-]+)/);
    if (hashMatch) {
      text = decodeURIComponent(hashMatch[1]);
    }

    // 新形式（NJ2- バイナリ圧縮）
    if (text.startsWith(DECK_CODE_V2_PREFIX)) {
      try {
        const body = text.slice(DECK_CODE_V2_PREFIX.length).replace(/\s+/g, '');
        return decodeDeckCodeV2(body);
      } catch (e) {
        return { ok: false, error: 'デッキコードの復元に失敗しました。途中で切れていないか確認してください。' };
      }
    }

    // 旧形式（NJ7D1- テキストBase64）後方互換
    if (!text.startsWith(DECK_CODE_V1_PREFIX)) {
      return { ok: false, error: 'デッキコードの形式が正しくありません（NJ2- または NJ7D1- で始まるコードを入力してください）。' };
    }

    try {
      const body = text.slice(DECK_CODE_V1_PREFIX.length).replace(/\s+/g, '');
      const raw = base64UrlToUtf8(body);
      const parts = raw.split('|');
      if (parts.length < 3) {
        return { ok: false, error: 'デッキコードのデータが破損しています。' };
      }
      const name = parts[0] || '共有デッキ';
      const channelId = parts[1] || '';
      const cardPart = parts[2] || '';
      const colorPart = parts[3] || '';
      const thumbnailId = parts[4] ? parts[4].trim() : '';

      const cards = [];
      if (cardPart) {
        cardPart.split(',').forEach((token) => {
          const t = token.trim();
          if (!t) return;
          const starIdx = t.lastIndexOf('*');
          if (starIdx > 0) {
            const id = t.slice(0, starIdx).trim();
            const cnt = Math.min(20, Math.max(1, parseInt(t.slice(starIdx + 1), 10) || 1));
            for (let i = 0; i < cnt; i++) cards.push(id);
          } else {
            cards.push(t);
          }
        });
      }

      const colorIds = colorPart
        ? colorPart.split(',').map((s) => s.trim()).filter(Boolean)
        : N.COLOR_ORDER.map((col) => `COL-${col}`);

      return {
        ok: true,
        deck: {
          id: `deck-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          name,
          channelId,
          thumbnailId,
          colorIds,
          cards
        }
      };
    } catch (e) {
      return { ok: false, error: 'デッキコードの復元に失敗しました。途中で切れていないか確認してください。' };
    }
  };

  // デッキの公式ルール検証
  N.validateDeck = function (deck, cardMap) {
    const errors = [];
    const warnings = [];

    if (!deck) return { valid: false, errors: ['デッキが選択されていません'], warnings };

    const channel = cardMap.get(deck.channelId);
    if (!channel || channel.type !== 'CHANNEL') {
      errors.push('チャンネルカードが1枚設定されていません。');
    }

    const cards = deck.cards || [];
    if (cards.length !== N.RULES.DECK_SIZE) {
      errors.push(`メインデッキはちょうど${N.RULES.DECK_SIZE}枚必要です（現在 ${cards.length}枚）。`);
    }

    // 同番号4枚制限・クラス一致（デュアルクラス対応）・限定条件・IRIS ONE（合計1枚）チェック
    const counts = new Map();
    let irisOneCount = 0;
    cards.forEach((cid) => {
      counts.set(cid, (counts.get(cid) || 0) + 1);
    });

    const channelClasses = channel
      ? channel.cardClasses && channel.cardClasses.length > 0
        ? channel.cardClasses
        : channel.cardClass
        ? [channel.cardClass]
        : []
      : [];

    counts.forEach((cnt, cid) => {
      const card = cardMap.get(cid);
      if (!card) {
        errors.push(`未登録カードが含まれています: ${cid}`);
        return;
      }
      if (card.type === 'CHANNEL' || card.type === 'COLOR') {
        errors.push(`メインデッキに${N.CARD_TYPES[card.type]}カードは入れられません: ${card.name}`);
      }
      if (cnt > N.RULES.MAX_SAME_CARD) {
        errors.push(`同じカード番号は${N.RULES.MAX_SAME_CARD}枚までです: ${card.name} (${cnt}枚)`);
      }
      if (card.restriction && card.restriction.toUpperCase().includes('IRIS ONE')) {
        irisOneCount += cnt;
      }

      // クラス一致（デュアルクラスはいずれかがチャンネルクラスと一致すればOK）
      const cardClasses = card.cardClasses && card.cardClasses.length > 0 ? card.cardClasses : card.cardClass ? [card.cardClass] : [];
      if (channel && channelClasses.length > 0 && cardClasses.length > 0) {
        const classMatch = cardClasses.some((cc) => channelClasses.includes(cc));
        if (!classMatch) {
          errors.push(`チャンネルと異なるクラスです: ${card.name}`);
        }
      }

      // 限定条件（同じ# / 「キャラ名」 / #タグ名）
      if (channel && card.limit) {
        const lim = card.limit.trim();
        let ok = false;
        if (lim === '同じ#' || lim === '同じタグ') {
          const chTags = new Set(channel.tags || []);
          ok = (card.tags || []).some((t) => chTags.has(t));
        } else {
          const quoted = lim.match(/^「(.+)」$/);
          if (quoted) {
            ok = channel.name.includes(quoted[1]);
          } else {
            const matchesTag = (channel.tags || []).some((t) => t === lim || t === `#${lim}`);
            const matchesName = channel.name.includes(lim);
            ok = matchesTag || matchesName;
          }
        }
        if (!ok) {
          errors.push(`限定条件「${lim}」をチャンネルが満たしていません: ${card.name}`);
        }
      }
    });

    if (irisOneCount > 1) {
      errors.push(`「IRIS ONE」カードはデッキ全体で合計1枚までです（現在 ${irisOneCount}枚）。`);
    }

    // カラーカード7色チェック
    const colorIds = deck.colorIds || [];
    const seenColors = new Set();
    colorIds.forEach((cid) => {
      const c = cardMap.get(cid);
      if (c && c.type === 'COLOR' && c.colors[0]) seenColors.add(c.colors[0]);
    });
    if (seenColors.size < 7) {
      warnings.push('カラーカードが7色揃っていないため、対戦開始時に不足分を自動補完します。');
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings
    };
  };
})(window);
