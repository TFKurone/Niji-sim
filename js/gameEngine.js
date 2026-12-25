// 『NIJISANJI 7 Colors Card Game（にじなな）』公式ルール準拠 ゲームエンジン
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  let uidCounter = 1;
  function nextUid(prefix) {
    return `${prefix}_${uidCounter++}`;
  }

  class GameEngine {
    constructor() {
      this.state = null;
      this.history = [];
      this.onUpdate = null;
    }

    emit() {
      if (typeof this.onUpdate === 'function') {
        this.onUpdate(this.state);
      }
    }

    // シャッフル（Fisher-Yates）
    shuffleArray(arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }

    // Undo用に直前スナップショットを保存
    pushSnapshot() {
      if (!this.state) return;
      // pendingChoice 内のコールバック関数を除いてディープコピー
      const clone = this.serializeState();
      this.history.push(clone);
      if (this.history.length > 30) this.history.shift();
    }

    undo() {
      if (this.history.length === 0) return false;
      const prev = this.history.pop();
      this.loadSerializedState(prev);
      this.addLog('↩ 1手前の状態に戻しました。');
      this.emit();
      return true;
    }

    // オンライン同期・Undo用のシリアライズ
    serializeState() {
      const s = this.state;
      return JSON.parse(
        JSON.stringify({
          mode: s.mode,
          cpuLevel: s.cpuLevel || 'lv2',
          turn: s.turn,
          activePlayer: s.activePlayer,
          firstPlayer: s.firstPlayer,
          phase: s.phase,
          mulliganStep: s.mulliganStep,
          winner: s.winner,
          winReason: s.winReason,
          players: s.players,
          logs: s.logs.slice(-80)
        })
      );
    }

    loadSerializedState(data) {
      this.state = Object.assign({}, data, {
        effectQueue: [],
        pendingChoice: null
      });
      this.emit();
    }

    // 新規ゲーム開始
    startGame(options) {
      // options: { mode: 'solo'|'cpu'|'local'|'online', deck0, deck1, cardMap, firstPlayer, names, cpuLevel }
      const { mode, deck0, deck1, cardMap, firstPlayer = 0, names = ['プレイヤー1', 'プレイヤー2'], cpuLevel = 'lv2' } = options;
      this.history = [];

      const buildPlayer = (idx, deck, name, isCpu) => {
        const channelDef = cardMap.get(deck.channelId) || N.SAMPLE_CARDS.find((c) => c.type === 'CHANNEL');
        const deckInstances = (deck.cards || [])
          .map((cid) => cardMap.get(cid))
          .filter(Boolean)
          .map((card) => ({
            uid: nextUid(`p${idx}_c`),
            card: JSON.parse(JSON.stringify(card)),
            rested: false,
            frozen: false,
            playedThisTurn: false,
            cantColorCall: false,
            cantAttack: false,
            cantBlock: false,
            effectDestroyImmune: false,
            tempPower: 0,
            tempAllColors: false,
            activatedThisTurn: false,
            underCards: []
          }));
        this.shuffleArray(deckInstances);

        // 7色カラーカードを生成しシャッフルして裏向きでカラーラインへ配置
        const colorLine = N.COLOR_ORDER.map((col) => {
          const matchedId = (deck.colorIds || []).find((cid) => {
            const c = cardMap.get(cid);
            return c && c.type === 'COLOR' && c.colors.includes(col);
          });
          const cardDef = (matchedId && cardMap.get(matchedId)) || N.SAMPLE_CARDS.find((c) => c.id === `COL-${col}`);
          return {
            uid: nextUid(`p${idx}_col`),
            color: col,
            card: JSON.parse(JSON.stringify(cardDef)),
            faceUp: false,
            peekedBy: [false, false]
          };
        });
        this.shuffleArray(colorLine);

        return {
          index: idx,
          name,
          isCpu,
          channel: {
            uid: nextUid(`p${idx}_ch`),
            card: JSON.parse(JSON.stringify(channelDef)),
            activatedThisTurn: false,
            underCards: []
          },
          deck: deckInstances,
          hand: [],
          field: [],
          stage: null,
          setCard: null,
          log: [],
          colorLine,
          rainbowArea: [],
          mulliganDone: false,
          turnsTaken: 0
        };
      };

      const p0 = buildPlayer(0, deck0, names[0], false);
      const p1 = buildPlayer(1, deck1, names[1], mode === 'cpu');

      this.state = {
        mode,
        cpuLevel,
        turn: 1,
        activePlayer: firstPlayer,
        firstPlayer,
        phase: 'MULLIGAN',
        mulliganStep: firstPlayer, // 先攻から順にマリガン判定
        winner: null,
        winReason: '',
        players: [p0, p1],
        logs: [],
        effectQueue: [],
        pendingChoice: null
      };

      // 初期手札ドロー（先攻5枚、後攻7枚）
      const secondPlayer = 1 - firstPlayer;
      this.drawCards(firstPlayer, N.RULES.FIRST_HAND, false);
      this.drawCards(secondPlayer, N.RULES.SECOND_HAND, false);

      this.addLog(`🌈 ゲーム開始！（モード: ${this.getModeLabel(mode)}）`);
      this.addLog(`先攻: ${this.state.players[firstPlayer].name}（初期手札5枚） / 後攻: ${this.state.players[secondPlayer].name}（初期手札7枚）`);

      // 一人回しモードでは相手側マリガンを自動完了扱い
      if (mode === 'solo') {
        this.state.players[1].mulliganDone = true;
        this.state.mulliganStep = 0;
      }

      // もし先攻がCPUなら自動でマリガン判断
      if (this.state.players[this.state.mulliganStep].isCpu) {
        this.resolveMulligan(this.state.mulliganStep, this.shouldCpuMulligan(this.state.mulliganStep));
      }

      this.emit();
      return this.state;
    }

    getModeLabel(mode) {
      return { solo: '一人回し', cpu: 'CPU対戦', local: 'ローカル2人対戦', online: 'オンライン対戦' }[mode] || mode;
    }

    addLog(msg) {
      if (!this.state) return;
      const now = new Date();
      const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
      this.state.logs.push(`[${ts}] ${msg}`);
    }

    // CPUマリガン判断（レベル別の判断ロジックがあればそちらを利用）
    shouldCpuMulligan(pIdx) {
      if (N.CpuAI && typeof N.CpuAI.shouldMulligan === 'function') {
        return N.CpuAI.shouldMulligan(this.state, pIdx);
      }
      const p = this.state.players[pIdx];
      return !p.hand.some((c) => c.card.lv === 0);
    }

    // マリガン実行（先攻→後攻の順に1回だけ可能）
    resolveMulligan(pIdx, doRedraw) {
      if (!this.state || this.state.phase !== 'MULLIGAN') return;
      const p = this.state.players[pIdx];
      if (p.mulliganDone) return;

      if (doRedraw) {
        const count = p.hand.length;
        p.deck.push(...p.hand);
        p.hand = [];
        this.shuffleArray(p.deck);
        this.drawCards(pIdx, count, false);
        this.addLog(`🔄 ${p.name} は手札を引き直しました（${count}枚）。`);
      } else {
        this.addLog(`👌 ${p.name} は手札をキープしました。`);
      }
      p.mulliganDone = true;

      const other = 1 - pIdx;
      if (!this.state.players[other].mulliganDone) {
        this.state.mulliganStep = other;
        if (this.state.players[other].isCpu) {
          this.resolveMulligan(other, this.shouldCpuMulligan(other));
          return;
        }
      } else {
        // 両者完了→ターン1開始
        this.beginTurn(this.state.firstPlayer);
        return;
      }
      this.emit();
    }

    // ターン開始処理
    beginTurn(pIdx) {
      const s = this.state;
      s.activePlayer = pIdx;
      const p = s.players[pIdx];
      p.turnsTaken = (p.turnsTaken || 0) + 1;

      // ターン開始時に使用済みフラグをリセット
      p.field.forEach((c) => {
        c.activatedThisTurn = false;
        c.playedThisTurn = false;
      });
      if (p.stage) p.stage.activatedThisTurn = false;
      if (p.channel) p.channel.activatedThisTurn = false;

      this.addLog(`━━━ ターン ${s.turn}：${p.name} のターン ━━━`);

      // 公式ルール：各プレイヤーの1ターン目はスタートフェイズをスキップ
      if (p.turnsTaken === 1) {
        this.addLog('⏩ 1ターン目のためスタートフェイズをスキップし、メインフェイズへ進みます。');
        s.phase = 'MAIN';
        this.triggerMainStart(pIdx);
      } else {
        s.phase = 'START';
        this.runStartPhase();
      }
      this.emit();
    }

    // メインフェイズ開始時の誘発効果（総合ルール 5.4.2②）
    triggerMainStart(pIdx) {
      const p = this.state.players[pIdx];
      if (p.channel) N.EffectEngine.enqueueAndRun(this, pIdx, p.channel, 'ON_MAIN_START');
      if (p.stage) N.EffectEngine.enqueueAndRun(this, pIdx, p.stage, 'ON_MAIN_START');
      p.field.forEach((c) => N.EffectEngine.enqueueAndRun(this, pIdx, c, 'ON_MAIN_START'));
    }

    // スタートフェイズ処理（総合ルール 5.3.2：ドロー→チェック→ヨコをタテへ→メイン開始）
    runStartPhase() {
      const s = this.state;
      const pIdx = s.activePlayer;
      const p = s.players[pIdx];

      const drawCount = p.hand.length < N.RULES.START_DRAW_TARGET ? N.RULES.START_DRAW_TARGET - p.hand.length : 1;
      const actual = this.drawCards(pIdx, drawCount, true);
      if (s.phase === 'GAME_OVER') return;

      // フィールド・ステージのヨコをすべてタテに復帰（frozen状態のライバーは復帰スキップ）
      const stoodUp = [];
      p.field.forEach((c) => {
        if (c.frozen) {
          c.frozen = false;
          this.addLog(`❄ ${c.card.name} は効果によりタテになりませんでした。`);
        } else if (c.rested) {
          c.rested = false;
          stoodUp.push(c);
        }
      });
      if (p.stage) p.stage.rested = false;

      this.addLog(`🌅 スタートフェイズ：${actual}枚ドローし、ヨコのカードをタテに戻しました。`);
      stoodUp.forEach((c) => N.EffectEngine.enqueueAndRun(this, pIdx, c, 'ON_STAND'));
      if (s.phase !== 'GAME_OVER') {
        s.phase = 'MAIN';
        this.triggerMainStart(pIdx);
      }
    }

    // カードドロー＆デッキ切れチェック
    drawCards(pIdx, count, checkWin = true) {
      const p = this.state.players[pIdx];
      let drawn = 0;
      for (let i = 0; i < count; i++) {
        if (p.deck.length === 0) break;
        p.hand.push(p.deck.shift());
        drawn++;
      }
      if (checkWin) {
        this.checkDeckOutVictory();
      }
      return drawn;
    }

    // パワー実効値（公式総合ルール 0.2.9 準拠：パワーは負の数値もそのまま扱う）
    getEffectivePower(pIdx, inst) {
      if (!inst) return 0;
      const base = inst.card.power || 0;
      const temp = inst.tempPower || 0;
      const staticBonus = N.EffectEngine.calcStaticPowerBonus(this.state, pIdx, inst);
      return base + temp + staticBonus;
    }

    // 場から離れるときの状態リセット＆カードの下（3.11.4）をログ送りにするヘルパー
    resetCardForZoneLeave(pIdx, inst) {
      const p = this.state.players[pIdx];
      inst.rested = false;
      inst.frozen = false;
      inst.playedThisTurn = false;
      inst.cantColorCall = false;
      inst.cantAttack = false;
      inst.cantBlock = false;
      inst.effectDestroyImmune = false;
      inst.tempPower = 0;
      inst.tempAllColors = false;
      inst.activatedThisTurn = false;
      if (Array.isArray(inst.underCards) && inst.underCards.length > 0) {
        p.log.push(...inst.underCards);
        inst.underCards = [];
      }
    }

    // メインフェイズ：カードをプレイする
    // source: 'hand' | 'set'
    // costUids: コストとしてログ送りにする手札またはフィールドのカードUID配列（Lv枚分）
    // replaceFieldUid: フィールドが5枚満杯で、コストで空きが出来ない場合の入れ替え対象UID
    playCard(pIdx, cardUid, source = 'hand', costUids = [], replaceFieldUid = null) {
      const s = this.state;
      if (s.phase !== 'MAIN' || s.activePlayer !== pIdx) {
        return { ok: false, error: '自分のメインフェイズのみカードをプレイできます。' };
      }

      const p = s.players[pIdx];
      let targetCard = null;
      if (source === 'hand') {
        targetCard = p.hand.find((c) => c.uid === cardUid);
      } else if (source === 'set' && p.setCard && p.setCard.uid === cardUid) {
        targetCard = p.setCard;
      }
      if (!targetCard) return { ok: false, error: '指定されたカードが見つかりません。' };

      const lv = targetCard.card.lv || 0;
      // コスト検証（自分自身はコストに不可、セット/ステージはコスト不可）
      const uniqueCosts = Array.from(new Set(costUids)).filter((u) => u !== cardUid);
      if (uniqueCosts.length !== lv) {
        return { ok: false, error: `コストとして手札またはフィールドからちょうど${lv}枚選ぶ必要があります。` };
      }

      // コスト対象が実際に手札またはフィールドにあるか確認
      let fieldCostCount = 0;
      for (const cuid of uniqueCosts) {
        const inHand = p.hand.some((c) => c.uid === cuid);
        const inField = p.field.some((c) => c.uid === cuid);
        if (!inHand && !inField) {
          return { ok: false, error: 'コストは手札またはフィールドのカードからのみ支払えます。' };
        }
        if (inField) fieldCostCount++;
      }

      // フィールド上限5枚チェック
      if (targetCard.card.type === 'LIVER') {
        const projectedFieldCount = p.field.length - fieldCostCount;
        if (projectedFieldCount >= N.RULES.FIELD_LIMIT && !replaceFieldUid) {
          return { ok: false, error: 'フィールドが5枚満杯です。入れ替えてログに送るライバーを選んでください。', needReplace: true };
        }
      }

      this.pushSnapshot();

      // 元の場所から取り出す
      if (source === 'hand') {
        p.hand = p.hand.filter((c) => c.uid !== cardUid);
      } else {
        p.setCard = null;
      }

      // コストをログへ送る
      uniqueCosts.forEach((cuid) => {
        const hIdx = p.hand.findIndex((c) => c.uid === cuid);
        if (hIdx >= 0) {
          const [c] = p.hand.splice(hIdx, 1);
          p.log.push(c);
          return;
        }
        const fIdx = p.field.findIndex((c) => c.uid === cuid);
        if (fIdx >= 0) {
          const [c] = p.field.splice(fIdx, 1);
          c.rested = false;
          c.tempPower = 0;
          p.log.push(c);
        }
      });

      // 入れ替え対象があればログへ
      if (targetCard.card.type === 'LIVER' && p.field.length >= N.RULES.FIELD_LIMIT && replaceFieldUid) {
        const rIdx = p.field.findIndex((c) => c.uid === replaceFieldUid);
        if (rIdx >= 0) {
          const [old] = p.field.splice(rIdx, 1);
          old.rested = false;
          old.tempPower = 0;
          p.log.push(old);
          this.addLog(`♻ フィールド上限のため ${old.card.name} をログに送りました。`);
        }
      }

      // カード種別ごとの配置・効果発動
      const fromText = source === 'set' ? '（セットエリアから）' : '';
      if (targetCard.card.type === 'LIVER') {
        targetCard.rested = false;
        targetCard.playedThisTurn = true;
        targetCard.tempPower = 0;
        targetCard.underCards = targetCard.underCards || [];
        p.field.push(targetCard);
        this.addLog(`🎤 ${p.name} が ${targetCard.card.name}（Lv${lv}）を登場${fromText}！`);
        N.EffectEngine.enqueueAndRun(this, pIdx, targetCard, 'ON_PLAY');
      } else if (targetCard.card.type === 'STAGE') {
        if (p.stage) {
          const prevStage = p.stage;
          this.resetCardForZoneLeave(pIdx, prevStage);
          p.log.push(prevStage);
          this.addLog(`🏟 ステージ張り替えのため ${prevStage.card.name} をログへ。`);
        }
        targetCard.rested = false;
        targetCard.underCards = targetCard.underCards || [];
        p.stage = targetCard;
        this.addLog(`🏟 ${p.name} がステージ ${targetCard.card.name} を展開${fromText}！`);
        N.EffectEngine.enqueueAndRun(this, pIdx, targetCard, 'ON_PLAY');
      } else if (targetCard.card.type === 'EVENT') {
        this.addLog(`⚡ ${p.name} がイベント ${targetCard.card.name} を発動${fromText}！`);
        p.log.push(targetCard);
        N.EffectEngine.enqueueAndRun(this, pIdx, targetCard, 'ON_EVENT');
        N.EffectEngine.enqueueAndRun(this, pIdx, targetCard, 'ON_PLAY');
      }

      this.emit();
      return { ok: true };
    }

    // メインフェイズ：【起動メイン】効果の発動
    activateMainEffect(pIdx, cardUid) {
      const s = this.state;
      if (s.phase !== 'MAIN' || s.activePlayer !== pIdx) {
        return { ok: false, error: '起動メインは自分のメインフェイズのみ使えます。' };
      }
      const p = s.players[pIdx];
      let inst = p.field.find((c) => c.uid === cardUid);
      if (!inst && p.stage && p.stage.uid === cardUid) inst = p.stage;
      if (!inst && p.channel && p.channel.uid === cardUid) inst = p.channel;
      if (!inst) return { ok: false, error: '対象カードが見つかりません。' };
      if (inst.activatedThisTurn) return { ok: false, error: 'このカードの起動メインは今ターン使用済みです。' };

      const effects = N.EffectEngine.getEffectsForTiming(inst.card, 'ACTIVATE_MAIN');
      if (effects.length === 0) return { ok: false, error: 'このカードには起動メイン効果がありません。' };

      // RESTコストが必要な場合
      const needsRest = effects.some((e) => e.timingParam === 'REST');
      if (needsRest && inst.rested) {
        return { ok: false, error: 'ヨコ向きのため起動できません。' };
      }

      this.pushSnapshot();
      if (needsRest) inst.rested = true;
      inst.activatedThisTurn = true;
      N.EffectEngine.enqueueAndRun(this, pIdx, inst, 'ACTIVATE_MAIN');
      this.emit();
      return { ok: true };
    }

    // カードがブロッカー能力を持つか判定（cantBlock中は発動不可）
    hasBlocker(inst) {
      if (!inst || !inst.card || inst.cantBlock) return false;
      const code = inst.card.effectCode || '';
      if (code.toUpperCase().includes('BLOCKER')) return true;
      const txt = inst.card.effectText || '';
      return txt.includes('■ブロッカー') || txt.includes('【ブロッカー】');
    }

    // 攻撃／カラーコール時のブロッカー割込チェック
    tryBlockerIntercept(attackerIdx, attacker, onProceed, onBlockedBattle) {
      const oppIdx = 1 - attackerIdx;
      const opp = this.state.players[oppIdx];
      const blockers = opp.field.filter((c) => !c.rested && this.hasBlocker(c));
      if (blockers.length === 0) {
        onProceed();
        return;
      }

      // オンライン時は相手側選択でフリーズしないよう、現在操作側以外はスキップ（手動補助対応）
      if (this.state.mode === 'online' || this.state.mode === 'solo') {
        onProceed();
        return;
      }

      if (opp.isCpu) {
        // CPUブロッカー判断：勝てる相手、またはにじエリア6枚（リーサル危機）ならブロック
        const atkP = this.getEffectivePower(attackerIdx, attacker);
        const winner = blockers.find((b) => this.getEffectivePower(oppIdx, b) > atkP);
        const pick = winner || (opp.rainbowArea.length >= 6 ? blockers[0] : null);
        if (pick) {
          pick.rested = true;
          this.addLog(`🛡 ${opp.name} が ${pick.card.name} の【ブロッカー】を発動！元の行動を中止しバトル！`);
          onBlockedBattle(pick.uid);
        } else {
          onProceed();
        }
        return;
      }

      // 人間プレイヤーにブロッカー発動確認モーダルを出す
      this.state.pendingChoice = {
        type: 'SELECT_CARD',
        playerIndex: oppIdx,
        title: `🛡 ブロッカー発動確認（${attacker.card.name} の行動を中止してバトルしますか？）`,
        options: [
          { uid: '__NO_BLOCK__', card: null, label: '発動しない（そのまま通す）' },
          ...blockers.map((b) => ({
            uid: b.uid,
            card: b.card,
            label: `🛡 ${b.card.name} でブロック (P:${this.getEffectivePower(oppIdx, b)})`
          }))
        ],
        count: 1,
        onResolve: (selectedUids) => {
          const picked = selectedUids[0];
          if (!picked || picked === '__NO_BLOCK__') {
            onProceed();
          } else {
            const blocker = opp.field.find((c) => c.uid === picked && !c.rested);
            if (blocker) {
              blocker.rested = true;
              this.addLog(`🛡 ${opp.name} が ${blocker.card.name} の【ブロッカー】を発動！元の行動を中止しバトル！`);
              onBlockedBattle(blocker.uid);
            } else {
              onProceed();
            }
          }
        }
      };
    }

    // バトル共通解決処理
    resolveBattle(pIdx, attackerUid, defenderUid) {
      const p = this.state.players[pIdx];
      const opp = this.state.players[1 - pIdx];
      const stillA = p.field.find((c) => c.uid === attackerUid);
      const stillD = opp.field.find((c) => c.uid === defenderUid);
      if (!stillA || !stillD) return;

      const atkPower = this.getEffectivePower(pIdx, stillA);
      const defPower = this.getEffectivePower(1 - pIdx, stillD);
      this.addLog(`💥 パワー比較：${stillA.card.name} (${atkPower}) vs ${stillD.card.name} (${defPower})`);

      if (atkPower > defPower) {
        opp.field = opp.field.filter((c) => c.uid !== stillD.uid);
        this.resetCardForZoneLeave(1 - pIdx, stillD);
        opp.log.push(stillD);
        this.addLog(`🏆 ${stillA.card.name} がバトル勝利！相手の ${stillD.card.name} をログ送り！`);
        // ターンプレイヤーのバトル勝利時＆味方バトル勝利時（チャンネル・ステージ・他ライバー）
        N.EffectEngine.enqueueAndRun(this, pIdx, stillA, 'ON_BATTLE_WIN');
        this.triggerAllyBattleWin(pIdx, stillA);
        // 敗北側（相手）のバトル敗北時＆相手ターンバトル敗北時
        N.EffectEngine.enqueueAndRun(this, 1 - pIdx, stillD, 'ON_DESTROYED_BATTLE', { winnerUid: stillA.uid });
        if (this.state.activePlayer === pIdx) {
          N.EffectEngine.enqueueAndRun(this, 1 - pIdx, stillD, 'ON_OPP_TURN_DESTROYED_BATTLE', { winnerUid: stillA.uid });
          this.triggerAllyDestroyedBattle(1 - pIdx, stillD);
        }
      } else if (defPower > atkPower) {
        p.field = p.field.filter((c) => c.uid !== stillA.uid);
        this.resetCardForZoneLeave(pIdx, stillA);
        p.log.push(stillA);
        this.addLog(`🛡 ${stillD.card.name} が返り討ち！${stillA.card.name} はログ送り。`);
        N.EffectEngine.enqueueAndRun(this, 1 - pIdx, stillD, 'ON_BATTLE_WIN');
        N.EffectEngine.enqueueAndRun(this, pIdx, stillA, 'ON_DESTROYED_BATTLE', { winnerUid: stillD.uid });
      } else {
        // 公式Q&A準拠：同点は双方ログ送り＆【バトル勝利時】は発動しない
        p.field = p.field.filter((c) => c.uid !== stillA.uid);
        opp.field = opp.field.filter((c) => c.uid !== stillD.uid);
        this.resetCardForZoneLeave(pIdx, stillA);
        this.resetCardForZoneLeave(1 - pIdx, stillD);
        p.log.push(stillA);
        opp.log.push(stillD);
        this.addLog(`⚖ パワー同点のため相打ち！双方ログ送り（※バトル勝利時は発動しません）。`);
        N.EffectEngine.enqueueAndRun(this, pIdx, stillA, 'ON_DESTROYED_BATTLE');
        N.EffectEngine.enqueueAndRun(this, 1 - pIdx, stillD, 'ON_DESTROYED_BATTLE');
        if (this.state.activePlayer === pIdx) {
          N.EffectEngine.enqueueAndRun(this, 1 - pIdx, stillD, 'ON_OPP_TURN_DESTROYED_BATTLE');
          this.triggerAllyDestroyedBattle(1 - pIdx, stillD);
        }
      }
    }

    // 味方ライバーがバトルに勝利した時の誘発（チャンネル・ステージ・他ライバー）
    triggerAllyBattleWin(pIdx, winnerInst) {
      const p = this.state.players[pIdx];
      const extra = { actorUid: winnerInst.uid, actorCard: winnerInst.card };
      if (p.channel && !p.channel.activatedThisTurn) N.EffectEngine.enqueueAndRun(this, pIdx, p.channel, 'ON_ALLY_BATTLE_WIN', extra);
      if (p.stage && !p.stage.activatedThisTurn) N.EffectEngine.enqueueAndRun(this, pIdx, p.stage, 'ON_ALLY_BATTLE_WIN', extra);
      p.field.forEach((f) => {
        if (f.uid !== winnerInst.uid && !f.activatedThisTurn) {
          N.EffectEngine.enqueueAndRun(this, pIdx, f, 'ON_ALLY_BATTLE_WIN', extra);
        }
      });
    }

    // 相手ターン中に味方ライバーがバトルでログに置かれた時の誘発（チャンネル・ステージ等）
    triggerAllyDestroyedBattle(pIdx, deadInst) {
      const p = this.state.players[pIdx];
      const extra = { deadUid: deadInst.uid, deadCard: deadInst.card };
      if (p.channel && !p.channel.activatedThisTurn) N.EffectEngine.enqueueAndRun(this, pIdx, p.channel, 'ON_ALLY_DESTROYED_BATTLE', extra);
      if (p.stage && !p.stage.activatedThisTurn) N.EffectEngine.enqueueAndRun(this, pIdx, p.stage, 'ON_ALLY_DESTROYED_BATTLE', extra);
    }

    // 味方ライバーがカラーコールに成功した時の誘発
    triggerAllyColorCallSuccess(pIdx, callerInst) {
      const p = this.state.players[pIdx];
      const extra = { actorUid: callerInst.uid, actorCard: callerInst.card };
      if (p.channel) N.EffectEngine.enqueueAndRun(this, pIdx, p.channel, 'ON_ALLY_COLOR_CALL_SUCCESS', extra);
      if (p.stage) N.EffectEngine.enqueueAndRun(this, pIdx, p.stage, 'ON_ALLY_COLOR_CALL_SUCCESS', extra);
    }

    // SPコール実行（総合ルール 10.3：ブロッカー等で中止不可、カラーコール関連効果は不発、めくれトリガーは発動）
    executeSpCall(pIdx, callerInst, targetSlotUid) {
      const p = this.state.players[pIdx];
      const opp = this.state.players[1 - pIdx];
      const candidates = opp.colorLine.filter((s) => !s.faceUp);
      const pool = candidates.length > 0 ? candidates : opp.colorLine;
      if (pool.length === 0) return false;
      const slot = (targetSlotUid && opp.colorLine.find((s) => s.uid === targetSlotUid)) || pool[0];
      const curIdx = opp.colorLine.findIndex((s) => s.uid === slot.uid);
      if (curIdx < 0) return false;

      const wasFaceDown = !slot.faceUp;
      slot.faceUp = true;
      const colInfo = N.COLORS[slot.color];
      const colName = colInfo ? colInfo.name : slot.color;
      const callerColors = callerInst.tempAllColors ? N.COLOR_ORDER : callerInst.card.colors || [];
      const isMatch = callerColors.includes(slot.color);

      this.addLog(`🌟 ${p.name} の ${callerInst.card.name} が【SPコール】！（ブロッカー不可）→ 相手のカラーカードは【${colName}】！`);
      if (isMatch) {
        const [moved] = opp.colorLine.splice(curIdx, 1);
        opp.rainbowArea.push(moved);
        this.addLog(`🎉 SPコール成功！【${colName}】が相手のにじエリアへ（現在 ${opp.rainbowArea.length}/7色）！`);
      } else {
        this.addLog(`💨 SPコール不一致（表向きのままカラーラインに残ります）。`);
      }

      if (wasFaceDown && 1 - pIdx !== this.state.activePlayer) {
        N.EffectEngine.enqueueAndRun(this, 1 - pIdx, opp.channel, 'TRIGGER', { color: slot.color });
        if (opp.stage) N.EffectEngine.enqueueAndRun(this, 1 - pIdx, opp.stage, 'TRIGGER', { color: slot.color });
        opp.field.forEach((f) => N.EffectEngine.enqueueAndRun(this, 1 - pIdx, f, 'TRIGGER', { color: slot.color }));
      }
      this.checkRainbowVictory();
      return isMatch;
    }

    // アクションフェイズ：相手ヨコライバーへのアタック（バトル）
    attackLiver(pIdx, attackerUid, defenderUid) {
      const s = this.state;
      if (s.phase !== 'ACTION' || s.activePlayer !== pIdx) {
        return { ok: false, error: 'アクションフェイズのみアタックできます。' };
      }
      const p = s.players[pIdx];
      const opp = s.players[1 - pIdx];
      const attacker = p.field.find((c) => c.uid === attackerUid);
      const defender = opp.field.find((c) => c.uid === defenderUid);

      if (!attacker) return { ok: false, error: '攻撃ライバーが見つかりません。' };
      if (attacker.rested) return { ok: false, error: 'ヨコ向きのライバーはアタックできません。' };
      if (attacker.cantAttack) return { ok: false, error: '効果により、このライバーはこのターン攻撃できません。' };
      if (!defender) return { ok: false, error: '対象の相手ライバーが見つかりません。' };
      if (!defender.rested) return { ok: false, error: 'アタック対象にできるのは相手の「ヨコ」向きのライバーのみです。' };

      this.pushSnapshot();
      attacker.rested = true;
      this.addLog(`⚔ ${p.name} の ${attacker.card.name} が相手の ${defender.card.name} にアタック！`);

      // 【アタック時】効果を先に解決
      N.EffectEngine.enqueueAndRun(this, pIdx, attacker, 'ON_ATTACK');

      const proceedToBlockOrBattle = () => {
        this.tryBlockerIntercept(
          pIdx,
          attacker,
          () => this.resolveBattle(pIdx, attackerUid, defenderUid),
          (blockerUid) => this.resolveBattle(pIdx, attackerUid, blockerUid)
        );
      };

      if (!s.pendingChoice) {
        proceedToBlockOrBattle();
      } else {
        const origResolve = s.pendingChoice.onResolve;
        s.pendingChoice.onResolve = (uids) => {
          origResolve(uids);
          proceedToBlockOrBattle();
        };
      }

      this.emit();
      return { ok: true };
    }

    // アクションフェイズ：カラーコール（総合ルール 5.5.2 & ルールシート準拠の厳密順）
    colorCall(pIdx, callerUid, colorSlotUid) {
      const s = this.state;
      if (s.phase !== 'ACTION' || s.activePlayer !== pIdx) {
        return { ok: false, error: 'アクションフェイズのみカラーコールできます。' };
      }
      const p = s.players[pIdx];
      const opp = s.players[1 - pIdx];
      const caller = p.field.find((c) => c.uid === callerUid);
      const slotIdx = opp.colorLine.findIndex((c) => c.uid === colorSlotUid);

      if (!caller) return { ok: false, error: 'ライバーが見つかりません。' };
      if (caller.rested) return { ok: false, error: 'ヨコ向きのライバーはカラーコールできません。' };
      if (caller.cantColorCall) return { ok: false, error: '効果により、このライバーはこのターンカラーコールできません。' };
      if (slotIdx < 0) return { ok: false, error: '相手のカラーカードが見つかりません。' };

      this.pushSnapshot();
      caller.rested = true;

      // ① 宣言直後に「カラーコールした時」効果を実行（公式ルールシート手順②）
      N.EffectEngine.enqueueAndRun(this, pIdx, caller, 'ON_COLOR_CALL');
      if (p.channel && !p.channel.activatedThisTurn) N.EffectEngine.enqueueAndRun(this, pIdx, p.channel, 'ON_COLOR_CALL', { actorCard: caller.card });

      let result = { ok: true, matched: false, color: opp.colorLine[slotIdx].color };

      const doActualColorCall = () => {
        const curIdx = opp.colorLine.findIndex((c) => c.uid === colorSlotUid);
        if (curIdx < 0) return;
        const slot = opp.colorLine[curIdx];
        const wasFaceDown = !slot.faceUp;
        slot.faceUp = true;

        const colInfo = N.COLORS[slot.color];
        const colName = colInfo ? colInfo.name : slot.color;
        const callerColors = caller.tempAllColors ? N.COLOR_ORDER : caller.card.colors || [];
        const isMatch = callerColors.includes(slot.color);
        result.matched = isMatch;
        result.color = slot.color;

        this.addLog(`🌈 ${p.name} の ${caller.card.name} がカラーコール！ → 相手のカラーカードは【${colName}】！`);

        if (isMatch) {
          const [moved] = opp.colorLine.splice(curIdx, 1);
          opp.rainbowArea.push(moved);
          this.addLog(`🎉 カラーコール成功！【${colName}】が相手のにじエリアへ（現在 ${opp.rainbowArea.length}/7色）！`);
          N.EffectEngine.enqueueAndRun(this, pIdx, caller, 'ON_COLOR_CALL_SUCCESS');
          this.triggerAllyColorCallSuccess(pIdx, caller);
        } else {
          this.addLog(`💨 色不一致で失敗（${caller.card.name} の色: ${callerColors.map((c) => N.COLORS[c]?.name || c).join('/') || 'なし'}）。カードは表向きのまま残ります。`);
        }

        if (wasFaceDown) {
          N.EffectEngine.enqueueAndRun(this, 1 - pIdx, opp.channel, 'TRIGGER', { color: slot.color });
          if (opp.stage) N.EffectEngine.enqueueAndRun(this, 1 - pIdx, opp.stage, 'TRIGGER', { color: slot.color });
          opp.field.forEach((f) => N.EffectEngine.enqueueAndRun(this, 1 - pIdx, f, 'TRIGGER', { color: slot.color }));
        }

        this.checkRainbowVictory();
      };

      // ② ブロッカー割込チェック → ブロックされなければ ③ カラーカード判定へ
      const proceedToBlockOrCall = () => {
        this.tryBlockerIntercept(
          pIdx,
          caller,
          doActualColorCall,
          (blockerUid) => this.resolveBattle(pIdx, callerUid, blockerUid)
        );
      };

      if (!s.pendingChoice) {
        proceedToBlockOrCall();
      } else {
        const origResolve = s.pendingChoice.onResolve;
        s.pendingChoice.onResolve = (uids) => {
          origResolve(uids);
          proceedToBlockOrCall();
        };
      }

      this.emit();
      return result;
    }

    // セットフェイズ：手札から1枚まで裏向きでセットエリアへ
    setCardFromHand(pIdx, cardUid) {
      const s = this.state;
      if (s.phase !== 'SET' || s.activePlayer !== pIdx) {
        return { ok: false, error: 'セットフェイズのみセットエリアに置けます。' };
      }
      const p = s.players[pIdx];
      const idx = p.hand.findIndex((c) => c.uid === cardUid);
      if (idx < 0) return { ok: false, error: '手札に指定カードがありません。' };

      this.pushSnapshot();
      if (p.setCard) {
        const old = p.setCard;
        p.log.push(old);
        this.addLog(`♻ セットエリア上限（1枚）のため既存のセットカードをログに送りました。`);
      }
      const [card] = p.hand.splice(idx, 1);
      p.setCard = card;
      this.addLog(`🃏 ${p.name} は手札から1枚をセットエリアに裏向きで置きました。`);
      // セット完了後、自動的にエンドフェイズへ進行
      this.nextPhase();
      return { ok: true };
    }

    // フェイズ進行
    nextPhase() {
      const s = this.state;
      if (!s || s.phase === 'GAME_OVER' || s.pendingChoice) return;

      if (s.phase === 'MAIN') {
        // 公式ルール：先攻1ターン目（turn === 1）はアクションフェイズをスキップ
        if (s.turn === 1) {
          this.addLog('⏩ 先攻1ターン目のためアクションフェイズをスキップし、セットフェイズへ進みます。');
          s.phase = 'SET';
        } else {
          this.addLog('⚔ アクションフェイズへ移行（アタック・カラーコール可能）。');
          s.phase = 'ACTION';
        }
      } else if (s.phase === 'ACTION') {
        this.addLog('🃏 セットフェイズへ移行（手札から1枚までセット可能）。');
        s.phase = 'SET';
      } else if (s.phase === 'SET') {
        this.endTurn();
        return;
      }
      this.emit();
    }

    // エンドフェイズ＆ターン交代
    endTurn() {
      const s = this.state;
      const activeP = s.players[s.activePlayer];
      // 【ターン終了時】効果を実行
      activeP.field.forEach((c) => N.EffectEngine.enqueueAndRun(this, s.activePlayer, c, 'ON_TURN_END'));
      if (activeP.stage) N.EffectEngine.enqueueAndRun(this, s.activePlayer, activeP.stage, 'ON_TURN_END');
      if (activeP.channel) N.EffectEngine.enqueueAndRun(this, s.activePlayer, activeP.channel, 'ON_TURN_END');

      // ターン中の一時パワー修正・全色付与・行動制限を全リセット（総合ルール 5.7.2）
      s.players.forEach((p) => {
        p.field.forEach((c) => {
          c.tempPower = 0;
          c.tempAllColors = false;
          c.cantColorCall = false;
          c.cantAttack = false;
          c.cantBlock = false;
          c.effectDestroyImmune = false;
        });
      });

      this.addLog(`🌙 ${s.players[s.activePlayer].name} のターン終了。`);

      s.turn += 1;
      if (s.mode === 'solo') {
        // 一人回しではそのまま自分の次ターンへ進む（turn+2ではなく連番で自ターン継続）
        this.beginTurn(0);
      } else {
        this.beginTurn(1 - s.activePlayer);
      }
    }

    // 選択モーダルの回答を受け取って効果キューを再開
    resolvePendingChoice(selectedUids) {
      const s = this.state;
      if (!s || !s.pendingChoice) return;
      const choice = s.pendingChoice;
      s.pendingChoice = null;
      if (typeof choice.onResolve === 'function') {
        choice.onResolve(selectedUids || []);
      }
      N.EffectEngine.processQueue(this);
      this.checkRainbowVictory();
      this.checkDeckOutVictory();
      this.emit();
    }

    // 勝利条件1：相手の「にじエリア」に7色すべて揃えたら勝ち
    checkRainbowVictory() {
      const s = this.state;
      if (s.phase === 'GAME_OVER') return;
      for (let i = 0; i < 2; i++) {
        const opp = s.players[1 - i];
        const uniqueColors = new Set(opp.rainbowArea.map((c) => c.color));
        if (uniqueColors.size >= N.RULES.WIN_RAINBOW_COUNT) {
          s.phase = 'GAME_OVER';
          s.winner = i;
          s.winReason = `相手のにじエリアに7色すべてのカラーカードを揃えました！`;
          this.addLog(`🏆 決着！ ${s.players[i].name} の勝利！（${s.winReason}）`);
          return;
        }
      }
    }

    // 勝利条件2：デッキ0枚時のカラーカード枚数比較（少ない方の勝ち・同数ならデッキ0枚側の負け）
    checkDeckOutVictory() {
      const s = this.state;
      if (s.phase === 'GAME_OVER') return;
      for (let i = 0; i < 2; i++) {
        if (s.players[i].deck.length === 0) {
          const myRainbow = s.players[i].rainbowArea.length;
          const oppRainbow = s.players[1 - i].rainbowArea.length;
          let winnerIdx;
          if (myRainbow < oppRainbow) {
            winnerIdx = i;
          } else {
            // 自分が多い、または同数の場合はデッキ0枚側の敗北
            winnerIdx = 1 - i;
          }
          s.phase = 'GAME_OVER';
          s.winner = winnerIdx;
          s.winReason = `${s.players[i].name} のデッキが0枚になりました（にじエリア枚数 ${s.players[0].name}:${s.players[0].rainbowArea.length} vs ${s.players[1].name}:${s.players[1].rainbowArea.length}）。`;
          this.addLog(`🏆 決着！ ${s.players[winnerIdx].name} の勝利！（${s.winReason}）`);
          return;
        }
      }
    }

    // ===== ハイブリッド手動補助API（複雑効果や盤面修正用） =====
    manualAction(actionType, payload) {
      const s = this.state;
      if (!s) return;
      this.pushSnapshot();
      const pIdx = payload.playerIndex !== undefined ? payload.playerIndex : s.activePlayer;
      const p = s.players[pIdx];

      switch (actionType) {
        case 'DRAW': {
          const n = payload.count || 1;
          const actual = this.drawCards(pIdx, n, true);
          this.addLog(`🛠 [手動] ${p.name} が ${actual}枚ドローしました。`);
          break;
        }
        case 'TOGGLE_REST': {
          const card = p.field.find((c) => c.uid === payload.uid) || (p.stage && p.stage.uid === payload.uid ? p.stage : null);
          if (card) {
            card.rested = !card.rested;
            this.addLog(`🛠 [手動] ${card.card.name} を${card.rested ? 'ヨコ' : 'タテ'}に変更しました。`);
          }
          break;
        }
        case 'ADJUST_POWER': {
          const card = p.field.find((c) => c.uid === payload.uid);
          if (card) {
            card.tempPower += payload.delta || 0;
            this.addLog(`🛠 [手動] ${card.card.name} のパワーを ${payload.delta >= 0 ? '+' : ''}${payload.delta} 調整しました。`);
          }
          break;
        }
        case 'SEND_TO_LOG': {
          const zones = ['hand', 'field', 'deck'];
          for (const z of zones) {
            const idx = p[z].findIndex((c) => c.uid === payload.uid);
            if (idx >= 0) {
              const [c] = p[z].splice(idx, 1);
              c.rested = false;
              c.tempPower = 0;
              p.log.push(c);
              this.addLog(`🛠 [手動] ${c.card.name} をログへ移動しました。`);
              break;
            }
          }
          if (p.stage && p.stage.uid === payload.uid) {
            p.log.push(p.stage);
            this.addLog(`🛠 [手動] ${p.stage.card.name} をログへ移動しました。`);
            p.stage = null;
          }
          if (p.setCard && p.setCard.uid === payload.uid) {
            p.log.push(p.setCard);
            this.addLog(`🛠 [手動] セットカードをログへ移動しました。`);
            p.setCard = null;
          }
          break;
        }
        case 'RETURN_TO_HAND': {
          for (const z of ['field', 'log', 'deck']) {
            const idx = p[z].findIndex((c) => c.uid === payload.uid);
            if (idx >= 0) {
              const [c] = p[z].splice(idx, 1);
              c.rested = false;
              c.tempPower = 0;
              p.hand.push(c);
              this.addLog(`🛠 [手動] ${c.card.name} を手札へ戻しました。`);
              break;
            }
          }
          break;
        }
        case 'DEPLOY_FREE': {
          // コスト無視で手札またはログから場に出す（効果での特殊登場用）
          for (const z of ['hand', 'log']) {
            const idx = p[z].findIndex((c) => c.uid === payload.uid);
            if (idx >= 0) {
              const [c] = p[z].splice(idx, 1);
              c.rested = false;
              c.tempPower = 0;
              if (c.card.type === 'STAGE') {
                if (p.stage) p.log.push(p.stage);
                p.stage = c;
              } else if (p.field.length < N.RULES.FIELD_LIMIT) {
                p.field.push(c);
              } else {
                p[z].push(c);
                this.addLog('⚠ フィールドが5枚満杯のため配置できませんでした。');
                break;
              }
              this.addLog(`🛠 [手動] ${c.card.name} をコスト不要で場に出しました。`);
              break;
            }
          }
          break;
        }
        case 'TOGGLE_COLOR_FACE': {
          const slot = p.colorLine.find((c) => c.uid === payload.uid);
          if (slot) {
            slot.faceUp = !slot.faceUp;
            this.addLog(`🛠 [手動] ${p.name} のカラーカードを${slot.faceUp ? '表向き' : '裏向き'}にしました。`);
          }
          break;
        }
        case 'MOVE_COLOR_TO_RAINBOW': {
          const idx = p.colorLine.findIndex((c) => c.uid === payload.uid);
          if (idx >= 0) {
            const [slot] = p.colorLine.splice(idx, 1);
            slot.faceUp = true;
            p.rainbowArea.push(slot);
            this.addLog(`🛠 [手動] ${p.name} のカラーカードをにじエリアへ移動しました。`);
            this.checkRainbowVictory();
          }
          break;
        }
        case 'RETURN_RAINBOW_TO_LINE': {
          const idx = p.rainbowArea.findIndex((c) => c.uid === payload.uid);
          if (idx >= 0) {
            const [slot] = p.rainbowArea.splice(idx, 1);
            slot.faceUp = false;
            slot.peekedBy = [false, false];
            p.colorLine.push(slot);
            this.addLog(`🛠 [手動] ${p.name} のにじエリアから1枚をカラーラインへ戻しました。`);
          }
          break;
        }
        case 'SHUFFLE_DECK': {
          this.shuffleArray(p.deck);
          this.addLog(`🛠 [手動] ${p.name} の山札をシャッフルしました。`);
          break;
        }
      }
      this.emit();
    }
  }

  N.GameEngine = GameEngine;
})(window);
