// レベル別CPU対戦AIモジュール（Lv1 初級 〜 Lv4 最強・先読み探索）
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  // 自己対戦チューニング可能な盤面評価ウェイト（Lv3/Lv4で使用）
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

  N.CpuAI = {
    LEVEL_LABELS: {
      lv1: 'Lv1 初級',
      lv2: 'Lv2 中級',
      lv3: 'Lv3 上級',
      lv4: 'Lv4 最強'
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
      } else {
        this.stepLv4(engine, pIdx, customWeights);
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
      const handCands = p.hand
        .filter((c) => c.uid !== inst.uid)
        .map((c) => {
          let discardEase = 50 - c.card.power / 250 - (c.card.colors || []).length * 4;
          if (c.card.type === 'STAGE' && p.stage) discardEase += 40; // 2枚目ステージは切りやすい
          if (c.card.lv >= 2 && p.hand.length <= 3) discardEase += 15;
          if ((c.card.colors || []).some((col) => knownOppColors.has(col))) discardEase -= 20;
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

    // セットエリアに逃がすベストカードを選択（5枚補充テク用）
    pickBestSetCard(player, knownOppColors) {
      let best = null;
      player.hand.forEach((c) => {
        let score = c.card.lv * 15 + (c.card.colors || []).length * 4;
        if (c.card.type === 'EVENT') score += 12;
        if (c.card.type === 'STAGE' && !player.stage) score += 16;
        if ((c.card.colors || []).some((col) => knownOppColors.has(col))) score += 14;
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
