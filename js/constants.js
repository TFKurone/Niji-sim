// にじななシミュレーター 共通定数定義
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  // 虹の7色定義
  N.COLORS = {
    R: { code: 'R', name: '赤', en: 'Red', hex: '#ef4444', bg: 'rgba(239, 68, 68, 0.22)' },
    O: { code: 'O', name: '橙', en: 'Orange', hex: '#f97316', bg: 'rgba(249, 115, 22, 0.22)' },
    Y: { code: 'Y', name: '黄', en: 'Yellow', hex: '#eab308', bg: 'rgba(234, 179, 8, 0.22)' },
    G: { code: 'G', name: '緑', en: 'Green', hex: '#22c55e', bg: 'rgba(34, 197, 94, 0.22)' },
    B: { code: 'B', name: '青', en: 'Blue', hex: '#3b82f6', bg: 'rgba(59, 130, 246, 0.22)' },
    I: { code: 'I', name: '藍', en: 'Indigo', hex: '#6366f1', bg: 'rgba(99, 102, 241, 0.22)' },
    V: { code: 'V', name: '紫', en: 'Violet', hex: '#a855f7', bg: 'rgba(168, 85, 247, 0.22)' }
  };

  N.COLOR_ORDER = ['R', 'O', 'Y', 'G', 'B', 'I', 'V'];

  // 日本語色名・英語色名から色コードへ正規化
  N.normalizeColor = function (raw) {
    if (!raw) return null;
    const s = String(raw).trim().toUpperCase();
    if (N.COLORS[s]) return s;
    const map = {
      '赤': 'R', 'レッド': 'R', 'RED': 'R',
      '橙': 'O', 'オレンジ': 'O', 'ORANGE': 'O',
      '黄': 'Y', 'イエロー': 'Y', 'YELLOW': 'Y',
      '緑': 'G', 'グリーン': 'G', 'GREEN': 'G',
      '青': 'B', 'ブルー': 'B', 'BLUE': 'B',
      '藍': 'I', 'インディゴ': 'I', '紺': 'I', 'INDIGO': 'I',
      '紫': 'V', 'バイオレット': 'V', 'パープル': 'V', 'VIOLET': 'V', 'PURPLE': 'V'
    };
    return map[s] || null;
  };

  // 4クラス定義
  N.CLASSES = {
    SOL: { code: 'SOL', name: 'ソル', symbol: '☀', color: '#f59e0b' },
    LUNA: { code: 'LUNA', name: 'ルナ', symbol: '☾', color: '#818cf8' },
    STELLA: { code: 'STELLA', name: 'ステラ', symbol: '☆', color: '#ec4899' },
    COMET: { code: 'COMET', name: 'コメット', symbol: '☄', color: '#06b6d4' }
  };

  N.normalizeClass = function (raw) {
    if (!raw) return '';
    const s = String(raw).trim().toUpperCase();
    if (N.CLASSES[s]) return s;
    const map = {
      'ソル': 'SOL', '太陽': 'SOL', '☀': 'SOL',
      'ルナ': 'LUNA', '月': 'LUNA', '☾': 'LUNA',
      'ステラ': 'STELLA', '星': 'STELLA', '☆': 'STELLA',
      'コメット': 'COMET', '彗星': 'COMET', '☄': 'COMET'
    };
    return map[s] || '';
  };

  // カード種類
  N.CARD_TYPES = {
    CHANNEL: 'チャンネル',
    LIVER: 'ライバー',
    EVENT: 'イベント',
    STAGE: 'ステージ',
    COLOR: 'カラー'
  };

  N.normalizeType = function (raw) {
    if (!raw) return 'LIVER';
    const s = String(raw).trim().toUpperCase();
    if (N.CARD_TYPES[s]) return s;
    const map = {
      'チャンネル': 'CHANNEL', 'チャンネルカード': 'CHANNEL',
      'ライバー': 'LIVER', 'ライバーカード': 'LIVER',
      'イベント': 'EVENT', 'イベントカード': 'EVENT',
      'ステージ': 'STAGE', 'ステージカード': 'STAGE',
      'カラー': 'COLOR', 'カラーカード': 'COLOR'
    };
    return map[s] || 'LIVER';
  };

  // フェイズ定義
  N.PHASES = {
    MULLIGAN: { id: 'MULLIGAN', label: 'マリガン' },
    START: { id: 'START', label: 'スタート' },
    MAIN: { id: 'MAIN', label: 'メイン' },
    ACTION: { id: 'ACTION', label: 'アクション' },
    SET: { id: 'SET', label: 'セット' },
    END: { id: 'END', label: 'エンド' },
    GAME_OVER: { id: 'GAME_OVER', label: '決着' }
  };

  // ルール数値定数
  N.RULES = {
    DECK_SIZE: 50,
    MAX_SAME_CARD: 4,
    FIELD_LIMIT: 5,
    STAGE_LIMIT: 1,
    SET_LIMIT: 1,
    WIN_RAINBOW_COUNT: 7,
    FIRST_HAND: 5,
    SECOND_HAND: 7,
    START_DRAW_TARGET: 5
  };

  // 自動効果タイミング定義
  N.EFFECT_TIMINGS = [
    { id: 'ON_PLAY', label: '【登場時】' },
    { id: 'ON_EVENT', label: '【イベント】' },
    { id: 'ON_ATTACK', label: '【アタック時】' },
    { id: 'ON_BATTLE_WIN', label: '【バトル勝利時】' },
    { id: 'ON_DESTROYED_BATTLE', label: '【バトル敗北時】' },
    { id: 'ON_COLOR_CALL', label: '【カラーコール時】' },
    { id: 'ON_COLOR_CALL_SUCCESS', label: '【カラーコール成功時】' },
    { id: 'ON_STAND', label: '【タテになった時】' },
    { id: 'ON_TURN_END', label: '【ターン終了時】' },
    { id: 'ACTIVATE_MAIN', label: '【起動メイン】' },
    { id: 'TRIGGER', label: '【トリガー】' },
    { id: 'STATIC', label: '【常時】' },
    { id: 'KEYWORD', label: '【キーワード能力】' }
  ];

  // 自動効果アクション定義
  N.EFFECT_ACTIONS = [
    { id: 'BLOCKER', label: 'ブロッカー（攻撃/コール肩代わり）', argHint: '引数不要 (KEYWORD:BLOCKER)' },
    { id: 'DRAW', label: 'カードを引く', argHint: '枚数 (例: 1)' },
    { id: 'BUFF_SELF', label: '自身のパワー+', argHint: '数値 (例: 2000)' },
    { id: 'BUFF_ALLY', label: '味方1体のパワー+', argHint: '数値 (例: 2000)' },
    { id: 'BUFF_ALL_ALLIES', label: '味方全体のパワー+', argHint: '数値 (例: 1000)' },
    { id: 'DEBUFF_ENEMY', label: '相手1体のパワー-', argHint: '数値 (例: 2000)' },
    { id: 'REST_ENEMY', label: '相手ライバーをヨコにする', argHint: '枚数 (例: 1)' },
    { id: 'FREEZE_ENEMY', label: '相手ヨコライバーを次ターン復帰不可', argHint: '枚数 (例: 1)' },
    { id: 'STAND_SELF', label: '自身をタテにする', argHint: '引数不要' },
    { id: 'STAND_ALLY', label: '味方ライバーをタテにする', argHint: '枚数 (例: 1)' },
    { id: 'ALL_COLORS_SELF', label: 'ターン中自身に全7色を付与', argHint: '引数不要' },
    { id: 'SEND_ENEMY_TO_LOG', label: '相手ライバーをログ送り', argHint: '上限パワー (例: 6000 / 0で無制限)' },
    { id: 'BOUNCE_ENEMY', label: '相手ライバーを手札に戻す', argHint: '枚数 (例: 1)' },
    { id: 'SALVAGE_LOG', label: 'ログから手札に回収', argHint: '枚数 (例: 1)' },
    { id: 'PEEK_TOP', label: '山札の上を見て1枚手札へ', argHint: '見る枚数 (例: 3)' },
    { id: 'PEEK_COLOR', label: '相手の裏向きカラーを確認', argHint: '枚数 (例: 1)' },
    { id: 'REVEAL_OPP_COLOR', label: '相手の裏向きカラーを表にする', argHint: '枚数 (例: 1)' },
    { id: 'FLIP_COLOR_DOWN', label: '自分の表カラーを裏に戻す', argHint: '枚数 (例: 1)' },
    { id: 'DEPLOY_FROM_LOG', label: 'ログからライバーを登場', argHint: '上限Lv (例: 3)' },
    { id: 'SEARCH_TAG', label: '山札から指定タグをサーチ', argHint: 'タグ名 (例: #弾丸)' },
    { id: 'MILL_SELF', label: '自分の山札をログ送り', argHint: '枚数 (例: 2)' },
    { id: 'DISCARD_HAND', label: '自分の手札をログ送り', argHint: '枚数 (例: 1)' }
  ];

  // スプレッドシートCSVヘッダー一覧
  N.CSV_HEADERS = [
    'id',
    'name',
    'type',
    'cardClass',
    'colors',
    'lv',
    'power',
    'tags',
    'limit',
    'restriction',
    'rarity',
    'effectText',
    'effectCode',
    'imageUrl'
  ];
})(window);
