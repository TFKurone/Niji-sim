// レベル別CPU対戦AIモジュール（Lv1 初級 〜 Lv4 最強・先読み探索）
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  // 自己対戦チューニング可能な盤面評価ウェイト（Lv3/Lv4/Lv5で使用）
  const DEFAULT_WEIGHTS = {
    oppRainbow: 260,        // 相手のにじエリア1枚あたりの価値（勝利に直結）
    myRainbow: -240,        // 自分のにじエリア1枚あたりのペナルティ
    knownColorMatch: 48,    // 既知カラーに一致するタテライバーがいる価値
    knownColorInfo: 18,     // 確認済み/表向きカラー情報の価値
    myLiverCount: 44,       // 自分の盤面ライバー数
    oppLiverCount: -46,     // 相手の盤面ライバー数
    powerScale: 0.008,      // パワー1あたりの評価係数
    standBonus: 16,         // タテ向きライバーの生存・行動権価値
    oppRestedBonus: 14,     // 相手がヨコ向き（アタック可能）である価値
    stageBonus: 55,         // ステージ展開価値
    handCardValue: 16,      // 手札1枚の基本価値
    handOver5Penalty: -6,   // 5枚以上抱え込む無駄ペナルティ
    setAreaBonus: 34,       // セットエリア温存（5枚補充テク）価値
    triggerRiskPenalty: -22 // 相手の未公開トリガーを踏むリスク補正
  };

  // Lv5（極）最強ウェイト（25次元）：第134世代評価14次元＋1,174万6,972試合（第443世代）行動11次元のフルPIMC実証ハイブリッド
  const LV5_DEFAULT_WEIGHTS = {
    oppRainbow: 274,
    myRainbow: -292,
    knownColorMatch: 32,
    knownColorInfo: 18,
    myLiverCount: 69,
    oppLiverCount: -29,
    powerScale: 0.0185,
    standBonus: 13,
    oppRestedBonus: 23,
    stageBonus: 48,
    handCardValue: 19,
    handOver5Penalty: -9,
    setAreaBonus: 28,
    triggerRiskPenalty: -38,
    // 行動・展開ハイパーパラメータ（1,174万試合・第443世代最適値）
    switchRainbowThreshold: 4,
    lvWeight: 25,
    colorCountWeight: 9,
    powerDeployWeight: 0.0026,
    boardFillBonus: 80,
    knownColorDeployBonus: 46,
    eventCostPenalty: 22,
    boardWipeBonus: 128,
    boardWipeDiff: 2,
    earlyAttackBonus: 8,
    lateColorBonus: 37
  };

  const LV5_STORAGE_KEY = 'nijinana_lv5_meta_v4';

  // 1,174万試合共進化（公式厳密ルール100%準拠・2,912戦総当たり）・勝率上位タイプ別デッキプリセット（全8タイプ）
  const LV5_META_PRESETS = [
    {
      id: 'meta_sol_debi_evo',
      typeLabel: '制御・凍結ロック',
      name: '太陽・でびでび制御【1174万戦1位】',
      baseWins: 277,
      baseGames: 416,
      code: 'NJ7D1-5aSq6Zm944O744Gn44Gz44Gn44Gz5Yi25b6hfE5KLUJQMDEtMDAyfE5KLUJQMDEtMDEyLE5KLVNEMDEtMDA3KjMsTkotU0QwMS0wMTAqMyxOSi1CUDAxLTAwNyxOSi1TRDAxLTAxNixOSi1CUDAxLTAwNCoyLE5KLUJQMDEtMDI1LE5KLVNEMDEtMDE1KjIsTkotU0QwMS0wMDMqMixOSi1CUDAxLTAyNiozLE5KLVNEMDEtMDA1LE5KLUJQMDEtMDA5LE5KLUJQMDEtMDI5KjIsTkotQlAwMS0wMjEsTkotQlAwMS0wMTEsTkotU0QwMS0wMDIqMixOSi1CUDAxLTEyMyxOSi1CUDAxLTAyNCo0LE5KLUJQMDEtMDA4KjMsTkotQlAwMS0wMTcqNCxOSi1TRDAxLTAxNCxOSi1TRDAxLTAxMyo0LE5KLUJQMDEtMDE1KjIsTkotQlAwMS0wMzAsTkotU0QwMS0wMTEsTkotU0QwMS0wMDgqMnxOSi1TRC1DMDEsTkotU0QtQzAyLE5KLVNELUMwMyxOSi1TRC1DMDQsTkotU0QtQzA1LE5KLVNELUMwNixOSi1TRC1DMDd8TkotQlAwMS0wMDI'
    },
    {
      id: 'meta_comet_lize_evo',
      typeLabel: '皇女の威光コンボ',
      name: '彗星・リゼ皇女の威光【1174万戦2位】',
      baseWins: 261,
      baseGames: 416,
      code: 'NJ7D1-5b2X5pif44O744Oq44K855qH5aWz44Gu5aiB5YWJfE5KLUJQMDEtMDYyfE5KLVNEMDMtMDA1KjQsTkotQlAwMS0wODIqMyxOSi1CUDAxLTA3NSozLE5KLVNEMDMtMDAzKjIsTkotQlAwMS0wNzIsTkotQlAwMS0wODMqMixOSi1TRDAzLTAwNCxOSi1CUDAxLTA4NSo0LE5KLUJQMDEtMDg0KjIsTkotU0QwMy0wMTAqMixOSi1CUDAxLTA4MCxOSi1CUDAxLTA3NyozLE5KLUJQMDEtMDY1KjIsTkotU0QwMy0wMDksTkotU0QwMy0wMDgqMyxOSi1CUDAxLTA2OCoyLE5KLUJQMDEtMDkwKjIsTkotQlAwMS0wNzQsTkotU0QwMy0wMTIqMixOSi1CUDAxLTA3OSozLE5KLUJQMDEtMDc2KjMsTkotQlAwMS0wNzEsTkotU0QwMy0wMDcsTkotQlAwMS0wNjZ8TkotU0QtQzAxLE5KLVNELUMwMixOSi1TRC1DMDMsTkotU0QtQzA0LE5KLVNELUMwNSxOSi1TRC1DMDYsTkotU0QtQzA3fE5KLUJQMDEtMDYy'
    },
    {
      id: 'meta_mix_oseki_evo',
      typeLabel: '太陽/星混成バフ',
      name: '混成・おせき班Brown【1174万戦3位】',
      baseWins: 259,
      baseGames: 416,
      code: 'NJ7D1-5re35oiQ44O744GK44Gb44GN54-tQnJvd258TkotQlAwMS0xMjF8TkotU0QwNC0wMTYqMyxOSi1CUDAxLTEwMSxOSi1CUDAxLTAwOCxOSi1CUDAxLTEwMCxOSi1CUDAxLTAwMyoyLE5KLUJQMDEtMDkzLE5KLUJQMDEtMDk4LE5KLUJQMDEtMDE1LE5KLUJQMDEtMDEwKjMsTkotU0QwMS0wMDUsTkotQlAwMS0xMTcqMixOSi1CUDAxLTAxOSxOSi1TRDAxLTAxMyo0LE5KLVNEMDQtMDA4KjIsTkotU0QwNC0wMDYsTkotQlAwMS0wMjYqMyxOSi1CUDAxLTEwOSxOSi1CUDAxLTA5NSozLE5KLUJQMDEtMDIxLE5KLUJQMDEtMDE4KjMsTkotQlAwMS0wMDQqMyxOSi1TRDA0LTAxNSxOSi1TRDAxLTAwOCoyLE5KLVNEMDEtMDA3KjQsTkotQlAwMS0wOTkqNHxOSi1TRC1DMDEsTkotU0QtQzAyLE5KLVNELUMwMyxOSi1TRC1DMDQsTkotU0QtQzA1LE5KLVNELUMwNixOSi1TRC1DMDd8TkotQlAwMS0xMjE'
    },
    {
      id: 'meta_comet_sasaki_evo',
      typeLabel: '要塞コントロール',
      name: '彗星・笹木要塞【1174万戦4位】',
      baseWins: 246,
      baseGames: 416,
      code: 'NJ7D1-5b2X5pif44O756y55pyo6KaB5aGefE5KLVNEMDMtMDAxfE5KLUJQMDEtMDc5KjIsTkotU0QwMy0wMTUsTkotU0QwMy0wMTQqMixOSi1CUDAxLTA4Myo0LE5KLUJQMDEtMDc3KjMsTkotQlAwMS0wODEqMyxOSi1CUDAxLTA4MCxOSi1CUDAxLTA2NyozLE5KLUJQMDEtMDYzKjIsTkotU0QwMy0wMDYqMixOSi1CUDAxLTA4NCxOSi1TRDAzLTAxNio0LE5KLVNEMDMtMDEyLE5KLUJQMDEtMDcxKjIsTkotQlAwMS0wNjgqNCxOSi1CUDAxLTA4NixOSi1TRDAzLTAwMiozLE5KLVNEMDMtMDA1KjIsTkotU0QwMy0wMTMsTkotQlAwMS0wNjQqMixOSi1CUDAxLTA3NCxOSi1TRDAzLTAwNCo0LE5KLUJQMDEtMDg1fE5KLVNELUMwMSxOSi1TRC1DMDIsTkotU0QtQzAzLE5KLVNELUMwNCxOSi1TRC1DMDUsTkotU0QtQzA2LE5KLVNELUMwN3xOSi1TRDAzLTAwMQ'
    },
    {
      id: 'meta_luna_shiina_evo',
      typeLabel: '月3色トリガー',
      name: '月・椎名唯華トリガー【1174万戦5位】',
      baseWins: 242,
      baseGames: 416,
      code: 'NJ7D1-5pyI44O75qSO5ZCN5ZSv6I-v44OI44Oq44Ks44O8fE5KLUJQMDEtMDMyfE5KLVNEMDItMDA1KjQsTkotU0QwMi0wMTIqMixOSi1CUDAxLTA1MCo0LE5KLUJQMDEtMDQzKjIsTkotQlAwMS0wMzcsTkotU0QwMi0wMDIqMixOSi1CUDAxLTEyNCxOSi1TRDAyLTAwNyozLE5KLUJQMDEtMDU0KjIsTkotQlAwMS0wNDUsTkotQlAwMS0wNDIsTkotQlAwMS0wNTcsTkotQlAwMS0wNDkqMixOSi1CUDAxLTA1OSoyLE5KLUJQMDEtMDM0LE5KLUJQMDEtMDM4KjIsTkotU0QwMi0wMDYsTkotU0QwMi0wMDQqMixOSi1CUDAxLTAzOSozLE5KLVNEMDItMDE0LE5KLVNEMDItMDEwKjMsTkotQlAwMS0wNTMqMixOSi1CUDAxLTA1OCxOSi1TRDAyLTAxMyozLE5KLUJQMDEtMDM1LE5KLUJQMDEtMDQxLE5KLUJQMDEtMDUyfE5KLVNELUMwMSxOSi1TRC1DMDIsTkotU0QtQzAzLE5KLVNELUMwNCxOSi1TRC1DMDUsTkotU0QtQzA2LE5KLVNELUMwN3xOSi1CUDAxLTAzMg'
    },
    {
      id: 'meta_sol_debi_clean',
      typeLabel: '高再現性14種・凍結',
      name: '太陽・でびでび制御【高再現性14種】',
      baseWins: 108,
      baseGames: 192,
      code: 'NJ7D1-5aSq6Zm944O744Gn44Gz44Gn44Gz5Yi25b6h44CQ6auY5YaN54--5oCn44CRfE5KLUJQMDEtMDAyfE5KLUJQMDEtMDE4KjQsTkotQlAwMS0wMTkqNCxOSi1CUDAxLTAyNio0LE5KLVNEMDEtMDExKjMsTkotQlAwMS0wMjQqNCxOSi1TRDAxLTAxMyo0LE5KLVNEMDEtMDA5KjQsTkotU0QwMS0wMTIqNCxOSi1TRDAxLTAxMCo0LE5KLUJQMDEtMDI4KjMsTkotQlAwMS0wMDMqMyxOSi1CUDAxLTAxNyo0LE5KLVNEMDEtMDE2KjMsTkotU0QwMS0wMDIqMnxOSi1TRC1DMDEsTkotU0QtQzAyLE5KLVNELUMwMyxOSi1TRC1DMDQsTkotU0QtQzA1LE5KLVNELUMwNixOSi1TRC1DMDd8TkotQlAwMS0wMDI'
    },
    {
      id: 'meta_sol_mito_evo',
      typeLabel: '太陽SP大型ビート',
      name: '太陽・JK月ノ美兎【1174万戦6位】',
      baseWins: 229,
      baseGames: 416,
      code: 'NJ7D1-5aSq6Zm944O7SkvmnIjjg47nvo7lhY58TkotU0QwMS0wMDF8TkotQlAwMS0wMjYqNCxOSi1CUDAxLTAyMioyLE5KLUJQMDEtMDA5KjMsTkotQlAwMS0wMTcqMixOSi1TRDAxLTAxNCoyLE5KLUJQMDEtMDI0LE5KLVNEMDEtMDE2KjMsTkotU0QwMS0wMTUqMixOSi1CUDAxLTAwNCoyLE5KLVNEMDEtMDA4KjIsTkotU0QwMS0wMTEqNCxOSi1CUDAxLTAyNyxOSi1CUDAxLTAyOSxOSi1CUDAxLTAyNSoyLE5KLUJQMDEtMDA2LE5KLUJQMDEtMDIxKjIsTkotU0QwMS0wMDMqMyxOSi1CUDAxLTAxMyxOSi1TRDAxLTAxMyo0LE5KLVNEMDEtMDA3KjIsTkotQlAwMS0wMzAsTkotU0QwMS0wMDkqMixOSi1CUDAxLTAxNiozfE5KLVNELUMwMSxOSi1TRC1DMDIsTkotU0QtQzAzLE5KLVNELUMwNCxOSi1TRC1DMDUsTkotU0QtQzA2LE5KLVNELUMwN3xOSi1TRDAxLTAwMQ'
    },
    {
      id: 'meta_comet_sasaki_clean',
      typeLabel: '高再現性13種・要塞',
      name: '彗星・笹木咲要塞【高再現性13種】',
      baseWins: 97,
      baseGames: 192,
      code: 'NJ7D1-5b2X5pif44O756y55pyo5ZKy6KaB5aGe44CQ6auY5YaN54--5oCn44CRfE5KLVNEMDMtMDAxfE5KLUJQMDEtMDcxKjQsTkotQlAwMS0wOTAqNCxOSi1TRDAzLTAxMSo0LE5KLUJQMDEtMDg0KjQsTkotQlAwMS0wODUqNCxOSi1TRDAzLTAxNio0LE5KLUJQMDEtMDcyKjQsTkotQlAwMS0wNzYqNCxOSi1CUDAxLTA2OCo0LE5KLUJQMDEtMDY3KjQsTkotQlAwMS0wNjQqNCxOSi1CUDAxLTA4MSozLE5KLVNEMDMtMDA2KjN8TkotU0QtQzAxLE5KLVNELUMwMixOSi1TRC1DMDMsTkotU0QtQzA0LE5KLVNELUMwNSxOSi1TRC1DMDYsTkotU0QtQzA3fE5KLVNEMDMtMDAx'
    }
  ];

  // ===== Lv5 自己更新学習＆環境勝率メタ管理 =====
  N.Lv5Meta = {
    _cache: null,

    load() {
      if (this._cache) return this._cache;
      const def = {
        generation: 443,
        totalWins: 0,
        totalGames: 0,
        weights: Object.assign({}, LV5_DEFAULT_WEIGHTS),
        deckStats: {}
      };
      LV5_META_PRESETS.forEach((p) => {
        def.deckStats[p.id] = { wins: p.baseWins, games: p.baseGames };
      });
      try {
        const raw = global.localStorage && global.localStorage.getItem(LV5_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          def.generation = parsed.generation || 1;
          def.totalWins = parsed.totalWins || 0;
          def.totalGames = parsed.totalGames || 0;
          if (parsed.weights) def.weights = Object.assign({}, LV5_DEFAULT_WEIGHTS, parsed.weights);
          if (parsed.deckStats) {
            Object.keys(parsed.deckStats).forEach((k) => {
              def.deckStats[k] = parsed.deckStats[k];
            });
          }
        }
      } catch (e) {}
      this._cache = def;
      return def;
    },

    save() {
      if (!this._cache) return;
      try {
        if (global.localStorage) {
          global.localStorage.setItem(LV5_STORAGE_KEY, JSON.stringify(this._cache));
        }
      } catch (e) {}
    },

    reset() {
      this._cache = null;
      try {
        if (global.localStorage) global.localStorage.removeItem(LV5_STORAGE_KEY);
      } catch (e) {}
      return this.load();
    },

    getWeights() {
      return this.load().weights;
    },

    // 各タイプ別デッキの現在勝率ランキングを取得
    getMetaDeckRanking(cardMap) {
      const meta = this.load();
      return LV5_META_PRESETS.map((p) => {
        const st = meta.deckStats[p.id] || { wins: p.baseWins, games: p.baseGames };
        const wr = st.games > 0 ? st.wins / st.games : 0.5;
        let available = false;
        let decoded = null;
        if (cardMap && typeof N.decodeDeckCode === 'function') {
          const res = N.decodeDeckCode(p.code);
          if (res.ok) {
            decoded = res.deck;
            const allExist = cardMap.has(decoded.channelId) && decoded.cards.every((cid) => cardMap.has(cid));
            available = allExist;
          }
        }
        return {
          id: p.id,
          name: p.name,
          typeLabel: p.typeLabel,
          wins: st.wins,
          games: st.games,
          wr,
          available,
          deck: decoded
        };
      }).sort((a, b) => b.wr - a.wr);
    },

    // その時勝率の良いタイプ別デッキを重み付きランダム選出（カード未読込時はユーザーデッキから安全フォールバック）
    pickAdaptiveDeck(cardMap, userDecks) {
      const ranking = this.getMetaDeckRanking(cardMap).filter((x) => x.available && x.deck);
      if (ranking.length > 0) {
        // 勝率が高いタイプほど選ばれやすく（勝率^3 重み付きランダム）、多様性も維持
        const weights = ranking.map((r) => Math.pow(Math.max(0.15, r.wr), 3));
        const totalW = weights.reduce((s, v) => s + v, 0);
        let rnd = Math.random() * totalW;
        for (let i = 0; i < ranking.length; i++) {
          rnd -= weights[i];
          if (rnd <= 0) {
            return {
              metaDeckId: ranking[i].id,
              typeLabel: ranking[i].typeLabel,
              name: ranking[i].name,
              wr: ranking[i].wr,
              deck: ranking[i].deck
            };
          }
        }
        const top = ranking[0];
        return { metaDeckId: top.id, typeLabel: top.typeLabel, name: top.name, wr: top.wr, deck: top.deck };
      }

      // プリセットカードが未読込の場合：ユーザーの有効デッキからランダム選出
      const validUserDecks = (userDecks || []).filter((d) => d && Array.isArray(d.cards) && d.cards.length > 0);
      if (validUserDecks.length > 0) {
        const meta = this.load();
        const scored = validUserDecks.map((d) => {
          const st = meta.deckStats[`user:${d.id}`] || { wins: 5, games: 10 };
          return { d, wr: st.wins / st.games };
        });
        const ws = scored.map((x) => Math.pow(Math.max(0.15, x.wr), 2));
        const tot = ws.reduce((s, v) => s + v, 0);
        let r = Math.random() * tot;
        let pick = scored[0];
        for (let i = 0; i < scored.length; i++) {
          r -= ws[i];
          if (r <= 0) {
            pick = scored[i];
            break;
          }
        }
        return {
          metaDeckId: `user:${pick.d.id}`,
          typeLabel: 'マイデッキ選出',
          name: pick.d.name,
          wr: pick.wr,
          deck: pick.d
        };
      }
      return null;
    },

    // 対戦結果からLv5の勝率とウェイトを自動学習更新（「最強を更新し続ける」）
    recordMatchResult(state) {
      if (!state || state.phase !== 'GAME_OVER' || state.mode !== 'cpu') return null;
      if (state.cpuLevel !== 'lv5' && state.players[1]?.cpuLevel !== 'lv5') return null;
      if (state._lv5Recorded) return null;
      state._lv5Recorded = true;

      const meta = this.load();
      const lv5Won = state.winner === 1;
      meta.totalGames += 1;
      if (lv5Won) meta.totalWins += 1;

      // 使用していたタイプ別デッキの勝率をリアルタイム更新
      const deckId = state.lv5MetaDeckId;
      if (deckId) {
        if (!meta.deckStats[deckId]) meta.deckStats[deckId] = { wins: 5, games: 10 };
        meta.deckStats[deckId].games += 1;
        if (lv5Won) meta.deckStats[deckId].wins += 1;
      }

      // 敗北時は敗因分析してウェイトをオンライン学習更新（世代+1）
      let evolved = false;
      if (!lv5Won) {
        const w = meta.weights;
        const lv5Player = state.players[1];
        const humanPlayer = state.players[0];
        const ownTurns = lv5Player.turnsTaken || 1;
        if (ownTurns <= 4) {
          // 速攻負け → 相手の盤面除去・防衛評価を強化
          w.oppLiverCount = Math.max(-95, w.oppLiverCount - 4);
          w.myRainbow = Math.max(-340, w.myRainbow - 8);
          w.powerScale = Math.min(0.018, Number((w.powerScale + 0.0006).toFixed(4)));
        } else if (humanPlayer.rainbowArea.length <= 4) {
          // 押し切り不足 → 攻めのカラーコール＆既知色一致評価を強化
          w.oppRainbow = Math.min(360, w.oppRainbow + 8);
          w.knownColorMatch = Math.min(85, w.knownColorMatch + 3);
          w.knownColorInfo = Math.min(48, w.knownColorInfo + 2);
        } else {
          // 接戦負け → セット補充＆盤面数バランスを微調整
          w.setAreaBonus = Math.min(70, w.setAreaBonus + 3);
          w.myLiverCount = Math.min(80, w.myLiverCount + 3);
        }
        meta.generation += 1;
        evolved = true;
      }

      this.save();
      return { lv5Won, evolved, generation: meta.generation, totalWins: meta.totalWins, totalGames: meta.totalGames };
    },

    // ブラウザ上で即座に自己対戦ミニ進化を実行し、最強ウェイトを更新する
    evolveBySelfPlay(cardMap, userDecks, gamesPerCandidate = 8) {
      const meta = this.load();
      const ranking = this.getMetaDeckRanking(cardMap).filter((r) => r.available && r.deck);
      const pool = ranking.length >= 2 ? ranking.slice(0, 4).map((r) => r.deck) : (userDecks || []).filter((d) => d.cards && d.cards.length >= 10).slice(0, 4);
      if (pool.length === 0) return { improved: false, reason: '対戦可能なデッキがありません。' };

      const curW = Object.assign({}, meta.weights);
      // 突然変異候補ウェイトを1つ生成
      const candW = Object.assign({}, curW);
      const keys = ['oppRainbow', 'myRainbow', 'knownColorMatch', 'knownColorInfo', 'myLiverCount', 'oppLiverCount', 'setAreaBonus'];
      for (let i = 0; i < 3; i++) {
        const k = keys[Math.floor(Math.random() * keys.length)];
        const factor = 0.88 + Math.random() * 0.24;
        candW[k] = Math.round(candW[k] * factor);
      }

      let candWins = 0;
      for (let g = 0; g < gamesPerCandidate; g++) {
        const d0 = pool[g % pool.length];
        const d1 = pool[(g + 1) % pool.length];
        const eng = new N.GameEngine();
        eng.startGame({ mode: 'cpu', deck0: d0, deck1: d1, cardMap, firstPlayer: g % 2, names: ['Cand', 'Cur'], cpuLevel: 'lv5' });
        eng.state.players[0].isCpu = true;
        eng.state.players[1].isCpu = true;
        eng.state.players[0].cpuLevel = 'lv5';
        eng.state.players[1].cpuLevel = 'lv5';
        if (eng.state.phase === 'MULLIGAN') eng.resolveMulligan(0, N.CpuAI.shouldMulligan(eng.state, 0));
        let steps = 0;
        while (eng.state.phase !== 'GAME_OVER' && steps < 600) {
          const act = eng.state.activePlayer;
          N.CpuAI.stepLv5Fast(eng, act, act === 0 ? candW : curW);
          steps++;
        }
        if (eng.state.winner === 0) candWins++;
      }

      const wr = candWins / gamesPerCandidate;
      if (candWins > gamesPerCandidate / 2) {
        meta.weights = candW;
        meta.generation += 1;
        this.save();
        return { improved: true, candWins, total: gamesPerCandidate, wr, generation: meta.generation };
      }
      return { improved: false, candWins, total: gamesPerCandidate, wr, generation: meta.generation };
    }
  };

  N.CpuAI = {
    LEVEL_LABELS: {
      lv1: 'Lv1 初級',
      lv2: 'Lv2 中級',
      lv3: 'Lv3 上級',
      lv4: 'Lv4 最強',
      lv5: 'Lv5 極'
    },

    TUNED_WEIGHTS: Object.assign({}, DEFAULT_WEIGHTS),
    timerId: null,
    isRunning: false,

    stop() {
      if (this.timerId) {
        clearTimeout(this.timerId);
        this.timerId = null;
      }
      this.isRunning = false;
    },

    // プレイヤーごとのCPUレベル取得（自己対戦ベンチマーク用に player.cpuLevel も許容）
    getLevel(state, pIdx) {
      const p = state.players[pIdx];
      return (p && p.cpuLevel) || state.cpuLevel || 'lv2';
    },

    // レベル別のマリガン判断
    shouldMulligan(state, pIdx) {
      const p = state.players[pIdx];
      const level = this.getLevel(state, pIdx);
      const lv0Count = p.hand.filter((c) => c.card.lv === 0).length;
      const lv0Livers = p.hand.filter((c) => c.card.lv === 0 && c.card.type === 'LIVER').length;

      if (level === 'lv1') {
        return Math.random() < 0.3;
      }
      if (level === 'lv2') {
        return lv0Count === 0;
      }
      if (level === 'lv5') {
        // 研究結果（実験③・⑤）：Lv0探しは悪手。初手から展開できる多色主力ライバーまたは低Lvライバーがあれば即キープ！
        const handSize = p.hand.length;
        const playableMultiLivers = p.hand.filter((c) => c.card.type === 'LIVER' && c.card.lv <= handSize - 1 && (c.card.colors || []).length >= 2);
        const playableAnyLiver = p.hand.filter((c) => c.card.type === 'LIVER' && c.card.lv <= Math.min(2, handSize - 1));
        return playableMultiLivers.length === 0 && playableAnyLiver.length === 0;
      }
      // Lv3 / Lv4: 序盤展開できるよう Lv0ライバーが1枚も無い、またはLv0合計が2枚未満なら引き直し
      return lv0Livers === 0 || lv0Count < 2;
    },

    // 相手の裏向きカラーラインにまだ残っている候補色の集合を推論
    getRemainingHiddenColors(state, aiIdx) {
      const opp = state.players[1 - aiIdx];
      const knownColors = new Set();
      opp.rainbowArea.forEach((s) => knownColors.add(s.color));
      opp.colorLine.forEach((s) => {
        if (s.faceUp || s.peekedBy[aiIdx]) {
          knownColors.add(s.color);
        }
      });
      return N.COLOR_ORDER.filter((c) => !knownColors.has(c));
    },

    // 相手が持つトリガー発動色集合を解析
    getOpponentTriggerColors(opp) {
      const colors = new Set();
      const scan = (inst) => {
        if (!inst || !inst.card || !inst.card.effectCode) return;
        const list = N.parseEffectCode(inst.card.effectCode);
        list.forEach((eff) => {
          if (eff.timing !== 'TRIGGER') return;
          if (!eff.timingParam || eff.timingParam === 'ANY') {
            N.COLOR_ORDER.forEach((c) => colors.add(c));
          } else {
            eff.timingParam
              .split(/[|/]/)
              .map(N.normalizeColor)
              .filter(Boolean)
              .forEach((c) => colors.add(c));
          }
        });
      };
      scan(opp.channel);
      scan(opp.stage);
      opp.field.forEach(scan);
      return colors;
    },

    // 状態込みの実効カラー一覧（tempAllColors=全7色対応）
    getEffectiveColors(inst) {
      if (!inst || !inst.card) return [];
      return inst.tempAllColors ? N.COLOR_ORDER : inst.card.colors || [];
    },

    hasColor(inst, color) {
      return this.getEffectiveColors(inst).includes(color);
    },

    // 裏向きカラーへのヒット確率（0〜1）を計算
    calcHitProbability(liverColors, remainingColors) {
      if (!remainingColors || remainingColors.length === 0) return 0;
      const set = new Set(remainingColors);
      const hits = (liverColors || []).filter((c) => set.has(c)).length;
      return hits / remainingColors.length;
    },

    // 盤面評価関数（Lv3/Lv4・先読み探索・自己対戦チューニング用）
    evaluateState(engine, aiIdx, customWeights) {
      const s = engine.state;
      const w = customWeights || this.TUNED_WEIGHTS;
      if (s.phase === 'GAME_OVER') {
        return s.winner === aiIdx ? 100000 - s.turn * 10 : -100000 + s.turn * 10;
      }

      const me = s.players[aiIdx];
      const opp = s.players[1 - aiIdx];
      let score = 0;

      // 1. にじエリア（勝敗に直結）
      score += opp.rainbowArea.length * w.oppRainbow;
      score += me.rainbowArea.length * w.myRainbow;
      // リーサル間近の加速評価
      if (opp.rainbowArea.length >= 5) score += (opp.rainbowArea.length - 4) * 90;
      if (me.rainbowArea.length >= 5) score -= (me.rainbowArea.length - 4) * 85;

      // 2. 確認済み・表向きカラー情報＆色一致ライバー
      const knownOppSlots = opp.colorLine.filter((slot) => slot.faceUp || slot.peekedBy[aiIdx]);
      score += knownOppSlots.length * w.knownColorInfo;
      const myReadyCallers = me.field.filter((c) => !c.rested && !c.cantColorCall);
      knownOppSlots.forEach((slot) => {
        if (myReadyCallers.some((l) => this.hasColor(l, slot.color))) {
          score += w.knownColorMatch;
        }
      });

      // 3. フィールド盤面（枚数・実効パワー・タテヨコ）
      score += me.field.length * w.myLiverCount;
      score += opp.field.length * w.oppLiverCount;

      me.field.forEach((c) => {
        score += engine.getEffectivePower(aiIdx, c) * w.powerScale;
        if (!c.rested && !c.cantAttack && !c.cantColorCall) score += w.standBonus;
        score += this.getEffectiveColors(c).length * 6;
      });
      opp.field.forEach((c) => {
        score -= engine.getEffectivePower(1 - aiIdx, c) * w.powerScale;
        if (c.rested) score += w.oppRestedBonus;
      });

      // 4. ステージ・手札・セットエリア（5枚補充ルール考慮）
      if (me.stage) score += w.stageBonus;
      if (opp.stage) score -= w.stageBonus * 0.7;

      const effectiveHand = Math.min(me.hand.length, 5);
      const excessHand = Math.max(0, me.hand.length - 5);
      score += effectiveHand * w.handCardValue + excessHand * (w.handCardValue + w.handOver5Penalty);
      if (me.setCard) score += w.setAreaBonus;

      // 5. 山札切れ間近の補正
      if (me.deck.length <= 6 || opp.deck.length <= 6) {
        score += (opp.rainbowArea.length - me.rainbowArea.length) * 140;
      }

      return score;
    },

    // CPUのターンであれば1アクションずつディレイ実行
    scheduleIfNeeded(engine, delayMs = 460) {
      const s = engine.state;
      if (!s || s.mode !== 'cpu' || s.phase === 'GAME_OVER') {
        this.stop();
        return;
      }

      if (s.phase === 'MULLIGAN') {
        if (s.players[s.mulliganStep].isCpu) {
          this.stop();
          this.timerId = setTimeout(() => {
            engine.resolveMulligan(s.mulliganStep, this.shouldMulligan(engine.state, s.mulliganStep));
            this.scheduleIfNeeded(engine, delayMs);
          }, delayMs);
        }
        return;
      }

      if (s.pendingChoice && s.players[s.pendingChoice.playerIndex].isCpu) {
        this.stop();
        this.timerId = setTimeout(() => {
          this.resolveCpuChoice(engine);
          this.scheduleIfNeeded(engine, delayMs);
        }, Math.min(delayMs, 320));
        return;
      }

      if (!s.players[s.activePlayer].isCpu || s.pendingChoice) {
        return;
      }

      if (this.isRunning) return;
      this.isRunning = true;

      this.timerId = setTimeout(() => {
        this.isRunning = false;
        this.step(engine);
        this.scheduleIfNeeded(engine, delayMs);
      }, delayMs);
    },

    // 効果対象選択（pendingChoice）をCPUレベルに応じて賢く選択
    resolveCpuChoice(engine) {
      const ch = engine.state.pendingChoice;
      if (!ch) return;
      const pIdx = ch.playerIndex;
      const level = this.getLevel(engine.state, pIdx);
      const opts = ch.options || [];

      if (level === 'lv1' || opts.length <= ch.count) {
        const shuffled = [...opts].sort(() => Math.random() - 0.5);
        engine.resolvePendingChoice(shuffled.slice(0, ch.count).map((o) => o.uid));
        return;
      }

      // Lv2〜Lv4: カードのパワー・Lv・色数で価値付けして選ぶ
      const isDiscard = (ch.title || '').includes('ログに送る手札');
      const scored = opts.map((o) => {
        const c = o.card;
        if (!c) return { uid: o.uid, val: Math.random() };
        const val = (c.power || 0) / 1000 + (c.lv || 0) * 2 + (c.colors || []).length * 1.5 + (c.effectCode ? 2 : 0);
        return { uid: o.uid, val: isDiscard ? -val : val };
      });
      scored.sort((a, b) => b.val - a.val);
      engine.resolvePendingChoice(scored.slice(0, ch.count).map((x) => x.uid));
    },

    // 1ステップ分のCPU行動を実行（同期実行・自己対戦でもそのまま呼べる）
    step(engine, customWeights) {
      const s = engine.state;
      if (!s || s.phase === 'GAME_OVER') return;
      if (s.pendingChoice) {
        if (s.players[s.pendingChoice.playerIndex].isCpu) {
          this.resolveCpuChoice(engine);
        }
        return;
      }
      const pIdx = s.activePlayer;
      const p = s.players[pIdx];
      if (!p.isCpu) return;

      // 無限ループ防止ガード（カスタムカードでの回収ループ対策）
      const turnKey = `${s.turn}_${pIdx}_${s.phase}`;
      if (s._aiLoopKey !== turnKey) {
        s._aiLoopKey = turnKey;
        s._aiLoopCount = 0;
      }
      s._aiLoopCount++;
      if (s._aiLoopCount > 16) {
        engine.nextPhase();
        return;
      }

      const level = this.getLevel(s, pIdx);
      if (level === 'lv1') {
        this.stepLv1(engine, pIdx);
      } else if (level === 'lv2') {
        this.stepLv2(engine, pIdx);
      } else if (level === 'lv3') {
        this.stepLv3(engine, pIdx, customWeights);
      } else if (level === 'lv4') {
        this.stepLv4(engine, pIdx, customWeights);
      } else {
        this.stepLv5(engine, pIdx, customWeights || N.Lv5Meta.getWeights());
      }
    },

    // ===== Lv1（初級）：ランダム要素を混ぜた練習用AI =====
    stepLv1(engine, pIdx) {
      const s = engine.state;
      const p = s.players[pIdx];
      const opp = s.players[1 - pIdx];

      if (s.phase === 'MAIN') {
        // 35%の確率で早めにメインフェイズを終わる
        if (p.field.length >= 2 && Math.random() < 0.35) {
          engine.nextPhase();
          return;
        }
        const candidates = p.hand.filter((c) => {
          if (c.card.type === 'LIVER' && p.field.length >= N.RULES.FIELD_LIMIT) return false;
          return this.canAffordHandOnly(p, c);
        });
        if (candidates.length > 0) {
          const pick = candidates[Math.floor(Math.random() * candidates.length)];
          const costs = this.pickHandCostsSimple(p, pick);
          if (costs && engine.playCard(pIdx, pick.uid, 'hand', costs).ok) return;
        }
        engine.nextPhase();
        return;
      }

      if (s.phase === 'ACTION') {
        const canAttack = p.field.filter((c) => !c.rested && !c.cantAttack);
        const canCall = p.field.filter((c) => !c.rested && !c.cantColorCall);
        if ((canAttack.length === 0 && canCall.length === 0) || (Math.random() < 0.25 && opp.colorLine.length > 0)) {
          engine.nextPhase();
          return;
        }
        // ランダムにアタックまたはカラーコール
        const restedEnemies = opp.field.filter((e) => e.rested);
        if (canAttack.length > 0 && restedEnemies.length > 0 && (canCall.length === 0 || Math.random() < 0.4)) {
          const attacker = canAttack[Math.floor(Math.random() * canAttack.length)];
          const target = restedEnemies[Math.floor(Math.random() * restedEnemies.length)];
          engine.attackLiver(pIdx, attacker.uid, target.uid);
          return;
        }
        if (canCall.length > 0 && opp.colorLine.length > 0) {
          const caller = canCall[Math.floor(Math.random() * canCall.length)];
          const slot = opp.colorLine[Math.floor(Math.random() * opp.colorLine.length)];
          engine.colorCall(pIdx, caller.uid, slot.uid);
          return;
        }
        engine.nextPhase();
        return;
      }

      if (s.phase === 'SET') {
        if (!p.setCard && p.hand.length > 0 && Math.random() < 0.4) {
          engine.setCardFromHand(pIdx, p.hand[0].uid);
          return;
        }
        engine.nextPhase();
      }
    },

    // ===== Lv2（中級）：基本ルールに忠実なスタンダードAI =====
    stepLv2(engine, pIdx) {
      const s = engine.state;
      const p = s.players[pIdx];
      const oppIdx = 1 - pIdx;
      const opp = s.players[oppIdx];

      if (s.phase === 'MAIN') {
        const activatable = [...p.field, p.stage, p.channel]
          .filter(Boolean)
          .find((inst) => !inst.activatedThisTurn && !inst.rested && N.EffectEngine.getEffectsForTiming(inst.card, 'ACTIVATE_MAIN').length > 0);
        if (activatable && engine.activateMainEffect(pIdx, activatable.uid).ok) return;

        if (p.setCard && p.setCard.card.lv === 0 && (p.setCard.card.type !== 'LIVER' || p.field.length < N.RULES.FIELD_LIMIT)) {
          if (engine.playCard(pIdx, p.setCard.uid, 'set', []).ok) return;
        }

        if (!p.stage) {
          const st = p.hand.find((c) => c.card.type === 'STAGE' && this.canAffordHandOnly(p, c));
          if (st) {
            const costs = this.pickHandCostsSimple(p, st);
            if (costs && engine.playCard(pIdx, st.uid, 'hand', costs).ok) return;
          }
        }

        const freeEvent = p.hand.find((c) => c.card.type === 'EVENT' && c.card.lv === 0);
        if (freeEvent && engine.playCard(pIdx, freeEvent.uid, 'hand', []).ok) return;

        if (p.field.length < N.RULES.FIELD_LIMIT) {
          const livers = p.hand
            .filter((c) => c.card.type === 'LIVER' && this.canAffordHandOnly(p, c))
            .sort((a, b) => (p.hand.length <= 3 ? a.card.lv - b.card.lv : b.card.power - a.card.power));
          for (const lv of livers) {
            const costs = this.pickHandCostsSimple(p, lv);
            if (costs && engine.playCard(pIdx, lv.uid, 'hand', costs).ok) return;
          }
        }

        if (p.hand.length >= 4) {
          const paidEv = p.hand.find((c) => c.card.type === 'EVENT' && c.card.lv > 0 && this.canAffordHandOnly(p, c));
          if (paidEv) {
            const costs = this.pickHandCostsSimple(p, paidEv);
            if (costs && engine.playCard(pIdx, paidEv.uid, 'hand', costs).ok) return;
          }
        }

        engine.nextPhase();
        return;
      }

      if (s.phase === 'ACTION') {
        const canCall = p.field.filter((c) => !c.rested && !c.cantColorCall);
        const canAttack = p.field.filter((c) => !c.rested && !c.cantAttack);
        if (canCall.length === 0 && canAttack.length === 0) {
          engine.nextPhase();
          return;
        }
        const knownSlots = opp.colorLine.filter((slot) => slot.faceUp || slot.peekedBy[pIdx]);
        for (const slot of knownSlots) {
          const matcher = canCall.find((l) => this.hasColor(l, slot.color));
          if (matcher) {
            engine.colorCall(pIdx, matcher.uid, slot.uid);
            return;
          }
        }
        const restedEnemies = opp.field
          .filter((e) => e.rested)
          .sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a));
        for (const enemy of restedEnemies) {
          const eP = engine.getEffectivePower(oppIdx, enemy);
          const winners = canAttack
            .filter((l) => engine.getEffectivePower(pIdx, l) > eP)
            .sort((a, b) => engine.getEffectivePower(pIdx, a) - engine.getEffectivePower(pIdx, b));
          if (winners.length > 0) {
            engine.attackLiver(pIdx, winners[0].uid, enemy.uid);
            return;
          }
        }
        const hidden = opp.colorLine.filter((slot) => !slot.faceUp);
        if (hidden.length > 0 && canCall.length > 0) {
          const caller = [...canCall].sort((a, b) => this.getEffectiveColors(b).length - this.getEffectiveColors(a).length)[0];
          engine.colorCall(pIdx, caller.uid, hidden[0].uid);
          return;
        }
        engine.nextPhase();
        return;
      }

      if (s.phase === 'SET') {
        if (!p.setCard && p.hand.length >= 2) {
          const cand = p.hand.find((c) => c.card.lv >= 1) || p.hand[0];
          if (cand) {
            engine.setCardFromHand(pIdx, cand.uid);
            return;
          }
        }
        engine.nextPhase();
      }
    },

    // ===== Lv3（上級）：確率推論・コンボ順・フィールドコスト・5枚補充テク対応AI =====
    stepLv3(engine, pIdx, customWeights) {
      const s = engine.state;
      const p = s.players[pIdx];
      const oppIdx = 1 - pIdx;
      const opp = s.players[oppIdx];
      const remainingColors = this.getRemainingHiddenColors(s, pIdx);
      const knownOppColors = new Set(opp.colorLine.filter((sl) => sl.faceUp || sl.peekedBy[pIdx]).map((sl) => sl.color));

      if (s.phase === 'MAIN') {
        // 1. 情報取得・ドロー系の起動メインを最優先（REST不要を先に）
        const activatables = [...p.field, p.stage, p.channel]
          .filter(Boolean)
          .filter((inst) => {
            if (inst.activatedThisTurn) return false;
            const effs = N.EffectEngine.getEffectsForTiming(inst.card, 'ACTIVATE_MAIN');
            if (effs.length === 0) return false;
            const needsRest = effs.some((e) => e.timingParam === 'REST');
            if (needsRest && inst.rested) return false;
            // SALVAGE_LOG はログが空なら無駄撃ちしない
            if (effs.every((e) => e.action === 'SALVAGE_LOG') && p.log.length === 0) return false;
            return true;
          });
        if (activatables.length > 0 && engine.activateMainEffect(pIdx, activatables[0].uid).ok) return;

        // 2. プレイ可能な候補（手札＆セットエリア）をスコアリングして最良順に実行
        const mainAction = this.pickBestMainMove(engine, pIdx, knownOppColors, remainingColors);
        if (mainAction) {
          const res = engine.playCard(pIdx, mainAction.cardUid, mainAction.source, mainAction.costUids, mainAction.replaceUid);
          if (res.ok) return;
        }

        engine.nextPhase();
        return;
      }

      if (s.phase === 'ACTION') {
        const move = this.pickBestActionMove(engine, pIdx, customWeights);
        if (move) {
          if (move.type === 'COLOR_CALL') {
            engine.colorCall(pIdx, move.callerUid, move.slotUid);
            return;
          }
          if (move.type === 'ATTACK') {
            engine.attackLiver(pIdx, move.attackerUid, move.defenderUid);
            return;
          }
        }
        engine.nextPhase();
        return;
      }

      if (s.phase === 'SET') {
        // 5枚補充テク：次ターン手札が5枚になるならセットエリアへ温存して実質+1ドローを狙う！
        if (p.hand.length > 0 && (!p.setCard || (p.hand.length <= 5 && p.setCard.card.lv === 0))) {
          const bestToSet = this.pickBestSetCard(p, knownOppColors);
          if (bestToSet && (!p.setCard || bestToSet.score > 25)) {
            engine.setCardFromHand(pIdx, bestToSet.card.uid);
            return;
          }
        }
        engine.nextPhase();
      }
    },

    // ===== Lv4（最強）：ビームサーチ＆不完全情報モンテカルロ先読みAI =====
    stepLv4(engine, pIdx, customWeights) {
      const s = engine.state;
      const w = customWeights || this.TUNED_WEIGHTS;

      // セットフェイズは全手札候補を直接1手評価
      if (s.phase === 'SET') {
        const p = s.players[pIdx];
        let bestCardUid = null;
        let bestScore = this.simulateAfterMainAndAction(engine, pIdx, null, w);
        p.hand.forEach((c) => {
          const clone = this.cloneEngine(engine);
          if (clone.setCardFromHand(pIdx, c.uid).ok) {
            const sc = this.evaluateState(clone, pIdx, w);
            if (sc > bestScore) {
              bestScore = sc;
              bestCardUid = c.uid;
            }
          }
        });
        if (bestCardUid) {
          engine.setCardFromHand(pIdx, bestCardUid);
        } else {
          engine.nextPhase();
        }
        return;
      }

      // アクションフェイズ：全合法手（カラーコール・アタック・終了）を期待値シミュレーション比較
      if (s.phase === 'ACTION') {
        const p = s.players[pIdx];
        const opp = s.players[1 - pIdx];
        const canAttack = p.field.filter((c) => !c.rested && !c.cantAttack);
        const canCall = p.field.filter((c) => !c.rested && !c.cantColorCall);
        if (canAttack.length === 0 && canCall.length === 0) {
          engine.nextPhase();
          return;
        }

        const candidates = [];
        // 終了オプション
        candidates.push({ type: 'PASS' });

        // アタック候補
        const restedEnemies = opp.field.filter((e) => e.rested);
        canAttack.forEach((att) => {
          restedEnemies.forEach((def) => {
            candidates.push({ type: 'ATTACK', attackerUid: att.uid, defenderUid: def.uid });
          });
        });

        // カラーコール候補（既知スロットは個別、裏向き未知スロットは代表1枚で確率期待値計算）
        const knownSlots = opp.colorLine.filter((sl) => sl.faceUp || sl.peekedBy[pIdx]);
        const unknownSlots = opp.colorLine.filter((sl) => !sl.faceUp && !sl.peekedBy[pIdx]);
        canCall.forEach((caller) => {
          knownSlots.forEach((sl) => {
            if (this.hasColor(caller, sl.color)) {
              candidates.push({ type: 'COLOR_CALL', callerUid: caller.uid, slotUid: sl.uid, deterministic: true });
            }
          });
          if (unknownSlots.length > 0) {
            candidates.push({ type: 'COLOR_CALL', callerUid: caller.uid, slotUid: unknownSlots[0].uid, deterministic: false });
          }
        });

        let bestMove = { type: 'PASS' };
        let bestVal = -Infinity;

        candidates.forEach((mv) => {
          const val = this.evaluateActionCandidatePIMC(engine, pIdx, mv, w);
          if (val > bestVal) {
            bestVal = val;
            bestMove = mv;
          }
        });

        if (bestMove.type === 'COLOR_CALL') {
          engine.colorCall(pIdx, bestMove.callerUid, bestMove.slotUid);
          return;
        }
        if (bestMove.type === 'ATTACK') {
          engine.attackLiver(pIdx, bestMove.attackerUid, bestMove.defenderUid);
          return;
        }
        engine.nextPhase();
        return;
      }

      // メインフェイズ：上位候補（起動・各カードプレイ・メイン終了）を先読みロールアウトして最善選択
      if (s.phase === 'MAIN') {
        const p = s.players[pIdx];
        const opp = s.players[1 - pIdx];
        const remainingColors = this.getRemainingHiddenColors(s, pIdx);
        const knownOppColors = new Set(opp.colorLine.filter((sl) => sl.faceUp || sl.peekedBy[pIdx]).map((sl) => sl.color));

        const moves = [{ type: 'PASS' }];

        // 起動メイン候補
        [...p.field, p.stage, p.channel].filter(Boolean).forEach((inst) => {
          if (inst.activatedThisTurn) return;
          const effs = N.EffectEngine.getEffectsForTiming(inst.card, 'ACTIVATE_MAIN');
          if (effs.length === 0) return;
          if (effs.some((e) => e.timingParam === 'REST') && inst.rested) return;
          if (effs.every((e) => e.action === 'SALVAGE_LOG') && p.log.length === 0) return;
          moves.push({ type: 'ACTIVATE', uid: inst.uid });
        });

        // 手札・セットのプレイ候補（同じカードIDの重複を省いて高速化）
        const seenIds = new Set();
        const playablePool = [
          ...(p.setCard ? [{ inst: p.setCard, source: 'set' }] : []),
          ...p.hand.map((inst) => ({ inst, source: 'hand' }))
        ];

        playablePool.forEach(({ inst, source }) => {
          const key = `${source}:${inst.card.id}`;
          if (seenIds.has(key)) return;
          seenIds.add(key);

          const plan = this.buildSmartCostPlan(engine, pIdx, inst, source, knownOppColors, remainingColors);
          if (plan) {
            moves.push({
              type: 'PLAY',
              cardUid: inst.uid,
              source,
              costUids: plan.costUids,
              replaceUid: plan.replaceUid
            });
          }
        });

        let bestMove = { type: 'PASS' };
        let bestVal = -Infinity;

        // 最大10候補を先読み評価（各候補適用後、Lv3ロールアウトでターン終了まで進めた期待盤面を評価）
        const limitedMoves = moves.slice(0, 12);
        limitedMoves.forEach((mv) => {
          const val = this.simulateAfterMainAndAction(engine, pIdx, mv, w);
          if (val > bestVal) {
            bestVal = val;
            bestMove = mv;
          }
        });

        if (bestMove.type === 'ACTIVATE') {
          if (engine.activateMainEffect(pIdx, bestMove.uid).ok) return;
        } else if (bestMove.type === 'PLAY') {
          if (engine.playCard(pIdx, bestMove.cardUid, bestMove.source, bestMove.costUids, bestMove.replaceUid).ok) return;
        }
        engine.nextPhase();
      }
    },

    // ===== Lv5（極・最強更新AI）：5大普遍セオリー統合＋学習ウェイト＋深掘りPIMC先読み =====
    stepLv5(engine, pIdx, customWeights) {
      const s = engine.state;
      const w = customWeights || N.Lv5Meta.getWeights();

      // セットフェイズ：5枚補充テクを最大化する最善セット選択（先読み評価）
      if (s.phase === 'SET') {
        const p = s.players[pIdx];
        let bestCardUid = null;
        let bestScore = this.simulateLv5Rollout(engine, pIdx, { type: 'PASS' }, w);
        p.hand.forEach((c) => {
          const clone = this.cloneEngine(engine);
          if (clone.setCardFromHand(pIdx, c.uid).ok) {
            const sc = this.evaluateState(clone, pIdx, w);
            if (sc > bestScore) {
              bestScore = sc;
              bestCardUid = c.uid;
            }
          }
        });
        if (bestCardUid) engine.setCardFromHand(pIdx, bestCardUid);
        else engine.nextPhase();
        return;
      }

      // アクションフェイズ：無駄な自爆アタック除外＋虹4枚スイッチ戦略ロールアウトPIMC探索
      if (s.phase === 'ACTION') {
        const p = s.players[pIdx];
        const oppIdx = 1 - pIdx;
        const opp = s.players[oppIdx];
        const canAttack = p.field.filter((c) => !c.rested && !c.cantAttack);
        const canCall = p.field.filter((c) => !c.rested && !c.cantColorCall);
        if (canAttack.length === 0 && canCall.length === 0) {
          engine.nextPhase();
          return;
        }

        const candidates = [];
        // 有利アタックまたは価値ある相打ちのみ候補化（無駄自爆を除外）
        const restedEnemies = opp.field.filter((e) => e.rested);
        canAttack.forEach((att) => {
          const myP = this.getAttackingPower(engine, pIdx, att);
          restedEnemies.forEach((def) => {
            const eP = engine.getEffectivePower(oppIdx, def);
            if (myP > eP || (myP === eP && def.card.lv >= att.card.lv + 1)) {
              candidates.push({ type: 'ATTACK', attackerUid: att.uid, defenderUid: def.uid });
            }
          });
        });

        // カラーコール候補（既知スロット個別＋裏向き未知スロットは全行動権消費を前提に評価）
        const knownSlots = opp.colorLine.filter((sl) => sl.faceUp || sl.peekedBy[pIdx]);
        const unknownSlots = opp.colorLine.filter((sl) => !sl.faceUp && !sl.peekedBy[pIdx]);
        canCall.forEach((caller) => {
          knownSlots.forEach((sl) => {
            if (this.hasColor(caller, sl.color)) {
              candidates.push({ type: 'COLOR_CALL', callerUid: caller.uid, slotUid: sl.uid, deterministic: true });
            }
          });
          if (unknownSlots.length > 0) {
            candidates.push({ type: 'COLOR_CALL', callerUid: caller.uid, slotUid: unknownSlots[0].uid, deterministic: false });
          }
        });

        // 実験④（0%でも積極めくり 68.3%）：行動できるなら基本PASSせず行動を使い切る
        if (candidates.length === 0) {
          engine.nextPhase();
          return;
        }

        let bestMove = candidates[0];
        let bestVal = -Infinity;
        candidates.forEach((mv) => {
          const val = this.evaluateActionLv5PIMC(engine, pIdx, mv, w);
          if (val > bestVal) {
            bestVal = val;
            bestMove = mv;
          }
        });

        if (bestMove.type === 'COLOR_CALL') {
          engine.colorCall(pIdx, bestMove.callerUid, bestMove.slotUid);
          return;
        }
        if (bestMove.type === 'ATTACK') {
          engine.attackLiver(pIdx, bestMove.attackerUid, bestMove.defenderUid);
          return;
        }
        engine.nextPhase();
        return;
      }

      // メインフェイズ：大型多色連打＆5枚補充最適化を反映した候補をLv5ロールアウトで全比較
      if (s.phase === 'MAIN') {
        const p = s.players[pIdx];
        const opp = s.players[1 - pIdx];
        const remainingColors = this.getRemainingHiddenColors(s, pIdx);
        const knownOppColors = new Set(opp.colorLine.filter((sl) => sl.faceUp || sl.peekedBy[pIdx]).map((sl) => sl.color));

        const moves = [{ type: 'PASS' }];

        // 起動メイン候補
        [...p.field, p.stage, p.channel].filter(Boolean).forEach((inst) => {
          if (inst.activatedThisTurn) return;
          const effs = N.EffectEngine.getEffectsForTiming(inst.card, 'ACTIVATE_MAIN');
          if (effs.length === 0) return;
          if (effs.some((e) => e.timingParam === 'REST') && inst.rested) return;
          if (effs.every((e) => e.action === 'SALVAGE_LOG') && p.log.length === 0) return;
          moves.push({ type: 'ACTIVATE', uid: inst.uid });
        });

        // 手札・セットのプレイ候補（大型多色優先で上位ソート）
        const seenIds = new Set();
        const playablePool = [
          ...(p.setCard ? [{ inst: p.setCard, source: 'set' }] : []),
          ...p.hand.map((inst) => ({ inst, source: 'hand' }))
        ].sort((a, b) => (b.inst.card.lv || 0) - (a.inst.card.lv || 0) || (b.inst.card.colors || []).length - (a.inst.card.colors || []).length);

        playablePool.forEach(({ inst, source }) => {
          const key = `${source}:${inst.card.id}`;
          if (seenIds.has(key)) return;
          seenIds.add(key);
          const plan = this.buildSmartCostPlan(engine, pIdx, inst, source, knownOppColors, remainingColors);
          if (plan) {
            moves.push({
              type: 'PLAY',
              cardUid: inst.uid,
              source,
              costUids: plan.costUids,
              replaceUid: plan.replaceUid
            });
          }
        });

        let bestMove = { type: 'PASS' };
        let bestVal = -Infinity;
        moves.slice(0, 14).forEach((mv) => {
          const val = this.simulateLv5Rollout(engine, pIdx, mv, w);
          if (val > bestVal) {
            bestVal = val;
            bestMove = mv;
          }
        });

        if (bestMove.type === 'ACTIVATE') {
          if (engine.activateMainEffect(pIdx, bestMove.uid).ok) return;
        } else if (bestMove.type === 'PLAY') {
          if (engine.playCard(pIdx, bestMove.cardUid, bestMove.source, bestMove.costUids, bestMove.replaceUid).ok) return;
        }
        engine.nextPhase();
      }
    },

    // Lv5 高速ロールアウト用1ステップ（5大普遍セオリー：大型多色優先＋虹4枚スイッチ＋積極めくり）
    stepLv5Fast(engine, pIdx, w) {
      const s = engine.state;
      const p = s.players[pIdx];
      const opp = s.players[1 - pIdx];
      const remainingColors = this.getRemainingHiddenColors(s, pIdx);
      const knownOppColors = new Set(opp.colorLine.filter((sl) => sl.faceUp || sl.peekedBy[pIdx]).map((sl) => sl.color));

      if (s.phase === 'MAIN') {
        const isBigCarnival = (c) => c && c.card && c.card.type === 'LIVER' && c.card.lv >= 4 && (c.card.tags || []).includes('#カーニバル');
        const hasIgo = p.hand.some((c) => c.card.id === 'NJ-BP01-088');
        const activatables = [...p.field, p.stage, p.channel]
          .filter(Boolean)
          .filter((inst) => {
            if (inst.activatedThisTurn) return false;
            const effs = N.EffectEngine.getEffectsForTiming(inst.card, 'ACTIVATE_MAIN');
            if (effs.length === 0) return false;
            if (effs.some((e) => e.timingParam === 'REST') && inst.rested) return false;
            if (effs.every((e) => e.action === 'SALVAGE_LOG') && p.log.length === 0) return false;
            // リゼCHのセット交換：既にセットにLv4-5リゼがあり手札に皇女の威光があるならどかさない
            if (effs.some((e) => e.action === 'SWAP_SET_HAND')) {
              if (!p.setCard || p.hand.length === 0) return false;
              if (isBigCarnival(p.setCard) && hasIgo) return false;
              if (!p.hand.some(isBigCarnival) && p.setCard.card.lv >= 4) return false;
            }
            return true;
          });
        if (activatables.length > 0 && engine.activateMainEffect(pIdx, activatables[0].uid).ok) return;

        const mv = this.pickBestMainMoveLv5(engine, pIdx, knownOppColors, remainingColors, w);
        if (mv && engine.playCard(pIdx, mv.cardUid, mv.source, mv.costUids, mv.replaceUid).ok) return;
        engine.nextPhase();
        return;
      }

      if (s.phase === 'ACTION') {
        const mv = this.pickBestActionMoveLv5(engine, pIdx, w);
        if (mv) {
          if (mv.type === 'COLOR_CALL') engine.colorCall(pIdx, mv.callerUid, mv.slotUid);
          else if (mv.type === 'ATTACK') engine.attackLiver(pIdx, mv.attackerUid, mv.defenderUid);
          return;
        }
        engine.nextPhase();
        return;
      }

      if (s.phase === 'SET') {
        if (p.hand.length > 0 && (!p.setCard || (p.hand.length <= 5 && p.setCard.card.lv === 0))) {
          const bestToSet = this.pickBestSetCard(p, knownOppColors);
          if (bestToSet && (!p.setCard || bestToSet.score > 20)) {
            engine.setCardFromHand(pIdx, bestToSet.card.uid);
            return;
          }
        }
        engine.nextPhase();
      }
    },

    // Lv5メイン展開選択（24次元戦略パラメータ対応・大型多色連打＆劣勢時全体除去『怒りの台パン』判断）
    pickBestMainMoveLv5(engine, pIdx, knownOppColors, remainingColors, customW) {
      const w = customW || N.Lv5Meta.getWeights();
      const s = engine.state;
      const p = s.players[pIdx];
      const oppIdx = 1 - pIdx;
      const opp = s.players[oppIdx];
      const myTotalP = p.field.reduce((acc, c) => acc + engine.getEffectivePower(pIdx, c), 0);
      const oppTotalP = opp.field.reduce((acc, c) => acc + engine.getEffectivePower(oppIdx, c), 0);

      const pool = [
        ...(p.setCard ? [{ inst: p.setCard, source: 'set' }] : []),
        ...p.hand.map((inst) => ({ inst, source: 'hand' }))
      ];
      let best = null;
      let bestPriority = 0;
      pool.forEach(({ inst, source }) => {
        const c = inst.card;
        const plan = this.buildSmartCostPlan(engine, pIdx, inst, source, knownOppColors, remainingColors);
        if (!plan) return;
        let prio = 0;
        const effs = N.parseEffectCode(c.effectCode || '');
        if (c.type === 'LIVER') {
          const colCount = (c.colors || []).length;
          prio =
            55 +
            c.lv * (w.lvWeight !== undefined ? w.lvWeight : 16) +
            colCount * (w.colorCountWeight !== undefined ? w.colorCountWeight : 16) +
            (c.power || 0) * (w.powerDeployWeight !== undefined ? w.powerDeployWeight : 0.0029);
          if (p.field.length < N.RULES.FIELD_LIMIT) prio += w.boardFillBonus !== undefined ? w.boardFillBonus : 28;
          if ((c.colors || []).some((col) => knownOppColors.has(col))) prio += w.knownColorDeployBonus !== undefined ? w.knownColorDeployBonus : 46;
          if (effs.some((e) => e.timing === 'ON_PLAY' && (e.action === 'REVEAL_OPP_COLOR' || e.action === 'DRAW' || e.action === 'SP_CALL'))) prio += 32;
          if (effs.some((e) => e.timing === 'INTERRUPT_ATTACK' || e.timing === 'INTERRUPT_COLOR_CALL' || e.action === 'BLOCKER')) prio += 24;
          if (plan.fieldCostPower > 0) prio -= plan.fieldCostPower / 140;
          if (plan.replaceUid) {
            const rep = p.field.find((f) => f.uid === plan.replaceUid);
            if (rep && c.power <= engine.getEffectivePower(pIdx, rep) + 1200) prio -= 85;
          }
        } else if (c.type === 'STAGE') {
          prio = p.stage ? -60 : 72 - c.lv * 10;
        } else if (c.type === 'EVENT') {
          const evPen = w.eventCostPenalty !== undefined ? w.eventCostPenalty : 24;
          prio = 62 - c.lv * evPen;
          const isWipe = effs.some((e) => e.action === 'DESTROY_ALL_LIVERS');
          const isOppWipe = effs.some((e) => e.action === 'DESTROY_ALL_ENEMIES' || (e.action === 'SEND_ENEMY_TO_LOG' && parseInt(e.args[1], 10) >= 2));
          if (effs.some((e) => e.action === 'DEPLOY_FROM_SET')) {
            // 皇女の威光：セットエリアにLv4〜5の#カーニバルがいれば超優先で2コスト踏み倒し！不在なら空撃ち禁止
            const sc = p.setCard && p.setCard.card;
            const hitSet = sc && sc.type === 'LIVER' && sc.lv <= 5 && (sc.tags || []).includes('#カーニバル') && p.field.length < N.RULES.FIELD_LIMIT;
            if (hitSet) prio = 185 + sc.lv * 18;
            else prio = -200;
          } else if (c.id === 'NJ-BP01-086') {
            // 一休み：卯月コウ/魔界ノりりむ不在時は空撃ち禁止、既にLv4-5リゼがセット済みなら温存
            const hasKouRirimu = p.field.some((f) => f.card.name.includes('卯月コウ') || f.card.name.includes('魔界ノりりむ'));
            const setIsBig = p.setCard && p.setCard.card.lv >= 4 && (p.setCard.card.tags || []).includes('#カーニバル');
            if (!hasKouRirimu || setIsBig) prio = -200;
            else prio = 96;
          } else if (c.id === 'NJ-BP01-028') {
            // 月夜にかかる魔法：ログ20枚以上＋対象あり＆空きありなら高優先で2体蘇生！条件未達なら空撃ち禁止
            const hasTarget = p.log.some((l) => l.card.type === 'LIVER' && l.card.lv <= 4 && (l.card.name.includes('でびでび・でびる') || l.card.name.includes('鷹宮リオン')));
            if (p.log.length >= 20 && hasTarget && p.field.length < N.RULES.FIELD_LIMIT) prio = 165;
            else prio = -200;
          } else if (isWipe) {
            const wipeDiff = w.boardWipeDiff !== undefined ? w.boardWipeDiff : 2;
            const behindBoard = opp.field.length >= p.field.length + wipeDiff || (opp.field.length >= 2 && oppTotalP >= myTotalP + 8000);
            if (behindBoard) prio += w.boardWipeBonus !== undefined ? w.boardWipeBonus : 175;
            else prio -= 140;
          } else if (isOppWipe) {
            if (opp.field.length >= 2) prio += (w.boardWipeBonus !== undefined ? w.boardWipeBonus : 175) + 30;
            else prio -= 90;
          } else {
            if (effs.some((e) => e.action === 'REVEAL_OPP_COLOR' || e.action === 'DRAW' || e.action === 'PEEK_TOP_DEPLOY')) prio += 36;
            if (effs.some((e) => e.action === 'SEND_ENEMY_TO_SET')) {
              prio += opp.field.length > 0 ? (opp.setCard ? 78 : 42) : -70;
            } else if (effs.some((e) => e.action === 'DEBUFF_ENEMY_KILL' || e.action === 'SEND_ENEMY_LV_TO_LOG' || e.action === 'SEND_ENEMY_TO_LOG' || e.action === 'BOUNCE_ENEMY_LV')) {
              prio += opp.field.length > 0 ? 48 : -70;
            } else if (effs.some((e) => e.action.includes('ENEMY')) && opp.field.length === 0) {
              prio -= 60;
            }
          }
        }
        if (source === 'set') prio += 16;
        if (prio > bestPriority) {
          bestPriority = prio;
          best = { cardUid: inst.uid, source, costUids: plan.costUids, replaceUid: plan.replaceUid };
        }
      });
      return best;
    },

    // Lv5アクション選択（実験①＆④反映：虹枚数閾値スイッチ戦略＋SPコール優先＋0%でも積極めくり）
    pickBestActionMoveLv5(engine, pIdx, customW) {
      const w = customW || N.Lv5Meta.getWeights();
      const switchTh = w.switchRainbowThreshold !== undefined ? Math.round(w.switchRainbowThreshold) : 4;
      const s = engine.state;
      const p = s.players[pIdx];
      const oppIdx = 1 - pIdx;
      const opp = s.players[oppIdx];
      const canCall = p.field.filter((c) => !c.rested && !c.cantColorCall);
      const canAttack = p.field.filter((c) => !c.rested && !c.cantAttack);
      if (canCall.length === 0 && canAttack.length === 0) return null;

      const remainingColors = this.getRemainingHiddenColors(s, pIdx);
      const trigColors = this.getOpponentTriggerColors(opp);
      const knownSlots = opp.colorLine.filter((sl) => sl.faceUp || sl.peekedBy[pIdx]);
      const hiddenSlots = opp.colorLine.filter((sl) => !sl.faceUp && !sl.peekedBy[pIdx]);
      const restedEnemies = opp.field
        .filter((e) => e.rested)
        .sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a));

      const findKnownCall = () => {
        const sortedKnown = [...knownSlots].sort((a, b) => {
          const aTrig = !a.faceUp && trigColors.has(a.color) ? 1 : 0;
          const bTrig = !b.faceUp && trigColors.has(b.color) ? 1 : 0;
          return aTrig - bTrig;
        });
        for (const slot of sortedKnown) {
          const matchers = canCall
            .filter((l) => this.hasColor(l, slot.color))
            .sort((a, b) => this.getEffectiveColors(a).length - this.getEffectiveColors(b).length || engine.getEffectivePower(pIdx, a) - engine.getEffectivePower(pIdx, b));
          if (matchers.length > 0) return { type: 'COLOR_CALL', callerUid: matchers[0].uid, slotUid: slot.uid };
        }
        return null;
      };

      const findAttack = (spOnly = false) => {
        for (const enemy of restedEnemies) {
          const eP = engine.getEffectivePower(oppIdx, enemy);
          const winners = canAttack
            .filter((l) => {
              if (spOnly && !(l.card.effectCode || '').includes('SP_CALL')) return false;
              return this.getAttackingPower(engine, pIdx, l) > eP;
            })
            .sort((a, b) => this.getAttackingPower(engine, pIdx, a) - this.getAttackingPower(engine, pIdx, b));
          if (winners.length > 0) return { type: 'ATTACK', attackerUid: winners[0].uid, defenderUid: enemy.uid };
          if (!spOnly && enemy.card.lv >= 2) {
            const trader = canAttack.find((l) => l.card.lv === 0 && this.getAttackingPower(engine, pIdx, l) === eP);
            if (trader) return { type: 'ATTACK', attackerUid: trader.uid, defenderUid: enemy.uid };
          }
        }
        return null;
      };

      const findHiddenCall = () => {
        if (hiddenSlots.length === 0 || canCall.length === 0) return null;
        const ranked = canCall
          .map((l) => ({
            inst: l,
            prob: this.calcHitProbability(this.getEffectiveColors(l), remainingColors),
            power: engine.getEffectivePower(pIdx, l)
          }))
          .sort((a, b) => b.prob - a.prob || a.power - b.power);
        return { type: 'COLOR_CALL', callerUid: ranked[0].inst.uid, slotUid: hiddenSlots[0].uid };
      };

      // 確定リーサル（残り1色＆既知一致あり）なら即勝利最優先！
      if (opp.rainbowArea.length >= 6) {
        const lethalCall = findKnownCall();
        if (lethalCall) return lethalCall;
      }

      // バトル勝利時SPコール持ちが有利に殴れるなら最優先（撃破＋ブロッカー貫通SPコール！）
      const spAttack = findAttack(true);
      if (spAttack) return spAttack;

      // 学習済み虹閾値で「序盤盤面除去優先 → 終盤色優先」へ自動スイッチ！
      if (opp.rainbowArea.length < switchTh) {
        return findAttack(false) || findKnownCall() || findHiddenCall();
      }
      return findKnownCall() || findHiddenCall() || findAttack(false);
    },

    evaluateActionLv5PIMC(engine, pIdx, move, w) {
      const s = engine.state;
      const opp = s.players[1 - pIdx];
      const switchTh = w.switchRainbowThreshold !== undefined ? Math.round(w.switchRainbowThreshold) : 4;
      const remaining = this.getRemainingHiddenColors(s, pIdx);
      const sampleCount = move.type === 'COLOR_CALL' && !move.deterministic ? Math.min(remaining.length || 1, 7) : 1;
      let total = 0;

      for (let k = 0; k < sampleCount; k++) {
        const sim = this.cloneEngine(engine);
        sim.state.players[0].isCpu = true;
        sim.state.players[1].isCpu = true;
        sim.state.players[pIdx].cpuLevel = 'lv5';

        if (move.type === 'COLOR_CALL' && !move.deterministic && remaining.length > 0) {
          const simOpp = sim.state.players[1 - pIdx];
          const targetSlot = simOpp.colorLine.find((sl) => sl.uid === move.slotUid);
          if (targetSlot) targetSlot.color = remaining[k % remaining.length];
        }

        if (move.type === 'ATTACK') sim.attackLiver(pIdx, move.attackerUid, move.defenderUid);
        else if (move.type === 'COLOR_CALL') sim.colorCall(pIdx, move.callerUid, move.slotUid);

        let guard = 0;
        while (sim.state.phase !== 'GAME_OVER' && sim.state.activePlayer === pIdx && sim.state.phase === 'ACTION' && guard < 12) {
          if (sim.state.pendingChoice) this.resolveCpuChoice(sim);
          else this.stepLv5Fast(sim, pIdx, w);
          guard++;
        }
        let val = this.evaluateState(sim, pIdx, w);
        if (opp.rainbowArea.length < switchTh && move.type === 'ATTACK') val += w.earlyAttackBonus !== undefined ? w.earlyAttackBonus : 24;
        if (opp.rainbowArea.length >= switchTh && move.type === 'COLOR_CALL') val += w.lateColorBonus !== undefined ? w.lateColorBonus : 22;
        total += val;
      }

      if (move.type === 'COLOR_CALL' && !move.deterministic) {
        const trigColors = this.getOpponentTriggerColors(opp);
        const trigRatio = remaining.length > 0 ? remaining.filter((c) => trigColors.has(c)).length / remaining.length : 0;
        total += trigRatio * w.triggerRiskPenalty * sampleCount;
      }
      return total / sampleCount;
    },

    simulateLv5Rollout(engine, pIdx, move, w) {
      const sim = this.cloneEngine(engine);
      sim.state.players[0].isCpu = true;
      sim.state.players[1].isCpu = true;
      sim.state.players[pIdx].cpuLevel = 'lv5';

      if (move) {
        if (move.type === 'PASS') sim.nextPhase();
        else if (move.type === 'ACTIVATE') {
          if (!sim.activateMainEffect(pIdx, move.uid).ok) return -999999;
        } else if (move.type === 'PLAY') {
          if (!sim.playCard(pIdx, move.cardUid, move.source, move.costUids, move.replaceUid).ok) return -999999;
        }
      }

      const startTurn = sim.state.turn;
      let guard = 0;
      while (sim.state.phase !== 'GAME_OVER' && sim.state.turn === startTurn && sim.state.activePlayer === pIdx && guard < 20) {
        if (sim.state.pendingChoice) this.resolveCpuChoice(sim);
        else this.stepLv5Fast(sim, pIdx, w);
        guard++;
      }
      return this.evaluateState(sim, pIdx, w);
    },

    // 先読み用：軽量クローンエンジン作成
    cloneEngine(engine) {
      const clone = new N.GameEngine();
      clone.loadSerializedState(engine.serializeState());
      clone.onUpdate = null;
      return clone;
    },

    // 不完全情報サンプリング（PIMC）：裏向きカラーの色を未知候補から割り当てて期待値評価
    evaluateActionCandidatePIMC(engine, pIdx, move, w) {
      const s = engine.state;
      const opp = s.players[1 - pIdx];
      const remaining = this.getRemainingHiddenColors(s, pIdx);
      const sampleCount = move.type === 'COLOR_CALL' && !move.deterministic ? Math.min(remaining.length || 1, 5) : 1;
      let total = 0;

      for (let k = 0; k < sampleCount; k++) {
        const sim = this.cloneEngine(engine);
        sim.state.players[0].isCpu = true;
        sim.state.players[1].isCpu = true;
        sim.state.players[pIdx].cpuLevel = 'lv3';

        // 裏向き未知スロットに候補色を仮配置（Determinization）
        if (move.type === 'COLOR_CALL' && !move.deterministic && remaining.length > 0) {
          const simOpp = sim.state.players[1 - pIdx];
          const targetSlot = simOpp.colorLine.find((sl) => sl.uid === move.slotUid);
          if (targetSlot) {
            targetSlot.color = remaining[k % remaining.length];
          }
        }

        if (move.type === 'PASS') {
          sim.nextPhase();
        } else if (move.type === 'ATTACK') {
          sim.attackLiver(pIdx, move.attackerUid, move.defenderUid);
        } else if (move.type === 'COLOR_CALL') {
          sim.colorCall(pIdx, move.callerUid, move.slotUid);
        }

        // 残りのアクションフェイズをLv3でロールアウトしてターン終了時評価
        let guard = 0;
        while (sim.state.phase !== 'GAME_OVER' && sim.state.activePlayer === pIdx && sim.state.phase === 'ACTION' && guard < 10) {
          this.stepLv3(sim, pIdx, w);
          guard++;
        }
        total += this.evaluateState(sim, pIdx, w);
      }

      // トリガー色リスクの微調整
      if (move.type === 'COLOR_CALL' && !move.deterministic) {
        const trigColors = this.getOpponentTriggerColors(opp);
        const trigRatio = remaining.length > 0 ? remaining.filter((c) => trigColors.has(c)).length / remaining.length : 0;
        total += trigRatio * w.triggerRiskPenalty * sampleCount;
      }

      return total / sampleCount;
    },

    // メインフェイズの1手を適用し、そのまま自ターン終了までロールアウトして盤面評価
    simulateAfterMainAndAction(engine, pIdx, move, w) {
      const sim = this.cloneEngine(engine);
      sim.state.players[0].isCpu = true;
      sim.state.players[1].isCpu = true;
      sim.state.players[pIdx].cpuLevel = 'lv3';

      if (move) {
        if (move.type === 'PASS') {
          sim.nextPhase();
        } else if (move.type === 'ACTIVATE') {
          if (!sim.activateMainEffect(pIdx, move.uid).ok) return -999999;
        } else if (move.type === 'PLAY') {
          if (!sim.playCard(pIdx, move.cardUid, move.source, move.costUids, move.replaceUid).ok) return -999999;
        }
      }

      // 選択待ちがあれば即時解決
      if (sim.state.pendingChoice) {
        this.resolveCpuChoice(sim);
      }

      // 同じターンの残りをLv3思考で展開〜アクション〜セットまでロールアウト
      const startTurn = sim.state.turn;
      let guard = 0;
      while (sim.state.phase !== 'GAME_OVER' && sim.state.turn === startTurn && sim.state.activePlayer === pIdx && guard < 18) {
        if (sim.state.pendingChoice) {
          this.resolveCpuChoice(sim);
        } else {
          this.stepLv3(sim, pIdx, w);
        }
        guard++;
      }

      return this.evaluateState(sim, pIdx, w);
    },

    // ===== Lv3 補助ロジック =====
    pickBestMainMove(engine, pIdx, knownOppColors, remainingColors) {
      const s = engine.state;
      const p = s.players[pIdx];
      const opp = s.players[1 - pIdx];
      const pool = [
        ...(p.setCard ? [{ inst: p.setCard, source: 'set' }] : []),
        ...p.hand.map((inst) => ({ inst, source: 'hand' }))
      ];

      let best = null;
      let bestPriority = 0;

      pool.forEach(({ inst, source }) => {
        const c = inst.card;
        const plan = this.buildSmartCostPlan(engine, pIdx, inst, source, knownOppColors, remainingColors);
        if (!plan) return;

        let prio = 0;
        const effs = N.parseEffectCode(c.effectCode || '');

        // イベントの優先度（Lv0ドロー・カラー確認を最優先、有料イベントは盤面が整ってから）
        if (c.type === 'EVENT') {
          if (effs.some((e) => e.action === 'DRAW' || e.action === 'PEEK_TOP' || e.action === 'SEARCH_TAG')) prio += 86;
          if (effs.some((e) => e.action === 'PEEK_COLOR')) prio += opp.colorLine.some((sl) => !sl.faceUp && !sl.peekedBy[pIdx]) ? 82 : -20;
          if (effs.some((e) => e.action === 'REST_ENEMY')) prio += opp.field.some((e) => !e.rested) && p.field.length > 0 ? 58 : -15;
          if (effs.some((e) => e.action === 'DEBUFF_ENEMY' || e.action === 'SEND_ENEMY_TO_LOG' || e.action === 'BOUNCE_ENEMY')) {
            prio += opp.field.length > 0 ? 54 : -25;
          }
          if (effs.some((e) => e.action === 'SALVAGE_LOG')) prio += p.log.length >= 2 && p.hand.length <= 3 ? 42 : -25;
          if (effs.some((e) => e.action === 'DEPLOY_FROM_LOG')) {
            prio += p.log.some((l) => l.card.type === 'LIVER') && p.field.length < N.RULES.FIELD_LIMIT ? 76 : -25;
          }
          prio -= c.lv * 30;
        } else if (c.type === 'STAGE') {
          // 盤面にライバーが2体以上いるか、手札に余裕がある時に展開
          prio = p.stage ? -60 : (p.field.length >= 2 || p.hand.length >= 5 ? 66 : 36) - c.lv * 12;
        } else if (c.type === 'LIVER') {
          // フィールドの頭数（毎ターンの行動回数）を増やすため、空きがある間はライバー展開を高優先
          const boardFillBonus = p.field.length < N.RULES.FIELD_LIMIT ? 32 : 0;
          prio = 48 + boardFillBonus + c.power / 300 + (c.colors || []).length * 10 - c.lv * 10;
          // 既知の相手カラーに一致する色を持つライバーは最優先！
          if ((c.colors || []).some((col) => knownOppColors.has(col))) prio += 42;
          // 情報取得・除去の登場時効果持ちを高評価
          if (effs.some((e) => e.timing === 'ON_PLAY' && (e.action === 'PEEK_COLOR' || e.action === 'PEEK_TOP' || e.action === 'DRAW'))) {
            prio += 28;
          }
          if (effs.some((e) => e.timing === 'ON_PLAY' && (e.action === 'SEND_ENEMY_TO_LOG' || e.action === 'BOUNCE_ENEMY' || e.action === 'REST_ENEMY')) && opp.field.length > 0) {
            prio += 32;
          }
          if (plan.fieldCostPower > 0) {
            prio -= plan.fieldCostPower / 150;
          }
          if (plan.replaceUid) {
            const rep = p.field.find((f) => f.uid === plan.replaceUid);
            const repPower = rep ? engine.getEffectivePower(pIdx, rep) : 9999;
            if (c.power <= repPower + 1500) prio -= 70;
          }
        }

        // セットエリアからのプレイは手札消費を抑えられるので加点
        if (source === 'set') prio += 14;

        if (prio > bestPriority) {
          bestPriority = prio;
          best = { cardUid: inst.uid, source, costUids: plan.costUids, replaceUid: plan.replaceUid };
        }
      });

      return best;
    },

    // スマートコスト選択（手札優先＋フィールドが満杯に近い時は弱い/不要なライバーをコストに切る）
    buildSmartCostPlan(engine, pIdx, inst, source, knownOppColors, remainingColors) {
      const p = engine.state.players[pIdx];
      const lv = inst.card.lv || 0;

      // コスト候補に「切りやすさスコア（高いほどコストに切りやすい）」を付与
      const setIsBigCarnival = p.setCard && p.setCard.card.type === 'LIVER' && p.setCard.card.lv >= 4 && (p.setCard.card.tags || []).includes('#カーニバル');
      const handCands = p.hand
        .filter((c) => c.uid !== inst.uid)
        .map((c) => {
          let discardEase = 50 - c.card.power / 250 - (c.card.colors || []).length * 4;
          if (c.card.type === 'STAGE' && p.stage) discardEase += 40; // 2枚目ステージは切りやすい
          if (c.card.lv >= 2 && p.hand.length <= 3) discardEase += 15;
          if ((c.card.colors || []).some((col) => knownOppColors.has(col))) discardEase -= 20;
          if (c.card.id === 'NJ-BP01-088' && setIsBigCarnival) discardEase -= 70; // 発動直前の皇女の威光を保護
          return { uid: c.uid, fromField: false, power: 0, ease: discardEase };
        });

      const fieldCands = p.field.map((c) => {
        const effP = engine.getEffectivePower(pIdx, c);
        let discardEase = 15 - effP / 200;
        if (c.rested) discardEase += 24; // 行動済みはコストに切りやすい
        if (p.field.length >= N.RULES.FIELD_LIMIT) discardEase += 25; // 5枚満杯なら場から切ると入れ替え不要
        if ((c.card.colors || []).some((col) => knownOppColors.has(col)) && !c.rested) discardEase -= 35;
        return { uid: c.uid, fromField: true, power: effP, ease: discardEase };
      });

      // 盤面の頭数（行動回数）を維持するため、フィールドからコストに切るのは5枚満杯で上位カードを出す時、または2枚分イベントコスト持ちを使う時
      const allowFieldCost =
        (inst.card.type === 'LIVER' && inst.card.lv >= 1 && p.field.length >= N.RULES.FIELD_LIMIT) ||
        (inst.card.type === 'EVENT' && p.field.some((c) => engine.getCostValueForCard(pIdx, inst, c.uid) >= 2));
      const allCands = [...handCands, ...(allowFieldCost ? fieldCands : [])].sort((a, b) => b.ease - a.ease);
      const picked = [];
      let paidValue = 0;
      for (const cand of allCands) {
        if (paidValue >= lv) break;
        const val = engine.getCostValueForCard(pIdx, inst, cand.uid);
        if (paidValue + val <= lv || (val >= 2 && paidValue + 1 < lv)) {
          picked.push(cand);
          paidValue += val;
        }
      }
      if (paidValue < lv) return null;
      const costUids = picked.map((x) => x.uid);
      const fieldCostCount = picked.filter((x) => x.fromField).length;
      const fieldCostPower = picked.reduce((sum, x) => sum + x.power, 0);

      // フィールドから切る場合、出すカードが切られるカードより明らかに弱いなら却下
      if (inst.card.type === 'LIVER' && fieldCostPower > inst.card.power + 1000) return null;

      let replaceUid = null;
      if (inst.card.type === 'LIVER' && p.field.length - fieldCostCount >= N.RULES.FIELD_LIMIT) {
        const remainField = p.field
          .filter((f) => !costUids.includes(f.uid))
          .sort((a, b) => (a.rested ? 0 : 1) - (b.rested ? 0 : 1) || engine.getEffectivePower(pIdx, a) - engine.getEffectivePower(pIdx, b));
        if (remainField.length === 0) return null;
        replaceUid = remainField[0].uid;
      }

      return { costUids, replaceUid, fieldCostPower };
    },

    // アクションフェイズの最適手選択（Lv3）
    pickBestActionMove(engine, pIdx, customWeights) {
      const s = engine.state;
      const p = s.players[pIdx];
      const oppIdx = 1 - pIdx;
      const opp = s.players[oppIdx];
      const canCall = p.field.filter((c) => !c.rested && !c.cantColorCall);
      const canAttack = p.field.filter((c) => !c.rested && !c.cantAttack);
      if (canCall.length === 0 && canAttack.length === 0) return null;

      const remainingColors = this.getRemainingHiddenColors(s, pIdx);
      const trigColors = this.getOpponentTriggerColors(opp);

      // 1. 既知カラー（表向き/確認済み）への確定ヒット：色数が少ないライバーから優先割り当て（多色温存！）
      const knownSlots = opp.colorLine.filter((sl) => sl.faceUp || sl.peekedBy[pIdx]);
      // 表向き（トリガー済）を裏向き確認済みより先に消費（トリガー回避）、ただしリーサルなら即実行
      const sortedKnown = [...knownSlots].sort((a, b) => {
        const aTrig = !a.faceUp && trigColors.has(a.color) ? 1 : 0;
        const bTrig = !b.faceUp && trigColors.has(b.color) ? 1 : 0;
        return aTrig - bTrig;
      });
      for (const slot of sortedKnown) {
        const matchers = canCall
          .filter((l) => this.hasColor(l, slot.color))
          .sort((a, b) => this.getEffectiveColors(a).length - this.getEffectiveColors(b).length || engine.getEffectivePower(pIdx, a) - engine.getEffectivePower(pIdx, b));
        if (matchers.length > 0) {
          return { type: 'COLOR_CALL', callerUid: matchers[0].uid, slotUid: slot.uid };
        }
      }

      // 2. 相手のヨコ向きライバーへの有利バトル（または高パワーエースとの有利相打ち）
      const restedEnemies = opp.field
        .filter((e) => e.rested)
        .sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a));
      for (const enemy of restedEnemies) {
        const eP = engine.getEffectivePower(oppIdx, enemy);
        // アタック時バフも加味した実効パワーで勝てる味方を探す
        const winners = canAttack
          .filter((l) => this.getAttackingPower(engine, pIdx, l) > eP)
          .sort((a, b) => this.getAttackingPower(engine, pIdx, a) - this.getAttackingPower(engine, pIdx, b));
        if (winners.length > 0) {
          return { type: 'ATTACK', attackerUid: winners[0].uid, defenderUid: enemy.uid };
        }
        // 相手がLv2以上のエースで、自分のLv0と相打ちできるなら狙う
        if (enemy.card.lv >= 2) {
          const trader = canAttack.find((l) => l.card.lv === 0 && this.getAttackingPower(engine, pIdx, l) === eP);
          if (trader) {
            return { type: 'ATTACK', attackerUid: trader.uid, defenderUid: enemy.uid };
          }
        }
      }

      // 3. 裏向きカラーへの確率最大カラーコール
      const hiddenSlots = opp.colorLine.filter((sl) => !sl.faceUp && !sl.peekedBy[pIdx]);
      if (hiddenSlots.length > 0 && canCall.length > 0) {
        const rankedCallers = canCall
          .map((l) => ({
            inst: l,
            prob: this.calcHitProbability(this.getEffectiveColors(l), remainingColors),
            power: engine.getEffectivePower(pIdx, l)
          }))
          .filter((x) => x.prob > 0)
          .sort((a, b) => b.prob - a.prob || a.power - b.power);

        if (rankedCallers.length > 0) {
          const top = rankedCallers[0];
          // 確率最大のライバーで積極的にカラーコールして情報公開と7色到達を進める
          return { type: 'COLOR_CALL', callerUid: top.inst.uid, slotUid: hiddenSlots[0].uid };
        }
        // 残り候補色と一致する色を持たない場合でも、未公開カラーがあればめくって情報公開する
        return { type: 'COLOR_CALL', callerUid: canCall[0].uid, slotUid: hiddenSlots[0].uid };
      }

      return null;
    },

    // アタック時自身のバフ効果を加味した攻撃パワーを計算
    getAttackingPower(engine, pIdx, inst) {
      let power = engine.getEffectivePower(pIdx, inst);
      const effs = N.EffectEngine.getEffectsForTiming(inst.card, 'ON_ATTACK');
      effs.forEach((e) => {
        if (e.action === 'BUFF_SELF') power += parseInt(e.args[0], 10) || 0;
      });
      return power;
    },

    // セットエリアに逃がすベストカードを選択（5枚補充テク＋皇女の威光コンボ仕込み対応）
    pickBestSetCard(player, knownOppColors) {
      const hasIgoOrLizeCh =
        (player.channel && player.channel.card && player.channel.card.id === 'NJ-BP01-062') ||
        player.hand.some((c) => c.card.id === 'NJ-BP01-088');
      let best = null;
      player.hand.forEach((c) => {
        let score = c.card.lv * 15 + (c.card.colors || []).length * 4;
        if (c.card.type === 'EVENT') score += 12;
        if (c.card.type === 'STAGE' && !player.stage) score += 16;
        if ((c.card.colors || []).some((col) => knownOppColors.has(col))) score += 14;
        if (hasIgoOrLizeCh && c.card.type === 'LIVER' && c.card.lv >= 4 && (c.card.tags || []).includes('#カーニバル')) {
          score += 90;
        }
        if (c.card.id === 'NJ-BP01-088') score -= 40; // 皇女の威光は手札に残す
        if (!best || score > best.score) {
          best = { card: c, score };
        }
      });
      return best;
    },

    canAffordHandOnly(player, cardInst) {
      const lv = cardInst.card.lv || 0;
      if (lv === 0) return true;
      return player.hand.filter((c) => c.uid !== cardInst.uid).length >= lv;
    },

    pickHandCostsSimple(player, cardInst) {
      const lv = cardInst.card.lv || 0;
      if (lv === 0) return [];
      const cands = player.hand
        .filter((c) => c.uid !== cardInst.uid)
        .sort((a, b) => a.card.lv - b.card.lv || a.card.power - b.card.power);
      if (cands.length < lv) return null;
      return cands.slice(0, lv).map((c) => c.uid);
    }
  };
})(window);
