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

  // 自動効果タイミング定義（公式総合ルール 7.5.3.1 準拠）
  N.EFFECT_TIMINGS = [
    { id: 'ON_PLAY', label: '【登場時】' },
    { id: 'ON_ALLY_PLAY', label: '【味方登場時】' },
    { id: 'ON_EVENT', label: '【イベント】' },
    { id: 'ON_SELF_EFFECT_LOG', label: '【自効果ログ送り時】' },
    { id: 'INTERRUPT_ATTACK', label: '【被攻撃時割込】' },
    { id: 'INTERRUPT_COLOR_CALL', label: '【被カラーコール時割込】' },
    { id: 'REPLACE_DESTROY', label: '【攻撃破壊身代わり】' },
    { id: 'ON_ATTACK', label: '【アタック時】' },
    { id: 'ON_BATTLE_WIN', label: '【バトル勝利時】' },
    { id: 'ON_ALLY_BATTLE_WIN', label: '【味方バトル勝利時】' },
    { id: 'ON_DESTROYED_BATTLE', label: '【バトル敗北時】' },
    { id: 'ON_OPP_TURN_DESTROYED_BATTLE', label: '【相手ターンバトル敗北時】' },
    { id: 'ON_ALLY_DESTROYED_BATTLE', label: '【相手ターン味方バトル敗北時】' },
    { id: 'ON_COLOR_CALL', label: '【カラーコール時】' },
    { id: 'ON_COLOR_CALL_SUCCESS', label: '【カラーコール成功時】' },
    { id: 'ON_ALLY_COLOR_CALL_SUCCESS', label: '【味方カラーコール成功時】' },
    { id: 'ON_STAND', label: '【タテになった時】' },
    { id: 'ON_MAIN_START', label: '【自メイン開始時】' },
    { id: 'ON_TURN_END', label: '【自ターン終了時】' },
    { id: 'ACTIVATE_MAIN', label: '【起動メイン】' },
    { id: 'TRIGGER', label: '【トリガー】' },
    { id: 'STATIC', label: '【常時】' },
    { id: 'KEYWORD', label: '【キーワード能力】' }
  ];

  // 自動効果アクション定義
  N.EFFECT_ACTIONS = [
    { id: 'BLOCKER', label: 'ブロッカー（攻撃/コール肩代わり）', argHint: '引数不要' },
    { id: 'SP_CALL', label: 'SPコール（ブロッカー不可）', argHint: '引数不要' },
    { id: 'DRAW', label: 'カードを引く', argHint: '枚数 (例: 1)' },
    { id: 'DRAW_TO', label: '手札がN枚になるまで引く', argHint: '目標枚数 (例: 5)' },
    { id: 'DRAW_PUT_TOP', label: 'N枚引いて手札N枚を山札上へ', argHint: '枚数 (例: 1)' },
    { id: 'BUFF_SELF', label: '自身のパワー+', argHint: '数値 (例: 2000)' },
    { id: 'BUFF_ALLY', label: '味方1体のパワー+', argHint: '数値 (例: 5000)' },
    { id: 'BUFF_ALLY_7000', label: '味方1体+(元P7000以上で強化)', argHint: '通常,強化 (例: 3000,5000)' },
    { id: 'BUFF_ALL_ALLIES', label: '味方全体のパワー+', argHint: '数値 (例: 1000)' },
    { id: 'DEBUFF_ENEMY', label: '相手1体のパワー-', argHint: '数値 (例: 3000)' },
    { id: 'DEBUFF_ENEMY_KILL', label: '相手Lv以下パワー-&0以下ログ送り', argHint: '減少,上限Lv (例: 10000,5)' },
    { id: 'REST_ENEMY', label: '相手ライバーをヨコにする', argHint: '枚数 (例: 1)' },
    { id: 'FREEZE_ENEMY', label: '相手ヨコライバーを次ターン復帰不可', argHint: '枚数 (例: 1)' },
    { id: 'FREEZE_ENEMY_LV', label: '相手Lv以下ヨコライバー復帰不可', argHint: '上限Lv (例: 2)' },
    { id: 'LOCK_COLOR_CALL', label: 'ターン中相手カラーコール不可', argHint: '枚数 (例: 1)' },
    { id: 'LOCK_ALL_ACTIONS', label: 'ターン中相手攻撃/コール/ブロック不可', argHint: '枚数 (例: 1)' },
    { id: 'LOCK_BLOCKER', label: 'ターン中相手ブロッカー不可', argHint: '枚数 (例: 1)' },
    { id: 'STAND_SELF', label: '自身をタテにする', argHint: '引数不要' },
    { id: 'STAND_ALLY', label: '味方ライバーをタテにする', argHint: '枚数 (例: 1)' },
    { id: 'ALL_COLORS_SELF', label: 'ターン中自身に全7色を付与', argHint: '引数不要' },
    { id: 'ALL_COLORS_ALLY', label: 'ターン中味方1体に全7色を付与', argHint: '引数不要' },
    { id: 'GRANT_EFFECT_IMMUNE', label: 'ターン中相手効果でログに置かれない', argHint: '引数不要' },
    { id: 'SEND_ENEMY_TO_LOG', label: '相手ライバーをログ送り(上限P)', argHint: '上限P (0で無制限)' },
    { id: 'SEND_ENEMY_LV_TO_LOG', label: '相手Lv以下ライバーをログ送り', argHint: '上限Lv,ヨコ限定(0/1)' },
    { id: 'DESTROY_ALL_ENEMIES', label: '相手ライバーすべてログ送り', argHint: '引数不要' },
    { id: 'DESTROY_ALL_LIVERS', label: '全ライバーをログ送り', argHint: '引数不要' },
    { id: 'SEND_ENEMY_TO_SET', label: '相手Lv以下ライバーをセット送り', argHint: '上限Lv (例: 5)' },
    { id: 'BOUNCE_ENEMY', label: '相手ライバーを手札に戻す', argHint: '枚数 (例: 1)' },
    { id: 'BOUNCE_ENEMY_LV', label: '相手Lv以下ライバーを手札に戻す', argHint: '上限Lv (例: 5)' },
    { id: 'SALVAGE_LOG', label: 'ログから手札に回収', argHint: '枚数 (例: 1)' },
    { id: 'PEEK_TOP', label: '山札の上を見て1枚手札へ', argHint: '見る枚数 (例: 3)' },
    { id: 'PEEK_TOP_TO_SET', label: '山札の上を見て1枚セットへ', argHint: '見る枚数 (例: 3)' },
    { id: 'PEEK_TOP_DEPLOY', label: '山札の上を見てLv以下ライバー登場', argHint: '見る枚数,上限Lv' },
    { id: 'PEEK_TOP_BUFF_SELF', label: '山札の上公開ライバー合計パワー+', argHint: '公開枚数 (例: 3)' },
    { id: 'PEEK_COLOR', label: '相手の裏向きカラーを確認', argHint: '枚数 (例: 1)' },
    { id: 'REVEAL_OPP_COLOR', label: '相手の裏向きカラーを表にする', argHint: '枚数 (例: 1)' },
    { id: 'REVEAL_BOTH_COLOR', label: 'お互いに相手のカラーを1枚表にする', argHint: '引数不要' },
    { id: 'OPP_REVEAL_MY_COLOR', label: '自分の裏向きカラーを表にする', argHint: '枚数 (例: 1)' },
    { id: 'FLIP_COLOR_DOWN', label: '自分の表カラーを裏に戻す', argHint: '枚数 (例: 1)' },
    { id: 'DEPLOY_FROM_LOG', label: 'ログからライバーをタテ登場', argHint: '上限Lv (例: 3)' },
    { id: 'DEPLOY_FROM_LOG_RESTED', label: 'ログからライバーをヨコ登場', argHint: '上限Lv,名前/タグ(任意)' },
    { id: 'DEPLOY_FROM_HAND', label: '手札からライバーを登場', argHint: '上限Lv,ヨコ(0/1)' },
    { id: 'DEPLOY_FROM_DECK', label: '山札からライバーを登場', argHint: '上限Lv,名前(任意)' },
    { id: 'CAST_LOG_EVENT', label: 'ログからイベント無料発動→山札下', argHint: '上限Lv (例: 2)' },
    { id: 'MILL_CAST_EVENT', label: '山札上ログ送り→イベントなら発動', argHint: 'タグ (例: #ゲーマー)' },
    { id: 'MILL_LOG_DEPLOY', label: '山札上ログ送り→Lv以下ライバー登場', argHint: '上限Lv (例: 2)' },
    { id: 'STAGE_CHARGE_REVIVE', label: '山札上を下へ→3枚でログから復活', argHint: '必要枚数,上限Lv,名前' },
    { id: 'STAGE_HAND_CHARGE_DRAW', label: '手札を下へ1ドロー→3枚で追加1ドロー', argHint: '必要枚数 (例: 3)' },
    { id: 'CHANNEL_UNDER_DRAW5', label: '敗北ライバー下へ→3枚で手札5補充', argHint: '必要枚数 (例: 3)' },
    { id: 'SWAP_SET_HAND', label: 'セットを手札へ戻し手札1枚をセット', argHint: '引数不要' },
    { id: 'SEARCH_TAG', label: '山札から指定タグ/名前をサーチ', argHint: 'タグまたはカード名' },
    { id: 'MILL_SELF', label: '自分の山札をログ送り', argHint: '枚数 (例: 1)' },
    { id: 'DISCARD_HAND', label: '自分の手札をログ送り', argHint: '枚数 (例: 1)' },
    { id: 'REST_AND_FREEZE_ENEMY', label: '相手ライバーをヨコ＆次ターン復帰不可', argHint: '枚数 (例: 1)' },
    { id: 'DOUBLE_EVENT_COST', label: '同#イベント発動時2枚分コスト(常時)', argHint: '引数不要' },
    { id: 'POSSESSION_BATTLE', label: 'パワーが異なる2体のうち小さい方をログ送り', argHint: '引数不要' },
    { id: 'DISCARD_BOUNCE_SAME_LV', label: '手札Lv以下捨て同Lv相手全バウンス', argHint: '上限Lv (例: 3)' },
    { id: 'SCRY_REORDER', label: '山札上N枚を見て並び替え上か下へ', argHint: '枚数 (例: 5)' },
    { id: 'CANCEL_ATTACK_SELF_LOG', label: '他味方被攻撃時ヨコ自身ログ送りでバトル中止', argHint: '引数不要' },
    { id: 'CANCEL_FIRST_ATTACK_ALLY_LOG', label: '初回被攻撃時他味方ログ送りで攻撃中止', argHint: '引数不要' },
    { id: 'BUFF_ATTACKED_ALLY', label: '他味方被攻撃時バトル中パワー+', argHint: '数値 (例: 1000)' },
    { id: 'CANCEL_CC_REVEAL_MY_COLOR', label: '被カラーコール時ヨコで裏カラー表にし中止', argHint: '引数不要' },
    { id: 'CANCEL_FIRST_CC_DEBI_LOG', label: '初回カラーコール時ヨコ指定名ログ送りで中止', argHint: '名前 (例: でびでび・でびる)' },
    { id: 'REPLACE_DESTROY_HAND', label: '攻撃ログ送り時手札タグ1枚ログ送りで身代わり', argHint: 'タグ (例: #特異性)' },
    { id: 'KENMOCHI_POWER_TRANSFER', label: '他#弾丸ヨコ→剣持パワー加算＆自カラー表', argHint: '引数不要' },
    { id: 'YORUMI_STEP_UP', label: '夜見れな山札下→上1枚ログ送りLv+1登場', argHint: '引数不要' },
    { id: 'OSEKI_LEVEL_UP', label: '場タグ1枚ログ送り→手札Lv+1タグヨコ登場', argHint: 'タグ (例: #Brown)' },
    { id: 'SAKUYUI_MILL_PICK', label: '上1枚ログ送り→笹木咲/椎名唯華なら手札へ', argHint: '引数不要' }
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
