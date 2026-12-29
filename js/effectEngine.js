// ハイブリッド自動効果エンジン（公式総合ルール ver.1.00 準拠・条件付き効果＆拡張アクション対応）
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  // effectCode 文字列をパースして効果オブジェクト配列を返す
  // 書式: "TIMING(param)[cond]:ACTION(arg1,arg2);..."
  // 例: "ON_PLAY[LOG>=20]:SP_CALL();TRIGGER(R|G):LOCK_COLOR_CALL(1)"
  N.parseEffectCode = function (effectCode) {
    if (!effectCode || typeof effectCode !== 'string') return [];
    const chunks = effectCode
      .split(/[;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const parsed = [];
    chunks.forEach((chunk) => {
      // [条件]内のコロンを誤分割しないよう、タイミング部(任意パラメータ＋任意[条件])とアクション部を正規表現で分離
      const pairMatch = chunk.match(/^([A-Z_]+(?:\([^)]*\))?(?:\[[^\]]*\])?)\s*:\s*(.+)$/i);
      if (!pairMatch) return;
      const timingRaw = pairMatch[1].trim();
      const actionRaw = pairMatch[2].trim();

      // タイミング + 任意(param) + 任意[condition] を抽出
      const tMatch = timingRaw.match(/^([A-Z_]+)(?:\(([^)]*)\))?(?:\[([^\]]*)\])?$/i);
      if (!tMatch) return;
      const timing = tMatch[1].toUpperCase();
      const timingParam = tMatch[2] ? tMatch[2].trim().toUpperCase() : '';
      const condition = tMatch[3] ? tMatch[3].trim() : '';

      // アクション名と引数を抽出
      const aMatch = actionRaw.match(/^([A-Z0-9_]+)(?:\(([^)]*)\))?$/i);
      if (!aMatch) return;
      const action = aMatch[1].toUpperCase();
      const args = aMatch[2]
        ? aMatch[2]
            .split(',')
            .map((a) => a.trim())
            .filter((a) => a !== '')
        : [];

      parsed.push({
        timing,
        timingParam,
        condition,
        action,
        args,
        raw: chunk
      });
    });

    return parsed;
  };

  // 条件式の評価（満たさない場合は false、デッキ公開系条件はその場で公開＆デッキ下戻しを実行）
  function checkCondition(engine, pIdx, sourceInst, cond, extra) {
    if (!cond) return true;
    const s = engine.state;
    const p = s.players[pIdx];
    const opp = s.players[1 - pIdx];
    const up = cond.toUpperCase();

    if (up === 'OPP_ALL_COLOR_UP') {
      return opp.colorLine.every((sl) => sl.faceUp);
    }
    if (up === 'PLAYED_THIS_TURN') {
      return Boolean(sourceInst && sourceInst.playedThisTurn);
    }
    if (up === 'SELF_RESTED') {
      return Boolean(sourceInst && sourceInst.rested);
    }
    if (up === 'OWN_TURN') {
      return s.activePlayer === pIdx;
    }
    if (up === 'OPP_TURN') {
      return s.activePlayer !== pIdx;
    }
    if (up.startsWith('LOG>=')) {
      const n = parseInt(up.slice(5), 10) || 0;
      return p.log.length >= n;
    }
    if (up.startsWith('RAINBOW>=')) {
      const n = parseInt(up.slice(9), 10) || 0;
      return p.rainbowArea.length >= n;
    }
    if (up.startsWith('ALLY_TAG>=')) {
      // 例: ALLY_TAG>=3:#JK
      const m = cond.match(/^ALLY_TAG>=(\d+):(.+)$/i);
      if (!m) return false;
      const need = parseInt(m[1], 10) || 1;
      const tag = m[2].trim();
      const cnt = p.field.filter((c) => (c.card.tags || []).some((t) => t === tag || t === `#${tag}`)).length;
      return cnt >= need;
    }
    if (up.startsWith('LOG_TAG>=')) {
      // 例: LOG_TAG>=4:#弾丸
      const m = cond.match(/^LOG_TAG>=(\d+):(.+)$/i);
      if (!m) return false;
      const need = parseInt(m[1], 10) || 1;
      const tag = m[2].trim();
      const cnt = p.log.filter((c) => c.card.type === 'LIVER' && (c.card.tags || []).some((t) => t === tag || t === `#${tag}`)).length;
      return cnt >= need;
    }
    if (up.startsWith('ACTOR_TAG:')) {
      const tag = cond.slice(10).trim();
      const actorCard = extra && extra.actorCard;
      return Boolean(actorCard && (actorCard.tags || []).some((t) => t === tag || t === `#${tag}`));
    }
    if (up.startsWith('ACTOR_LV=')) {
      const needLv = parseInt(up.slice(9), 10);
      const actorCard = extra && extra.actorCard;
      return Boolean(actorCard && actorCard.lv === needLv);
    }
    if (up.startsWith('ACTOR_LV>=')) {
      const needLv = parseInt(up.slice(10), 10);
      const actorCard = extra && extra.actorCard;
      return Boolean(actorCard && actorCard.lv >= needLv);
    }
    if (up.startsWith('DEAD_TAG:')) {
      const tag = cond.slice(9).trim();
      const deadCard = extra && extra.deadCard;
      return Boolean(deadCard && (deadCard.tags || []).some((t) => t === tag || t === `#${tag}`));
    }
    if (up.startsWith('DEAD_NAME:')) {
      const name = cond.slice(10).trim();
      const deadCard = extra && extra.deadCard;
      return Boolean(deadCard && deadCard.name.includes(name));
    }
    if (up.startsWith('HAS_ALLY_NAME:')) {
      const names = cond.slice(14).split('|').map((x) => x.trim()).filter(Boolean);
      return p.field.some((c) => names.some((nm) => c.card.name.includes(nm)));
    }
    if (up.startsWith('LOG_HAS_ALL:')) {
      // 例: LOG_HAS_ALL:家長むぎ|伏見ガク|夕陽リリ
      const names = cond.slice(12).split('|').map((x) => x.trim()).filter(Boolean);
      return names.every((nm) => p.log.some((c) => c.card.type === 'LIVER' && c.card.name.includes(nm)));
    }
    if (up.includes('&')) {
      // 複数条件のAND結合（例: OPP_ALL_COLOR_UP&ACTOR_TAG:#エンカウンター）
      const parts = cond.split('&').map((x) => x.trim()).filter(Boolean);
      return parts.every((part) => checkCondition(engine, pIdx, sourceInst, part, extra));
    }
    if (up === 'SAME_LV3' || up === 'ALL_LV3') {
      if (p.deck.length < 3) return false;
      const revealed = p.deck.splice(0, 3);
      const lvs = revealed.map((c) => ((c.card.effectCode || '').includes('TREAT_LV3_IN_DECK') ? 3 : c.card.lv));
      p.deck.push(...revealed);
      const ok = up === 'ALL_LV3' ? lvs.every((lv) => lv === 3) : lvs.every((lv) => lv === lvs[0]);
      engine.addLog(`🔍 [${p.name}] 山札の上3枚を公開（Lv: ${lvs.join('/')}）→ ${ok ? '条件達成！' : '不成立'}（デッキの下へ）`);
      return ok;
    }
    if (up.startsWith('HAND_COST=')) {
      const need = parseInt(up.slice(10), 10) || 1;
      if (p.hand.length < need) return false;
      for (let i = 0; i < need; i++) {
        const dropped = p.hand.pop();
        if (dropped) p.log.push(dropped);
      }
      engine.addLog(`💸 [${p.name}] 効果コストとして手札を${need}枚ログに置いた。`);
      return true;
    }
    if (up === 'SELF_LOG_COST') {
      if (!sourceInst) return false;
      const inFieldIdx = p.field.findIndex((c) => c.uid === sourceInst.uid);
      if (inFieldIdx >= 0) {
        engine.addLog(`♻ [${p.name}] ${sourceInst.card.name} を効果コストとしてログに置いた。`);
        engine.sendOwnFieldCardToLogByEffect(pIdx, sourceInst);
        return true;
      }
      if (p.stage && p.stage.uid === sourceInst.uid) {
        const st = p.stage;
        p.stage = null;
        engine.resetCardForZoneLeave(pIdx, st);
        p.log.push(st);
        engine.addLog(`♻ [${p.name}] ステージ ${st.card.name} を効果コストとしてログに置いた。`);
        return true;
      }
      return false;
    }
    if (up.startsWith('ALLY_LOG_COST')) {
      // 例: ALLY_LOG_COST または ALLY_LOG_COST:#特異性
      const filter = cond.includes(':') ? cond.slice(cond.indexOf(':') + 1).trim() : '';
      const cands = p.field.filter((c) => (!sourceInst || c.uid !== sourceInst.uid) && matchesFilter(c.card, filter));
      if (cands.length === 0) return false;
      // 最もパワーが低い味方（ヨコ優先）をコストにする
      const pick = [...cands].sort((a, b) => (a.rested ? 0 : 1) - (b.rested ? 0 : 1) || (a.card.power || 0) - (b.card.power || 0))[0];
      engine.addLog(`♻ [${p.name}] 効果コストとして ${pick.card.name} をログに置いた。`);
      engine.sendOwnFieldCardToLogByEffect(pIdx, pick);
      return true;
    }

    return true;
  }

  // 名前・タグ・種別でのカード一致フィルタ（"|" 区切りのOR指定対応）
  function matchesFilter(card, filterStr) {
    if (!filterStr) return true;
    const raw = filterStr.trim();
    if (!raw || raw === 'ANY' || raw === '*') return true;
    const parts = raw.split('|').map((x) => x.trim()).filter(Boolean);
    return parts.some((f) => {
      if (f === 'EVENT' || f === 'LIVER' || f === 'STAGE') {
        return card.type === f;
      }
      if (f.startsWith('#')) {
        return (card.tags || []).some((t) => t === f);
      }
      return card.name.includes(f) || (card.tags || []).some((t) => t === `#${f}`);
    });
  }

  N.EffectEngine = {
    getEffectsForTiming(cardDef, timing, extra) {
      if (!cardDef || !cardDef.effectCode) return [];
      const list = N.parseEffectCode(cardDef.effectCode);
      return list.filter((eff) => {
        if (eff.timing !== timing) return false;
        if (timing === 'TRIGGER' && extra && extra.color) {
          if (!eff.timingParam || eff.timingParam === 'ANY') return true;
          const colors = eff.timingParam.split(/[|/,]/).map(N.normalizeColor).filter(Boolean);
          return colors.includes(extra.color);
        }
        return true;
      });
    },

    // 常時効果（STATIC）によるパワー補正合計を計算
    calcStaticPowerBonus(state, playerIndex, targetInstance) {
      const p = state.players[playerIndex];
      let bonus = 0;

      const checkSource = (inst) => {
        if (!inst || !inst.card) return;
        const effects = this.getEffectsForTiming(inst.card, 'STATIC');
        effects.forEach((eff) => {
          const val = parseInt(eff.args[0], 10) || 0;
          if (eff.action === 'BUFF_ALL_ALLIES') {
            bonus += val;
          } else if (eff.action === 'BUFF_SELF' && targetInstance && inst.uid === targetInstance.uid) {
            bonus += val;
          } else if (eff.action === 'BUFF_SELF_COND_ALLY_LV3' && targetInstance && inst.uid === targetInstance.uid) {
            const tm = (inst.card.effectText || '').match(/#([^\s「」『』、。]+?)(?=を持つ|か#|を|の|\s|$)/);
            const reqTag = eff.args[1] || (tm ? `#${tm[1]}` : '');
            if (p.field.some((c) => c.card.lv >= 3 && (!reqTag || matchesFilter(c.card, reqTag)))) bonus += val;
          } else if (eff.action === 'BUFF_OTHER_ALLIES_OWN_TURN' && targetInstance && inst.uid !== targetInstance.uid) {
            if (state.activePlayer === playerIndex) bonus += val;
          } else if (eff.action === 'BUFF_OTHER_ALLIES_OPP_TURN_RESTED' && targetInstance && inst.uid !== targetInstance.uid) {
            const tm = (inst.card.effectText || '').match(/#([^\s「」『』、。]+?)(?=を持つ|か#|を|の|\s|$)/);
            const reqTag = eff.args[1] || (tm ? `#${tm[1]}` : '');
            const exclMatch = (inst.card.effectText || '').match(/「([^」]+)」以外/);
            const exclName = exclMatch ? exclMatch[1] : '';
            const nameOk = !exclName || !targetInstance.card.name.includes(exclName);
            const tagOk = !reqTag || matchesFilter(targetInstance.card, reqTag);
            if (state.activePlayer !== playerIndex && inst.rested && nameOk && tagOk) bonus += val;
          }
        });
      };

      checkSource(p.channel);
      if (p.stage) checkSource(p.stage);
      p.field.forEach(checkSource);

      return bonus;
    },

    enqueueAndRun(engine, playerIndex, sourceInstance, timing, extra) {
      if (!sourceInstance || !sourceInstance.card) return;
      const effects = this.getEffectsForTiming(sourceInstance.card, timing, extra);
      if (effects.length === 0) return;

      effects.forEach((eff) => {
        engine.state.effectQueue.push({
          playerIndex,
          sourceUid: sourceInstance.uid,
          sourceName: sourceInstance.card.name,
          sourceCard: sourceInstance.card,
          effect: eff,
          extra: extra || {}
        });
      });

      this.processQueue(engine);
    },

    processQueue(engine) {
      const state = engine.state;
      while (state.effectQueue.length > 0 && !state.pendingChoice && state.phase !== 'GAME_OVER') {
        const item = state.effectQueue.shift();
        this.executeSingle(engine, item);
      }
    },

    executeSingle(engine, item) {
      const state = engine.state;
      const pIdx = item.playerIndex;
      const oppIdx = 1 - pIdx;
      const player = state.players[pIdx];
      const opp = state.players[oppIdx];
      const eff = item.effect;
      const numArg = parseInt(eff.args[0], 10) || 0;
      const numArg2 = parseInt(eff.args[1], 10) || 0;
      const isCpu = player.isCpu;

      const findSource = () => {
        const inField = player.field.find((c) => c.uid === item.sourceUid);
        if (inField) return inField;
        if (player.stage && player.stage.uid === item.sourceUid) return player.stage;
        if (player.channel && player.channel.uid === item.sourceUid) return player.channel;
        return null;
      };

      const srcInst = findSource();
      // 【ターン1回】(ONCE) 判定
      if (eff.timingParam === 'ONCE' && srcInst && srcInst.activatedThisTurn) {
        return;
      }
      // 条件チェック（満たさなければスキップ。ただし「それ以外の場合〜」分岐があるカードは実行）
      if (!checkCondition(engine, pIdx, srcInst, eff.condition, item.extra)) {
        const txt = (item.sourceCard && item.sourceCard.effectText) || '';
        if (eff.condition.toUpperCase() === 'SAME_LV3' && txt.includes('それ以外の場合、相手のカラーカード1枚を表にする')) {
          const hidden = opp.colorLine.filter((slot) => !slot.faceUp);
          if (hidden.length > 0) {
            const sl = hidden[0];
            sl.faceUp = true;
            const colInfo = N.COLORS[sl.color];
            engine.addLog(`✨ [${player.name}] ${item.sourceName} の効果（不成立分岐）: 相手のカラーカードを表にした（【${colInfo ? colInfo.name : sl.color}】）！`);
            if (oppIdx !== state.activePlayer) {
              N.EffectEngine.enqueueAndRun(engine, oppIdx, opp.channel, 'TRIGGER', { color: sl.color });
              if (opp.stage) N.EffectEngine.enqueueAndRun(engine, oppIdx, opp.stage, 'TRIGGER', { color: sl.color });
              opp.field.forEach((f) => N.EffectEngine.enqueueAndRun(engine, oppIdx, f, 'TRIGGER', { color: sl.color }));
            }
          }
        }
        return;
      }
      if (eff.timingParam === 'ONCE' && srcInst) {
        srcInst.activatedThisTurn = true;
      }

      const logPrefix = `✨ [${player.name}] ${item.sourceName} の効果: `;

      // 相手ライバーをログ送りにする共通ヘルパー（効果耐性 effectDestroyImmune を尊重）
      const tryDestroyEnemy = (target) => {
        if (!target) return false;
        if (target.effectDestroyImmune) {
          engine.addLog(`${logPrefix}${target.card.name} は相手の効果によってログに置かれない！`);
          return false;
        }
        opp.field = opp.field.filter((c) => c.uid !== target.uid);
        engine.resetCardForZoneLeave(oppIdx, target);
        opp.log.push(target);
        return true;
      };

      // 相手のカラーカードを表にする共通ヘルパー（非ターンプレイヤーならトリガー発動）
      const revealOppColorSlot = (slot) => {
        if (!slot || slot.faceUp) return;
        slot.faceUp = true;
        const colInfo = N.COLORS[slot.color];
        engine.addLog(`${logPrefix}相手のカラーカードを表にした（【${colInfo ? colInfo.name : slot.color}】）！`);
        if (oppIdx !== state.activePlayer) {
          N.EffectEngine.enqueueAndRun(engine, oppIdx, opp.channel, 'TRIGGER', { color: slot.color });
          if (opp.stage) N.EffectEngine.enqueueAndRun(engine, oppIdx, opp.stage, 'TRIGGER', { color: slot.color });
          opp.field.forEach((f) => N.EffectEngine.enqueueAndRun(engine, oppIdx, f, 'TRIGGER', { color: slot.color }));
        }
      };

      switch (eff.action) {
        case 'BLOCKER':
        case 'TREAT_LV3_IN_DECK':
        case 'DOUBLE_EVENT_COST':
        case 'CANCEL_ATTACK_SELF_LOG':
        case 'CANCEL_FIRST_ATTACK_ALLY_LOG':
        case 'BUFF_ATTACKED_ALLY':
        case 'CANCEL_CC_REVEAL_MY_COLOR':
        case 'CANCEL_FIRST_CC_DEBI_LOG':
        case 'REPLACE_DESTROY_HAND':
        case 'BUFF_SELF_COND_ALLY_LV3':
        case 'BUFF_OTHER_ALLIES_OWN_TURN':
        case 'BUFF_OTHER_ALLIES_OPP_TURN_RESTED':
          break;

        case 'SP_CALL': {
          const caller = srcInst || (item.extra && player.field.find((c) => c.uid === item.extra.actorUid));
          if (!caller) break;
          // テキストに「裏のカラーカード」とある場合のみ裏限定（4発の弾丸・葛葉040）、それ以外は表裏どちらでも選択可
          const hiddenOnly = Boolean(item.sourceCard && (item.sourceCard.effectText || '').includes('裏のカラーカード'));
          const pool = hiddenOnly ? opp.colorLine.filter((s) => !s.faceUp) : opp.colorLine;
          if (pool.length === 0) break;
          if (isCpu || pool.length === 1) {
            engine.executeSpCall(pIdx, caller, pool.length === 1 ? pool[0].uid : null, hiddenOnly);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: SPコールする相手の${hiddenOnly ? '裏向き' : ''}カラーカードを選択`,
              options: pool.map((sl) => ({ uid: sl.uid, card: null, label: `相手のカラーライン #${opp.colorLine.indexOf(sl) + 1}${sl.faceUp ? ` (${N.COLORS[sl.color]?.name}・表)` : ' (裏)'}` })),
              count: 1,
              onResolve: (uids) => {
                if (uids[0]) engine.executeSpCall(pIdx, caller, uids[0], hiddenOnly);
              }
            };
          }
          break;
        }

        case 'DRAW': {
          const n = Math.max(1, numArg);
          const drawn = engine.drawCards(pIdx, n, true);
          engine.addLog(`${logPrefix}${drawn}枚ドロー。`);
          break;
        }

        case 'DRAW_TO': {
          const target = Math.max(1, numArg || 5);
          const need = Math.max(0, target - player.hand.length);
          if (need > 0) {
            const drawn = engine.drawCards(pIdx, need, true);
            engine.addLog(`${logPrefix}手札が${target}枚になるように${drawn}枚ドロー。`);
          }
          break;
        }

        case 'DRAW_PUT_TOP': {
          const n = Math.max(1, numArg);
          const allowBottom = Boolean(item.sourceCard && (item.sourceCard.effectText || '').includes('デッキの上か下に置く'));
          const drawn = engine.drawCards(pIdx, n, true);
          if (state.phase === 'GAME_OVER' || player.hand.length === 0) break;
          const putCount = Math.min(n, player.hand.length);
          if (isCpu) {
            // 手品の準備など上下選択可の場合は不要札をデッキ下へ、通常は上へ
            const chosen = [];
            for (let i = 0; i < putCount; i++) {
              const card = player.hand.pop();
              if (card) chosen.push(card);
            }
            if (allowBottom) {
              player.deck.push(...chosen);
              engine.addLog(`${logPrefix}${drawn}枚引き、手札${putCount}枚をデッキの下に置いた。`);
            } else {
              chosen.forEach((c) => player.deck.unshift(c));
              engine.addLog(`${logPrefix}${drawn}枚引き、手札${putCount}枚をデッキの上に置いた。`);
            }
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: デッキの${allowBottom ? '上か下' : '上'}に置く手札を${putCount}枚選択`,
              options: player.hand.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: putCount,
              onResolve: (uids) => {
                const moved = [];
                uids.forEach((uid) => {
                  const idx = player.hand.findIndex((c) => c.uid === uid);
                  if (idx >= 0) {
                    const [c] = player.hand.splice(idx, 1);
                    moved.push(c);
                  }
                });
                if (allowBottom && moved.length > 0) {
                  state.pendingChoice = {
                    type: 'SELECT_CARD',
                    playerIndex: pIdx,
                    title: `${item.sourceName}: 選んだ${moved.length}枚の置き先を選択`,
                    options: [
                      { uid: '__TOP__', card: null, label: '⬆ デッキの上に置く' },
                      { uid: '__BOTTOM__', card: null, label: '⬇ デッキの下に置く' }
                    ],
                    count: 1,
                    onResolve: (dir) => {
                      if (dir && dir[0] === '__BOTTOM__') {
                        player.deck.push(...moved);
                        engine.addLog(`${logPrefix}${drawn}枚引き、手札${moved.length}枚をデッキの下に置いた。`);
                      } else {
                        moved.forEach((c) => player.deck.unshift(c));
                        engine.addLog(`${logPrefix}${drawn}枚引き、手札${moved.length}枚をデッキの上に置いた。`);
                      }
                    }
                  };
                } else {
                  moved.forEach((c) => player.deck.unshift(c));
                  engine.addLog(`${logPrefix}${drawn}枚引き、手札${moved.length}枚をデッキの上に置いた。`);
                }
              }
            };
          }
          break;
        }

        case 'BUFF_SELF': {
          if (srcInst) {
            srcInst.tempPower += numArg;
            engine.addLog(`${logPrefix}自身のパワー +${numArg}。`);
          }
          break;
        }

        case 'BUFF_ALL_ALLIES': {
          player.field.forEach((c) => {
            c.tempPower += numArg;
          });
          engine.addLog(`${logPrefix}味方ライバー全員のパワー +${numArg}。`);
          break;
        }

        case 'BUFF_ALLY': {
          if (player.field.length === 0) break;
          if (player.field.length === 1 || isCpu) {
            const target = [...player.field].sort((a, b) => engine.getEffectivePower(pIdx, b) - engine.getEffectivePower(pIdx, a))[0];
            target.tempPower += numArg;
            engine.addLog(`${logPrefix}${target.card.name} のパワー +${numArg}。`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: パワー+${numArg}する味方ライバーを選択`,
              options: player.field.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(pIdx, c)})` })),
              count: 1,
              onResolve: (uids) => {
                const t = player.field.find((c) => c.uid === uids[0]);
                if (t) {
                  t.tempPower += numArg;
                  engine.addLog(`${logPrefix}${t.card.name} のパワー +${numArg}。`);
                }
              }
            };
          }
          break;
        }

        case 'BUFF_ALLY_7000': {
          const baseVal = numArg || 3000;
          const highVal = numArg2 || 5000;
          const cands = player.field.filter((c) => c.uid !== item.sourceUid);
          if (cands.length === 0) break;
          const apply = (t) => {
            const add = (t.card.power || 0) >= 7000 ? highVal : baseVal;
            t.tempPower += add;
            engine.addLog(`${logPrefix}${t.card.name} のパワー +${add}！`);
          };
          if (cands.length === 1 || isCpu) {
            const pick = cands.find((c) => (c.card.power || 0) >= 7000) || cands[0];
            apply(pick);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: パワー+${baseVal}（元P7000以上なら+${highVal}）する味方を選択`,
              options: cands.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (元P:${c.card.power})` })),
              count: 1,
              onResolve: (uids) => {
                const t = cands.find((c) => c.uid === uids[0]);
                if (t) apply(t);
              }
            };
          }
          break;
        }

        case 'DEBUFF_ENEMY': {
          if (opp.field.length === 0) break;
          if (opp.field.length === 1 || isCpu) {
            const target = [...opp.field].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a))[0];
            target.tempPower -= numArg;
            engine.addLog(`${logPrefix}相手の ${target.card.name} のパワー -${numArg}。`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: パワー-${numArg}する相手ライバーを選択`,
              options: opp.field.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: 1,
              onResolve: (uids) => {
                const t = opp.field.find((c) => c.uid === uids[0]);
                if (t) {
                  t.tempPower -= numArg;
                  engine.addLog(`${logPrefix}相手の ${t.card.name} のパワー -${numArg}。`);
                }
              }
            };
          }
          break;
        }

        case 'DEBUFF_ENEMY_KILL': {
          const val = numArg || 10000;
          const maxLv = numArg2 > 0 ? numArg2 : 99;
          const cands = opp.field.filter((c) => c.card.lv <= maxLv);
          if (cands.length === 0) break;
          const apply = (t) => {
            t.tempPower -= val;
            const after = engine.getEffectivePower(oppIdx, t);
            engine.addLog(`${logPrefix}相手の ${t.card.name} のパワー -${val}（現在 ${after}）。`);
            if (after <= 0 && tryDestroyEnemy(t)) {
              engine.addLog(`${logPrefix}パワーが0以下になったため ${t.card.name} をログに送った！`);
            }
          };
          if (cands.length === 1 || isCpu) {
            const pick = [...cands].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a))[0];
            apply(pick);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: パワー-${val}（0以下でログ送り）するLv${maxLv}以下の相手を選択`,
              options: cands.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv}/P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: 1,
              onResolve: (uids) => {
                const t = cands.find((c) => c.uid === uids[0]);
                if (t) apply(t);
              }
            };
          }
          break;
        }

        case 'REST_ENEMY': {
          const candidates = opp.field.filter((c) => !c.rested);
          if (candidates.length === 0) break;
          const n = Math.min(Math.max(1, numArg), candidates.length);
          if (candidates.length <= n || isCpu) {
            candidates.slice(0, n).forEach((t) => {
              t.rested = true;
              engine.addLog(`${logPrefix}相手の ${t.card.name} をヨコ向きにした。`);
            });
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ヨコにする相手ライバーを${n}体選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: n,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const t = opp.field.find((c) => c.uid === uid);
                  if (t) {
                    t.rested = true;
                    engine.addLog(`${logPrefix}相手の ${t.card.name} をヨコ向きにした。`);
                  }
                });
              }
            };
          }
          break;
        }

        case 'STAND_SELF': {
          if (srcInst) {
            const wasRested = srcInst.rested;
            srcInst.rested = false;
            engine.addLog(`${logPrefix}${srcInst.card.name} をタテ向きに戻した！`);
            if (wasRested) N.EffectEngine.enqueueAndRun(engine, pIdx, srcInst, 'ON_STAND');
          }
          break;
        }

        case 'STAND_ALLY': {
          const filter = eff.args[1] || '';
          const txt = (item.sourceCard && item.sourceCard.effectText) || '';
          const exclMatch = txt.match(/「([^」]+)」以外/);
          const exclName = exclMatch ? exclMatch[1] : '';
          // フォールバック禁止：フィルタ条件・同名除外を厳密に満たす味方ヨコライバーのみ対象
          const candidates = player.field.filter((c) => {
            if (!c.rested || c.uid === item.sourceUid) return false;
            if (exclName && c.card.name.includes(exclName)) return false;
            if (filter && !matchesFilter(c.card, filter)) return false;
            return true;
          });
          if (candidates.length === 0) break;
          const n = Math.min(Math.max(1, numArg), candidates.length);
          if (candidates.length <= n || isCpu) {
            candidates.slice(0, n).forEach((t) => {
              t.rested = false;
              engine.addLog(`${logPrefix}${t.card.name} をタテ向きにした。`);
              N.EffectEngine.enqueueAndRun(engine, pIdx, t, 'ON_STAND');
            });
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: タテにする味方ライバーを${n}体選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: n,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const t = player.field.find((c) => c.uid === uid);
                  if (t) {
                    const wasRested = t.rested;
                    t.rested = false;
                    engine.addLog(`${logPrefix}${t.card.name} をタテ向きにした。`);
                    if (wasRested) N.EffectEngine.enqueueAndRun(engine, pIdx, t, 'ON_STAND');
                  }
                });
              }
            };
          }
          break;
        }

        case 'FREEZE_ENEMY':
        case 'FREEZE_ENEMY_LV': {
          const maxLv = eff.action === 'FREEZE_ENEMY_LV' ? (numArg > 0 ? numArg : 99) : 99;
          const n = eff.action === 'FREEZE_ENEMY' ? Math.max(1, numArg) : 1;
          const candidates = opp.field.filter((c) => c.rested && c.card.lv <= maxLv);
          if (candidates.length === 0) break;
          const pickCnt = Math.min(n, candidates.length);
          if (candidates.length <= pickCnt || isCpu) {
            const sorted = [...candidates].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a));
            sorted.slice(0, pickCnt).forEach((t) => {
              t.frozen = true;
              engine.addLog(`${logPrefix}相手の ${t.card.name} は次のスタートフェイズにタテにならない！`);
            });
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 次ターン復帰不可にする相手ヨコライバーを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv}/P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: pickCnt,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const t = opp.field.find((c) => c.uid === uid);
                  if (t) {
                    t.frozen = true;
                    engine.addLog(`${logPrefix}相手の ${t.card.name} は次のスタートフェイズにタテにならない！`);
                  }
                });
              }
            };
          }
          break;
        }

        case 'LOCK_COLOR_CALL':
        case 'LOCK_ALL_ACTIONS':
        case 'LOCK_BLOCKER': {
          const txt = (item.sourceCard && item.sourceCard.effectText) || '';
          const notColorMatch = txt.match(/\(([ROYGBIV])\)の色を持たない/);
          const exclColor = notColorMatch ? notColorMatch[1] : '';
          const lockPool = opp.field.filter((c) => {
            if (!exclColor) return true;
            const cols = c.tempAllColors ? N.COLOR_ORDER : c.card.colors || [];
            return !cols.includes(exclColor);
          });
          if (lockPool.length === 0) break;
          const n = Math.min(Math.max(1, numArg), lockPool.length);
          const lockBlockerToo = eff.action === 'LOCK_ALL_ACTIONS' && txt.includes('ブロッカー');
          const applyLock = (t) => {
            if (eff.action === 'LOCK_COLOR_CALL') {
              t.cantColorCall = true;
              engine.addLog(`${logPrefix}このターン中、相手の ${t.card.name} はカラーコールできない！`);
            } else if (eff.action === 'LOCK_BLOCKER') {
              t.cantBlock = true;
              engine.addLog(`${logPrefix}このターン中、相手の ${t.card.name} はブロッカーを発動できない！`);
            } else {
              t.cantAttack = true;
              t.cantColorCall = true;
              if (lockBlockerToo) t.cantBlock = true;
              engine.addLog(`${logPrefix}このターン中、相手の ${t.card.name} は攻撃・カラーコール${lockBlockerToo ? '・ブロッカー' : ''}不可！`);
            }
          };
          if (lockPool.length <= n || isCpu) {
            const sorted = [...lockPool].sort((a, b) => (a.rested ? 1 : 0) - (b.rested ? 1 : 0) || engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a));
            sorted.slice(0, n).forEach(applyLock);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 行動を制限する相手ライバーを選択`,
              options: lockPool.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: n,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const t = opp.field.find((c) => c.uid === uid);
                  if (t) applyLock(t);
                });
              }
            };
          }
          break;
        }

        case 'ALL_COLORS_SELF': {
          if (srcInst) {
            srcInst.tempAllColors = true;
            engine.addLog(`${logPrefix}このターン中、${srcInst.card.name} はすべての色（7色）を得た！`);
          }
          break;
        }

        case 'ALL_COLORS_ALLY': {
          const filter = eff.args[0] || '';
          const pool = player.field.filter((c) => matchesFilter(c.card, filter));
          if (pool.length === 0) break;
          if (pool.length === 1 || isCpu) {
            const pick = pool.find((c) => !c.rested) || pool[0];
            pick.tempAllColors = true;
            engine.addLog(`${logPrefix}このターン中、${pick.card.name} はすべての色（7色）を得た！`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 全7色を得る味方ライバーを選択`,
              options: pool.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name}` })),
              count: 1,
              onResolve: (uids) => {
                const t = player.field.find((c) => c.uid === uids[0]);
                if (t) {
                  t.tempAllColors = true;
                  engine.addLog(`${logPrefix}このターン中、${t.card.name} はすべての色（7色）を得た！`);
                }
              }
            };
          }
          break;
        }

        case 'GRANT_EFFECT_IMMUNE': {
          if (srcInst) {
            srcInst.effectDestroyImmune = true;
            engine.addLog(`${logPrefix}このターン中、${srcInst.card.name} は相手の効果によってログに置かれない！`);
          }
          break;
        }

        case 'SEND_ENEMY_TO_LOG': {
          const maxP = numArg > 0 ? numArg : Infinity;
          const cnt = Math.max(1, numArg2 || 1);
          const restedOnly = Boolean(item.sourceCard && (item.sourceCard.effectText || '').includes('ヨコのライバー'));
          const candidates = opp.field.filter((c) => engine.getEffectivePower(oppIdx, c) <= maxP && (!restedOnly || c.rested));
          if (candidates.length === 0) break;
          const pickCnt = Math.min(cnt, candidates.length);
          if (candidates.length <= pickCnt || isCpu) {
            const targets = [...candidates].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a)).slice(0, pickCnt);
            targets.forEach((target) => {
              if (tryDestroyEnemy(target)) engine.addLog(`${logPrefix}相手の ${target.card.name} をログに送った！`);
            });
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログに送る相手ライバーを${pickCnt}体選択${maxP < Infinity ? ` (P${maxP}以下)` : ''}`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: pickCnt,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const t = opp.field.find((c) => c.uid === uid);
                  if (t && tryDestroyEnemy(t)) engine.addLog(`${logPrefix}相手の ${t.card.name} をログに送った！`);
                });
              }
            };
          }
          break;
        }

        case 'SEND_ENEMY_LV_TO_LOG': {
          const maxLv = numArg > 0 ? numArg : 99;
          const restedOnly = numArg2 === 1;
          const candidates = opp.field.filter((c) => c.card.lv <= maxLv && (!restedOnly || c.rested));
          if (candidates.length === 0) break;
          if (candidates.length === 1 || isCpu) {
            const target = [...candidates].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a))[0];
            if (tryDestroyEnemy(target)) engine.addLog(`${logPrefix}相手の ${target.card.name} をログに送った！`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログに送るLv${maxLv}以下${restedOnly ? 'のヨコ' : ''}相手ライバーを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv}/P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: 1,
              onResolve: (uids) => {
                const t = opp.field.find((c) => c.uid === uids[0]);
                if (t && tryDestroyEnemy(t)) engine.addLog(`${logPrefix}相手の ${t.card.name} をログに送った！`);
              }
            };
          }
          break;
        }

        case 'DESTROY_ALL_ENEMIES': {
          const targets = [...opp.field];
          let cnt = 0;
          targets.forEach((t) => {
            if (tryDestroyEnemy(t)) cnt++;
          });
          engine.addLog(`${logPrefix}相手のライバー ${cnt}体をすべてログに送った！`);
          break;
        }

        case 'DESTROY_ALL_LIVERS': {
          const myTargets = [...player.field];
          myTargets.forEach((t) => {
            engine.sendOwnFieldCardToLogByEffect(pIdx, t);
          });
          const oppTargets = [...opp.field];
          oppTargets.forEach((t) => tryDestroyEnemy(t));
          engine.addLog(`${logPrefix}お互いのフィールドのライバーすべてをログに送った！`);
          break;
        }

        case 'SEND_ENEMY_TO_SET': {
          const maxLv = numArg > 0 ? numArg : 99;
          const candidates = opp.field.filter((c) => c.card.lv <= maxLv);
          if (candidates.length === 0) break;
          const apply = (t) => {
            opp.field = opp.field.filter((c) => c.uid !== t.uid);
            engine.resetCardForZoneLeave(oppIdx, t);
            if (opp.setCard) {
              opp.log.push(t);
              engine.addLog(`${logPrefix}相手のセットエリアに既にカードがあるため、${t.card.name} をログに送った！`);
            } else {
              opp.setCard = t;
              engine.addLog(`${logPrefix}相手の ${t.card.name} をセットエリアに置いた！`);
            }
          };
          if (candidates.length === 1 || isCpu) {
            const pick = [...candidates].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a))[0];
            apply(pick);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 相手のセットエリアへ送るLv${maxLv}以下ライバーを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => {
                const t = candidates.find((c) => c.uid === uids[0]);
                if (t) apply(t);
              }
            };
          }
          break;
        }

        case 'BOUNCE_ENEMY':
        case 'BOUNCE_ENEMY_LV': {
          const maxLv = eff.action === 'BOUNCE_ENEMY_LV' ? (numArg > 0 ? numArg : 99) : 99;
          const n = eff.action === 'BOUNCE_ENEMY' ? Math.max(1, numArg) : 1;
          const candidates = opp.field.filter((c) => c.card.lv <= maxLv);
          if (candidates.length === 0) break;
          const pickCnt = Math.min(n, candidates.length);
          if (candidates.length <= pickCnt || isCpu) {
            const targets = [...candidates].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a)).slice(0, pickCnt);
            targets.forEach((t) => {
              opp.field = opp.field.filter((c) => c.uid !== t.uid);
              engine.resetCardForZoneLeave(oppIdx, t);
              opp.hand.push(t);
              engine.addLog(`${logPrefix}相手の ${t.card.name} を手札に戻した！`);
            });
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 手札に戻す相手ライバーを${pickCnt}体選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv}/P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: pickCnt,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const idx = opp.field.findIndex((c) => c.uid === uid);
                  if (idx >= 0) {
                    const [rem] = opp.field.splice(idx, 1);
                    engine.resetCardForZoneLeave(oppIdx, rem);
                    opp.hand.push(rem);
                    engine.addLog(`${logPrefix}相手の ${rem.card.name} を手札に戻した！`);
                  }
                });
              }
            };
          }
          break;
        }

        case 'SELF_BOUNCE': {
          if (!srcInst) break;
          const idx = player.field.findIndex((c) => c.uid === srcInst.uid);
          if (idx >= 0) {
            const [rem] = player.field.splice(idx, 1);
            engine.resetCardForZoneLeave(pIdx, rem);
            player.hand.push(rem);
            engine.addLog(`${logPrefix}${rem.card.name} を手札に戻した。`);
          }
          break;
        }

        case 'SALVAGE_LOG': {
          const candidates = player.log.filter((c) => c.uid !== item.sourceUid);
          if (candidates.length === 0) break;
          const n = Math.min(Math.max(1, numArg), candidates.length);
          if (isCpu) {
            const ranked = [...candidates].sort((a, b) => {
              const va = (a.card.type === 'LIVER' ? 20 : 5) + (a.card.power || 0) / 500 + (a.card.colors || []).length * 3;
              const vb = (b.card.type === 'LIVER' ? 20 : 5) + (b.card.power || 0) / 500 + (b.card.colors || []).length * 3;
              return vb - va;
            });
            ranked.slice(0, n).forEach((card) => {
              player.log = player.log.filter((c) => c.uid !== card.uid);
              player.hand.push(card);
              engine.addLog(`${logPrefix}ログから ${card.card.name} を回収。`);
            });
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログから手札に戻すカードを${n}枚選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: n,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const idx = player.log.findIndex((c) => c.uid === uid);
                  if (idx >= 0) {
                    const [card] = player.log.splice(idx, 1);
                    player.hand.push(card);
                    engine.addLog(`${logPrefix}ログから ${card.card.name} を手札に戻した。`);
                  }
                });
              }
            };
          }
          break;
        }

        case 'PEEK_TOP':
        case 'PEEK_TOP_FILTER': {
          const n = Math.min(Math.max(1, numArg), player.deck.length);
          if (n === 0) break;
          const filter = eff.args[1] || '';
          const txt = (item.sourceCard && item.sourceCard.effectText) || '';
          const topCards = player.deck.splice(0, n);

          // 1) 社築 BP01-049：1枚手札・1枚ログ・残りデッキ上
          if (txt.includes('1枚を手札に加え、1枚をログに置き、残りをデッキの上に置く')) {
            const finishYashiro = (handUid) => {
              const picked = topCards.find((c) => c.uid === handUid) || topCards[0];
              const rest = topCards.filter((c) => c.uid !== picked.uid);
              player.hand.push(picked);
              if (rest.length >= 1) player.log.push(rest[0]);
              if (rest.length >= 2) player.deck.unshift(...rest.slice(1));
              engine.addLog(`${logPrefix}山札上${n}枚から ${picked.card.name} を手札に加え、${rest[0] ? rest[0].card.name + 'をログに置き、' : ''}残りをデッキの上に置いた。`);
              engine.checkDeckOutVictory();
            };
            if (isCpu) {
              finishYashiro(topCards[0].uid);
            } else {
              state.pendingChoice = {
                type: 'SELECT_CARD',
                playerIndex: pIdx,
                title: `${item.sourceName}: 手札に加える1枚を選択（他1枚ログ・残りデッキ上）`,
                options: topCards.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
                count: 1,
                onResolve: (uids) => finishYashiro(uids[0])
              };
            }
            break;
          }

          // 2) 魔使マオ BP01-112：1枚手札・1枚デッキ上・残りデッキ下
          if (txt.includes('1枚を手札に加え、1枚をデッキの上に置き、残りをデッキの下に置く')) {
            const finishMao = (handUid) => {
              const picked = topCards.find((c) => c.uid === handUid) || topCards[0];
              const rest = topCards.filter((c) => c.uid !== picked.uid);
              player.hand.push(picked);
              if (rest.length >= 1) player.deck.unshift(rest[0]);
              if (rest.length >= 2) player.deck.push(...rest.slice(1));
              engine.addLog(`${logPrefix}山札上${n}枚から ${picked.card.name} を手札に加え、1枚をデッキの上、残りを下に置いた。`);
              engine.checkDeckOutVictory();
            };
            if (isCpu) {
              finishMao(topCards[0].uid);
            } else {
              state.pendingChoice = {
                type: 'SELECT_CARD',
                playerIndex: pIdx,
                title: `${item.sourceName}: 手札に加える1枚を選択（他1枚デッキ上・残り下）`,
                options: topCards.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
                count: 1,
                onResolve: (uids) => finishMao(uids[0])
              };
            }
            break;
          }

          // 3) 掴み取るためのステージ BP01-119：残りをデッキの上＋その後手札1枚をデッキの上へ
          const restToTop = txt.includes('残りを好きな順番でデッキの上に置く');
          const thenPutHandTop = txt.includes('その後、自分の手札1枚をデッキの上に置く');
          // 魔界ノりりむ BP01-079 の「イベントか『卯月コウ』のライバー」種別厳密判定
          const isEventOrLiver = txt.includes('イベントか') && txt.includes('のライバー');
          const validCards = filter
            ? topCards.filter((c) => {
                if (isEventOrLiver) {
                  if (c.card.type === 'EVENT') return true;
                  return c.card.type === 'LIVER' && matchesFilter(c.card, filter.replace(/EVENT\|?/g, ''));
                }
                return matchesFilter(c.card, filter);
              })
            : topCards;

          const putBackRest = (restArr) => {
            if (restToTop) player.deck.unshift(...restArr);
            else player.deck.push(...restArr);
          };
          const handleHandPutTop = () => {
            if (!thenPutHandTop || player.hand.length === 0) {
              engine.checkDeckOutVictory();
              return;
            }
            if (isCpu) {
              const card = player.hand.pop();
              if (card) player.deck.unshift(card);
              engine.addLog(`${logPrefix}手札1枚をデッキの上に置いた。`);
              engine.checkDeckOutVictory();
            } else {
              state.pendingChoice = {
                type: 'SELECT_CARD',
                playerIndex: pIdx,
                title: `${item.sourceName}: デッキの上に置く手札を1枚選択`,
                options: player.hand.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
                count: 1,
                onResolve: (hUids) => {
                  const hIdx = player.hand.findIndex((c) => c.uid === hUids[0]);
                  if (hIdx >= 0) {
                    const [hc] = player.hand.splice(hIdx, 1);
                    player.deck.unshift(hc);
                    engine.addLog(`${logPrefix}手札から ${hc.card.name} をデッキの上に置いた。`);
                  }
                  engine.checkDeckOutVictory();
                }
              };
            }
          };

          if (validCards.length === 0) {
            putBackRest(topCards);
            engine.addLog(`${logPrefix}山札の上${n}枚に条件（${filter}）一致カードがなく、デッキの${restToTop ? '上' : '下'}へ置いた。`);
            handleHandPutTop();
            break;
          }
          if (isCpu) {
            // CPUは表向きカラー一致・皇女の威光/除去イベント・高Lv多色ライバーを優先ピックアップ
            const knownOppCols = new Set(opp.colorLine.filter((sl) => sl.faceUp || sl.peekedBy[pIdx]).map((sl) => sl.color));
            const scoreCard = (inst) => {
              const c = inst.card;
              let sc = (c.lv || 0) * 8 + (c.colors || []).length * 10 + (c.power || 0) / 800;
              if (c.id === 'NJ-BP01-088') sc += 45; // 皇女の威光
              if (c.type === 'EVENT' && (c.effectCode || '').includes('SEND_ENEMY')) sc += 25;
              if ((c.colors || []).some((col) => knownOppCols.has(col))) sc += 30;
              if (c.type === 'LIVER' && c.lv >= 4 && (c.tags || []).includes('#カーニバル')) sc += 25;
              return sc;
            };
            const pick = [...validCards].sort((a, b) => scoreCard(b) - scoreCard(a))[0];
            const rest = topCards.filter((c) => c.uid !== pick.uid);
            player.hand.push(pick);
            putBackRest(rest);
            engine.addLog(`${logPrefix}山札の上から${n}枚を見て1枚手札に加えた。`);
            handleHandPutTop();
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 山札の上${n}枚から1枚手札に加える${filter ? ` (${filter})` : ''}`,
              options: validCards.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => {
                const pickedUid = uids[0];
                const rest = [];
                topCards.forEach((c) => {
                  if (c.uid === pickedUid) {
                    player.hand.push(c);
                    engine.addLog(`${logPrefix}${c.card.name} を手札に加えた。`);
                  } else {
                    rest.push(c);
                  }
                });
                putBackRest(rest);
                handleHandPutTop();
              }
            };
          }
          break;
        }

        case 'PEEK_TOP_TO_SET': {
          const n = Math.min(Math.max(1, numArg || 3), player.deck.length);
          if (n === 0) break;
          const topCards = player.deck.splice(0, n);
          const placeToSet = (pickedUid) => {
            topCards.forEach((c) => {
              if (c.uid === pickedUid) {
                if (player.setCard) player.log.push(player.setCard);
                player.setCard = c;
                engine.addLog(`${logPrefix}山札の上${n}枚から1枚をセットエリアに置いた。`);
              } else {
                player.deck.push(c);
              }
            });
            engine.checkDeckOutVictory();
          };
          if (isCpu) {
            // CPUは#カーニバルLv4〜5（皇女の威光用）を最優先、なければ高Lv多色ライバーをセット
            const scoreSet = (inst) => {
              const c = inst.card;
              let sc = (c.lv || 0) * 14 + (c.colors || []).length * 6 + (c.power || 0) / 1000;
              if (c.type === 'LIVER' && c.lv >= 4 && (c.tags || []).includes('#カーニバル')) sc += 120;
              return sc;
            };
            const best = [...topCards].sort((a, b) => scoreSet(b) - scoreSet(a))[0];
            placeToSet(best.uid);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 山札の上${n}枚からセットエリアに置く1枚を選択`,
              options: topCards.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => placeToSet(uids[0])
            };
          }
          break;
        }

        case 'PEEK_TOP_DEPLOY': {
          const n = Math.min(Math.max(1, numArg || 3), player.deck.length);
          const maxLv = numArg2 > 0 ? numArg2 : 99;
          const txt = (item.sourceCard && item.sourceCard.effectText) || '';
          const textTagMatch = txt.match(/#([^\s「」『』、。]+?)(?=を持つ|か#|を|の|\s|$)/);
          const filter = eff.args[2] || (textTagMatch ? `#${textTagMatch[1]}` : '');
          const srcTags = (item.sourceCard && item.sourceCard.tags) || [];
          const requireSameTag = filter === 'SAME_TAG' || txt.includes('同じ#');
          // テキストに「ヨコで登場」とある場合のみヨコ登場（夜見SD04-013）、それ以外はタテ登場（勝負師の祈り等）
          const deployRested = txt.includes('ヨコで登場');
          if (n === 0) break;
          const topCards = player.deck.splice(0, n);
          const valid = topCards.filter((c) => {
            if (c.card.type !== 'LIVER' || c.card.lv > maxLv) return false;
            if (filter && filter !== 'SAME_TAG' && !matchesFilter(c.card, filter)) return false;
            if (requireSameTag && srcTags.length > 0 && !(c.card.tags || []).some((t) => srcTags.includes(t))) return false;
            return true;
          });
          if (valid.length === 0 || player.field.length >= N.RULES.FIELD_LIMIT) {
            player.deck.push(...topCards);
            engine.addLog(`${logPrefix}山札の上${n}枚から登場できるライバーがいませんでした。`);
            break;
          }
          const doDeploy = (uid) => {
            topCards.forEach((c) => {
              if (c.uid === uid && player.field.length < N.RULES.FIELD_LIMIT) {
                c.rested = deployRested;
                c.playedThisTurn = true;
                c.tempPower = 0;
                player.field.push(c);
                engine.addLog(`${logPrefix}山札から ${c.card.name} を${deployRested ? 'ヨコ' : 'タテ'}で登場させた！`);
                N.EffectEngine.enqueueAndRun(engine, pIdx, c, 'ON_PLAY');
                engine.triggerAllyPlay(pIdx, c);
              } else {
                player.deck.push(c);
              }
            });
            engine.checkDeckOutVictory();
          };
          if (isCpu) {
            doDeploy(valid[0].uid);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 山札の上${n}枚から${deployRested ? 'ヨコ' : 'タテ'}で登場させるLv${maxLv}以下ライバーを選択`,
              options: valid.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv}/P${c.card.power})` })),
              count: 1,
              onResolve: (uids) => doDeploy(uids[0])
            };
          }
          break;
        }

        case 'PEEK_TOP_BUFF_SELF': {
          const n = Math.min(Math.max(1, numArg || 3), player.deck.length);
          if (n === 0 || !srcInst) break;
          const revealed = player.deck.splice(0, n);
          const totalPower = revealed.reduce((sum, c) => sum + (c.card.type === 'LIVER' ? c.card.power || 0 : 0), 0);
          player.deck.push(...revealed);
          srcInst.tempPower += totalPower;
          engine.addLog(`${logPrefix}山札の上${n}枚を公開（合計パワー +${totalPower}）し、デッキの下へ置いた！`);
          break;
        }

        case 'PEEK_COLOR': {
          const hidden = opp.colorLine.filter((slot) => !slot.faceUp && !slot.peekedBy[pIdx]);
          if (hidden.length === 0) break;
          const n = Math.min(Math.max(1, numArg), hidden.length);
          if (hidden.length <= n || isCpu) {
            hidden.slice(0, n).forEach((slot) => {
              slot.peekedBy[pIdx] = true;
              const colInfo = N.COLORS[slot.color];
              engine.addLog(`${logPrefix}相手の裏向きカラーを確認した${!isCpu ? `（${colInfo ? colInfo.name : slot.color}）` : ''}。`);
            });
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 確認する相手の裏向きカラーを${n}枚選択`,
              options: hidden.map((slot) => ({ uid: slot.uid, card: null, label: `相手のカラーライン #${opp.colorLine.indexOf(slot) + 1}（裏向き）` })),
              count: n,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const slot = opp.colorLine.find((s) => s.uid === uid);
                  if (slot) {
                    slot.peekedBy[pIdx] = true;
                    const colInfo = N.COLORS[slot.color];
                    engine.addLog(`${logPrefix}相手のカラーライン #${opp.colorLine.indexOf(slot) + 1} を確認した（${colInfo ? colInfo.name : slot.color}）！`);
                  }
                });
              }
            };
          }
          break;
        }

        case 'REVEAL_OPP_COLOR': {
          const hidden = opp.colorLine.filter((slot) => !slot.faceUp);
          if (hidden.length === 0) break;
          const txt = (item.sourceCard && item.sourceCard.effectText) || '';

          // シェリン・バーガンディ BP01-011：色宣言→裏カラー1枚表→的中時タテ＆パワー+2000
          if (txt.includes('色を1つ宣言し')) {
            const resolveShellin = (declaredCol, slot) => {
              if (!slot || slot.faceUp) return;
              const decName = N.COLORS[declaredCol]?.name || declaredCol;
              engine.addLog(`${logPrefix}色【${decName}】を宣言！`);
              revealOppColorSlot(slot);
              if (slot.color === declaredCol && srcInst) {
                const wasRested = srcInst.rested;
                srcInst.rested = false;
                srcInst.tempPower += 2000;
                engine.addLog(`${logPrefix}宣言的中！${srcInst.card.name} をタテにし、このターン中パワー +2000！`);
                if (wasRested) N.EffectEngine.enqueueAndRun(engine, pIdx, srcInst, 'ON_STAND');
              }
            };
            if (isCpu) {
              // まだ表になっていない残り色のうち1色を宣言（覗き見済みなら的中させる）
              const peeked = hidden.find((sl) => sl.peekedBy && sl.peekedBy[pIdx]);
              if (peeked) {
                resolveShellin(peeked.color, peeked);
              } else {
                const knownColors = new Set([
                  ...opp.rainbowArea.map((s) => s.color),
                  ...opp.colorLine.filter((s) => s.faceUp).map((s) => s.color)
                ]);
                const unknownColors = N.COLOR_ORDER.filter((c) => !knownColors.has(c));
                const guess = unknownColors[0] || N.COLOR_ORDER[0];
                resolveShellin(guess, hidden[0]);
              }
            } else {
              state.pendingChoice = {
                type: 'SELECT_CARD',
                playerIndex: pIdx,
                title: `${item.sourceName}: 宣言する色を1つ選択`,
                options: N.COLOR_ORDER.map((col) => ({ uid: col, card: null, label: `🎨 ${N.COLORS[col]?.name || col}` })),
                count: 1,
                onResolve: (colUids) => {
                  const declared = colUids[0] || N.COLOR_ORDER[0];
                  if (hidden.length === 1) {
                    resolveShellin(declared, hidden[0]);
                  } else {
                    state.pendingChoice = {
                      type: 'SELECT_CARD',
                      playerIndex: pIdx,
                      title: `${item.sourceName}: 表向きにする相手の裏カラーを1枚選択（宣言: ${N.COLORS[declared]?.name}）`,
                      options: hidden.map((slot) => ({ uid: slot.uid, card: null, label: `相手のカラーライン #${opp.colorLine.indexOf(slot) + 1}` })),
                      count: 1,
                      onResolve: (sUids) => {
                        const sl = opp.colorLine.find((s) => s.uid === sUids[0]);
                        if (sl) resolveShellin(declared, sl);
                      }
                    };
                  }
                }
              };
            }
            break;
          }

          const n = Math.min(Math.max(1, numArg), hidden.length);
          if (hidden.length <= n || isCpu) {
            hidden.slice(0, n).forEach(revealOppColorSlot);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 表向きにする相手の裏向きカラーを${n}枚選択`,
              options: hidden.map((slot) => ({ uid: slot.uid, card: null, label: `相手のカラーライン #${opp.colorLine.indexOf(slot) + 1}` })),
              count: n,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const slot = opp.colorLine.find((s) => s.uid === uid);
                  if (slot && !slot.faceUp) revealOppColorSlot(slot);
                });
              }
            };
          }
          break;
        }

        case 'REVEAL_BOTH_COLOR': {
          const oppHidden = opp.colorLine.find((s) => !s.faceUp);
          if (oppHidden) revealOppColorSlot(oppHidden);
          const myHidden = player.colorLine.find((s) => !s.faceUp);
          if (myHidden) {
            myHidden.faceUp = true;
            engine.addLog(`${logPrefix}自分のカラーカードも1枚表になった（【${N.COLORS[myHidden.color]?.name || myHidden.color}】）。`);
          }
          break;
        }

        case 'OPP_REVEAL_MY_COLOR': {
          const n = Math.max(1, numArg);
          const hidden = player.colorLine.filter((s) => !s.faceUp);
          hidden.slice(0, n).forEach((sl) => {
            sl.faceUp = true;
            engine.addLog(`${logPrefix}自分の裏向きカラーカードが表になった（【${N.COLORS[sl.color]?.name || sl.color}】）。`);
          });
          break;
        }

        case 'FLIP_COLOR_DOWN': {
          const faceUps = player.colorLine.filter((s) => s.faceUp);
          if (faceUps.length === 0) break;
          const n = Math.min(Math.max(1, numArg), faceUps.length);
          faceUps.slice(0, n).forEach((s) => {
            s.faceUp = false;
            s.peekedBy = [false, false];
            engine.addLog(`${logPrefix}自分の表向きカラーカードを1枚裏向きに戻した。`);
          });
          break;
        }

        case 'DEPLOY_FROM_LOG':
        case 'DEPLOY_FROM_LOG_RESTED': {
          const maxLv = eff.args[0] !== undefined ? parseInt(eff.args[0], 10) : 99;
          const filter = eff.args[1] || '';
          const rested = eff.action === 'DEPLOY_FROM_LOG_RESTED';
          const txt = (item.sourceCard && item.sourceCard.effectText) || '';

          // 月夜にかかる魔法 BP01-028：合計Lv4以下になるように「でびでび・でびる」と「鷹宮リオン」1枚ずつまで登場
          if (txt.includes('Lvの合計が4以下になるように')) {
            const debis = player.log.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && c.card.name.includes('でびでび・でびる'));
            const rions = player.log.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && c.card.name.includes('鷹宮リオン'));
            const pairs = [];
            debis.forEach((d) => {
              pairs.push([d]);
              rions.forEach((r) => {
                if (d.card.lv + r.card.lv <= maxLv) pairs.push([d, r]);
              });
            });
            rions.forEach((r) => pairs.push([r]));
            if (pairs.length === 0 || player.field.length >= N.RULES.FIELD_LIMIT) break;
            const deployPair = (list) => {
              list.forEach((card) => {
                if (player.field.length >= N.RULES.FIELD_LIMIT) return;
                player.log = player.log.filter((c) => c.uid !== card.uid);
                card.rested = false;
                card.playedThisTurn = true;
                card.tempPower = 0;
                player.field.push(card);
                engine.addLog(`${logPrefix}ログから ${card.card.name}（Lv${card.card.lv}）を登場させた！`);
                N.EffectEngine.enqueueAndRun(engine, pIdx, card, 'ON_PLAY');
                engine.triggerAllyPlay(pIdx, card);
              });
            };
            if (isCpu || pairs.length === 1) {
              const best = [...pairs].sort((a, b) => {
                const pa = a.reduce((s, x) => s + (x.card.power || 0) + 1500, 0);
                const pb = b.reduce((s, x) => s + (x.card.power || 0) + 1500, 0);
                return pb - pa;
              })[0];
              deployPair(best);
            } else {
              state.pendingChoice = {
                type: 'SELECT_CARD',
                playerIndex: pIdx,
                title: `${item.sourceName}: 合計Lv${maxLv}以下になるよう登場させる組み合わせを選択`,
                options: pairs.map((pr, idx) => ({
                  uid: `PAIR_${idx}`,
                  card: pr[0].card,
                  label: pr.map((x) => `${x.card.name}(Lv${x.card.lv})`).join(' ＋ ')
                })),
                count: 1,
                onResolve: (uids) => {
                  const idx = parseInt((uids[0] || '').replace('PAIR_', ''), 10);
                  if (pairs[idx]) deployPair(pairs[idx]);
                }
              };
            }
            break;
          }

          const candidates = player.log.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && matchesFilter(c.card, filter));
          if (candidates.length === 0 || player.field.length >= N.RULES.FIELD_LIMIT) break;
          const deploy = (card) => {
            player.log = player.log.filter((c) => c.uid !== card.uid);
            card.rested = rested;
            card.playedThisTurn = true;
            card.tempPower = 0;
            player.field.push(card);
            engine.addLog(`${logPrefix}ログから ${card.card.name} を${rested ? 'ヨコ' : 'タテ'}で登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, card, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, card);
            engine.triggerAllyPlay(pIdx, card);
          };
          if (isCpu || candidates.length === 1) {
            const best = [...candidates].sort((a, b) => {
              const va = (a.card.power || 0) / 500 + (a.card.colors || []).length * 6 + ((a.card.effectCode || '').includes('ON_STAND') || (a.card.effectCode || '').includes('ON_PLAY') ? 12 : 0);
              const vb = (b.card.power || 0) / 500 + (b.card.colors || []).length * 6 + ((b.card.effectCode || '').includes('ON_STAND') || (b.card.effectCode || '').includes('ON_PLAY') ? 12 : 0);
              return vb - va;
            })[0];
            deploy(best);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログから${rested ? 'ヨコ' : 'タテ'}で登場させるLv${maxLv}以下のライバーを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv}/P${c.card.power})` })),
              count: 1,
              onResolve: (uids) => {
                const c = player.log.find((x) => x.uid === uids[0]);
                if (c && player.field.length < N.RULES.FIELD_LIMIT) deploy(c);
              }
            };
          }
          break;
        }

        case 'DEPLOY_FROM_HAND': {
          const maxLv = eff.args[0] !== undefined ? parseInt(eff.args[0], 10) : 99;
          const rested = numArg2 === 1;
          const candidates = player.hand.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv);
          if (candidates.length === 0 || player.field.length >= N.RULES.FIELD_LIMIT) break;
          const deploy = (card) => {
            player.hand = player.hand.filter((c) => c.uid !== card.uid);
            card.rested = rested;
            card.playedThisTurn = true;
            card.tempPower = 0;
            player.field.push(card);
            engine.addLog(`${logPrefix}手札から ${card.card.name} を${rested ? 'ヨコ' : 'タテ'}で登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, card, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, card);
          };
          if (isCpu || candidates.length === 1) {
            deploy(candidates[0]);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 手札から登場させるLv${maxLv}以下のライバーを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv}/P${c.card.power})` })),
              count: 1,
              onResolve: (uids) => {
                const c = player.hand.find((x) => x.uid === uids[0]);
                if (c && player.field.length < N.RULES.FIELD_LIMIT) deploy(c);
              }
            };
          }
          break;
        }

        case 'DEPLOY_FROM_DECK': {
          const maxLv = eff.args[0] !== undefined ? parseInt(eff.args[0], 10) : 99;
          const filter = eff.args[1] || '';
          const candidates = player.deck.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && matchesFilter(c.card, filter));
          if (candidates.length === 0 || player.field.length >= N.RULES.FIELD_LIMIT) {
            engine.shuffleArray(player.deck);
            break;
          }
          const deploy = (card) => {
            player.deck = player.deck.filter((c) => c.uid !== card.uid);
            engine.shuffleArray(player.deck);
            card.rested = false;
            card.playedThisTurn = true;
            card.tempPower = 0;
            player.field.push(card);
            engine.addLog(`${logPrefix}山札から ${card.card.name} を登場させ、山札をシャッフルした！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, card, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, card);
            engine.checkDeckOutVictory();
          };
          if (isCpu || candidates.length === 1) {
            deploy(candidates[0]);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 山札から登場させるLv${maxLv}以下のライバーを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => {
                const c = player.deck.find((x) => x.uid === uids[0]);
                if (c && player.field.length < N.RULES.FIELD_LIMIT) deploy(c);
              }
            };
          }
          break;
        }

        case 'CAST_LOG_EVENT': {
          const maxLv = eff.args[0] !== undefined ? parseInt(eff.args[0], 10) : 99;
          const filter = eff.args[1] || '';
          const candidates = player.log.filter((c) => c.uid !== item.sourceUid && c.card.type === 'EVENT' && c.card.lv <= maxLv && matchesFilter(c.card, filter));
          if (candidates.length === 0) break;
          const castEv = (ev) => {
            player.log = player.log.filter((c) => c.uid !== ev.uid);
            player.deck.push(ev);
            engine.addLog(`${logPrefix}ログからイベント ${ev.card.name} を無料発動し、デッキの下へ置いた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, ev, 'ON_EVENT');
          };
          if (isCpu || candidates.length === 1) {
            castEv(candidates[candidates.length - 1]);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログから無料発動するLv${maxLv}以下のイベントを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => {
                const ev = player.log.find((x) => x.uid === uids[0]);
                if (ev) castEv(ev);
              }
            };
          }
          break;
        }

        case 'MILL_CAST_EVENT': {
          const tag = eff.args[0] || '';
          const txt = (item.sourceCard && item.sourceCard.effectText) || '';
          if (player.deck.length === 0) break;
          engine.shuffleArray(player.deck);
          const top = player.deck.shift();
          player.log.push(top);
          engine.addLog(`${logPrefix}山札をシャッフルし、上の ${top.card.name} をログに置いた。`);
          if (top.card.type === 'EVENT' && matchesFilter(top.card, tag)) {
            engine.addLog(`${logPrefix}条件一致！イベント ${top.card.name} を無料発動！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, top, 'ON_EVENT');
          } else if (txt.includes('「椎名唯華」のライバーの場合、登場させる') && top.card.type === 'LIVER' && top.card.name.includes('椎名唯華') && player.field.length < N.RULES.FIELD_LIMIT) {
            // 霊の導き BP01-055：椎名唯華のライバーなら登場
            player.log.pop();
            top.rested = false;
            top.playedThisTurn = true;
            top.tempPower = 0;
            player.field.push(top);
            engine.addLog(`${logPrefix}「椎名唯華」のライバーがめくれたためそのまま登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, top, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, top);
          } else if (txt.includes('「霊の導き」のイベント1枚を手札に加えてもよい')) {
            // 椎名唯華 Lv5 BP01-043：それ以外の場合、ログの「霊の導き」1枚を手札回収
            const guideIdx = player.log.findIndex((c) => c.card.type === 'EVENT' && c.card.name.includes('霊の導き'));
            if (guideIdx >= 0) {
              const [guide] = player.log.splice(guideIdx, 1);
              player.hand.push(guide);
              engine.addLog(`${logPrefix}不成立分岐：ログから ${guide.card.name} を手札に加えた！`);
            }
          }
          engine.checkDeckOutVictory();
          break;
        }

        case 'MILL_LOG_DEPLOY': {
          const maxLv = eff.args[0] !== undefined ? parseInt(eff.args[0], 10) : 99;
          const filter = eff.args[1] || '';
          const srcTags = (item.sourceCard && item.sourceCard.tags) || [];
          const requireSameTag = filter === 'SAME_TAG' || (item.sourceCard && (item.sourceCard.effectText || '').includes('同じ#'));
          if (player.deck.length === 0) break;
          const top = player.deck.shift();
          player.log.push(top);
          engine.addLog(`${logPrefix}山札の上から ${top.card.name} をログに置いた。`);
          const tagOk = (!filter || filter === 'SAME_TAG' || matchesFilter(top.card, filter)) &&
            (!requireSameTag || srcTags.length === 0 || (top.card.tags || []).some((t) => srcTags.includes(t)));
          if (top.card.type === 'LIVER' && top.card.lv <= maxLv && tagOk && player.field.length < N.RULES.FIELD_LIMIT) {
            player.log.pop();
            top.rested = false;
            top.playedThisTurn = true;
            player.field.push(top);
            engine.addLog(`${logPrefix}条件一致！${top.card.name} をそのまま登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, top, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, top);
          }
          engine.checkDeckOutVictory();
          break;
        }

        case 'STAGE_CHARGE_REVIVE': {
          const need = Math.max(1, numArg || 3);
          const maxLv = numArg2 > 0 ? numArg2 : 4;
          const filter = eff.args[2] || '';
          if (!srcInst || player.deck.length === 0) break;
          srcInst.underCards = srcInst.underCards || [];
          const top = player.deck.shift();
          srcInst.underCards.push(top);
          engine.addLog(`${logPrefix}山札の上1枚を ${srcInst.card.name} の下に置いた（計 ${srcInst.underCards.length}/${need}枚）。`);
          if (srcInst.underCards.length >= need) {
            const under = srcInst.underCards.splice(0);
            if (player.stage && player.stage.uid === srcInst.uid) {
              player.stage = null;
              player.deck.push(srcInst, ...under);
            }
            engine.addLog(`${logPrefix}下のカードが${need}枚に到達！デッキ下に戻し、ログからライバーを復活！`);
            const cands = player.log.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && matchesFilter(c.card, filter));
            if (cands.length > 0 && player.field.length < N.RULES.FIELD_LIMIT) {
              const rev = cands[cands.length - 1];
              player.log = player.log.filter((c) => c.uid !== rev.uid);
              rev.rested = false;
              rev.playedThisTurn = true;
              player.field.push(rev);
              engine.addLog(`${logPrefix}ログから ${rev.card.name} を登場させた！`);
              N.EffectEngine.enqueueAndRun(engine, pIdx, rev, 'ON_PLAY');
              engine.triggerAllyPlay(pIdx, rev);
            }
          }
          engine.checkDeckOutVictory();
          break;
        }

        case 'STAGE_HAND_CHARGE_DRAW': {
          const need = Math.max(1, numArg || 3);
          if (!srcInst || player.hand.length === 0) break;
          srcInst.underCards = srcInst.underCards || [];
          const doPut = (uid) => {
            const idx = player.hand.findIndex((c) => c.uid === uid);
            if (idx < 0) return;
            const [card] = player.hand.splice(idx, 1);
            srcInst.underCards.push(card);
            engine.drawCards(pIdx, 1, true);
            engine.addLog(`${logPrefix}手札1枚を下に置いて1ドロー（計 ${srcInst.underCards.length}/${need}枚）。`);
            if (srcInst.underCards.length >= need && state.phase !== 'GAME_OVER') {
              const under = srcInst.underCards.splice(0);
              if (player.stage && player.stage.uid === srcInst.uid) {
                player.stage = null;
                player.deck.push(srcInst, ...under);
              }
              engine.drawCards(pIdx, 1, true);
              engine.addLog(`${logPrefix}下のカードが${need}枚到達！デッキ下に戻してさらに1ドロー！`);
            }
          };
          if (isCpu) {
            doPut(player.hand[player.hand.length - 1].uid);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: このカードの下に置く手札を1枚選択`,
              options: player.hand.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => doPut(uids[0])
            };
          }
          break;
        }

        case 'CHANNEL_UNDER_DRAW5': {
          const need = Math.max(1, numArg || 3);
          const deadUid = item.extra && item.extra.deadUid;
          if (!srcInst || !deadUid) break;
          const idx = player.log.findIndex((c) => c.uid === deadUid);
          if (idx < 0) break;
          srcInst.activatedThisTurn = true;
          const [deadCard] = player.log.splice(idx, 1);
          srcInst.underCards = srcInst.underCards || [];
          srcInst.underCards.push(deadCard);
          engine.addLog(`${logPrefix}${deadCard.card.name} を ${srcInst.card.name} の下に置いた（計 ${srcInst.underCards.length}/${need}枚）。`);
          if (srcInst.underCards.length >= need) {
            const under = srcInst.underCards.splice(0);
            player.deck.push(...under);
            const needDraw = Math.max(0, 5 - player.hand.length);
            const drawn = engine.drawCards(pIdx, needDraw, true);
            engine.addLog(`${logPrefix}下のカードが${need}枚到達！デッキ下に戻し、手札5枚になるよう${drawn}枚ドロー！`);
          }
          break;
        }

        case 'SWAP_SET_HAND': {
          if (!player.setCard || player.hand.length === 0) break;
          const oldSet = player.setCard;
          player.setCard = null;
          player.hand.push(oldSet);
          if (isCpu) {
            // CPUは#カーニバルLv4〜5を最優先でセットエリアへ仕込む（皇女の威光コンボ用）
            const scoreSet = (inst) => {
              const c = inst.card;
              let sc = (c.lv || 0) * 14 + (c.colors || []).length * 5 + (c.power || 0) / 1000;
              if (c.type === 'LIVER' && c.lv >= 4 && (c.tags || []).includes('#カーニバル')) sc += 150;
              if (c.id === 'NJ-BP01-088') sc -= 80; // 皇女の威光は手札に残す
              return sc;
            };
            const best = [...player.hand].sort((a, b) => scoreSet(b) - scoreSet(a))[0];
            player.hand = player.hand.filter((c) => c.uid !== best.uid);
            player.setCard = best;
            engine.addLog(`${logPrefix}セットエリアと手札を入れ替えた。`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 新たにセットエリアに置く手札を1枚選択`,
              options: player.hand.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => {
                const idx = player.hand.findIndex((c) => c.uid === uids[0]);
                if (idx >= 0) {
                  const [c] = player.hand.splice(idx, 1);
                  player.setCard = c;
                  engine.addLog(`${logPrefix}セットエリアのカードを手札に戻し、新しく1枚セットした。`);
                }
              }
            };
          }
          break;
        }

        case 'DESTROY_SELF_IF_NOT_ALL_LV3': {
          if (player.deck.length < 3 || !srcInst) break;
          const revealed = player.deck.splice(0, 3);
          const lvs = revealed.map((c) => ((c.card.effectCode || '').includes('TREAT_LV3_IN_DECK') ? 3 : c.card.lv));
          player.deck.push(...revealed);
          if (!lvs.every((lv) => lv === 3)) {
            player.field = player.field.filter((c) => c.uid !== srcInst.uid);
            engine.resetCardForZoneLeave(pIdx, srcInst);
            player.log.push(srcInst);
            engine.addLog(`${logPrefix}山札上3枚（Lv:${lvs.join('/')}）にLv3以外があったため自身をログ送り。`);
          } else {
            engine.addLog(`${logPrefix}山札上3枚すべてLv3！${srcInst.card.name} はフィールドに残留！`);
          }
          break;
        }

        case 'SEARCH_TAG': {
          const query = (eff.args[0] || '').trim();
          const txt = (item.sourceCard && item.sourceCard.effectText) || '';
          const stageOnly = txt.includes('のステージ');
          const candidates = player.deck.filter((c) => matchesFilter(c.card, query) && (!stageOnly || c.card.type === 'STAGE'));
          if (candidates.length === 0) {
            engine.shuffleArray(player.deck);
            break;
          }
          if (isCpu) {
            const pick = candidates[0];
            player.deck = player.deck.filter((c) => c.uid !== pick.uid);
            player.hand.push(pick);
            engine.shuffleArray(player.deck);
            engine.addLog(`${logPrefix}山札から「${query}」のカードを1枚手札に加えた。`);
            engine.checkDeckOutVictory();
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 山札から「${query}」のカードを1枚選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => {
                const idx = player.deck.findIndex((c) => c.uid === uids[0]);
                if (idx >= 0) {
                  const [card] = player.deck.splice(idx, 1);
                  player.hand.push(card);
                  engine.shuffleArray(player.deck);
                  engine.addLog(`${logPrefix}${card.card.name} を手札に加え、山札をシャッフルした。`);
                  engine.checkDeckOutVictory();
                }
              }
            };
          }
          break;
        }

        case 'MILL_SELF': {
          const n = Math.min(Math.max(1, numArg), player.deck.length);
          for (let i = 0; i < n; i++) {
            const c = player.deck.shift();
            if (c) player.log.push(c);
          }
          engine.addLog(`${logPrefix}山札の上から${n}枚をログに送った。`);
          engine.checkDeckOutVictory();
          break;
        }

        case 'STAND_ALLY_LV': {
          // 指定Lv以下かつ任意フィルタの味方ヨコライバーをタテにする
          const maxLv = numArg >= 0 ? numArg : 99;
          const filter = eff.args[1] || '';
          const candidates = player.field.filter((c) => c.rested && c.uid !== item.sourceUid && c.card.lv <= maxLv && matchesFilter(c.card, filter));
          if (candidates.length === 0) break;
          const standOne = (t) => {
            t.rested = false;
            engine.addLog(`${logPrefix}${t.card.name} をタテ向きにした。`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, t, 'ON_STAND');
          };
          if (candidates.length === 1 || isCpu) {
            standOne(candidates[0]);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: タテにするLv${maxLv}以下の味方ライバーを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => {
                const t = player.field.find((c) => c.uid === uids[0]);
                if (t && t.rested) standOne(t);
              }
            };
          }
          break;
        }

        case 'BOUNCE_BATTLE_WINNER': {
          // 相手ターンバトル敗北時、勝った相手ライバーを手札に戻す
          const winnerUid = item.extra && item.extra.winnerUid;
          if (!winnerUid) break;
          const idx = opp.field.findIndex((c) => c.uid === winnerUid);
          if (idx >= 0) {
            const [rem] = opp.field.splice(idx, 1);
            engine.resetCardForZoneLeave(oppIdx, rem);
            opp.hand.push(rem);
            engine.addLog(`${logPrefix}バトルに勝利した相手の ${rem.card.name} を手札に戻した！`);
          }
          break;
        }

        case 'REVIVE_DEAD_ALLY_RESTED': {
          // バトルでログに置かれた味方ライバーをそのままヨコで復活
          const deadUid = item.extra && item.extra.deadUid;
          if (!deadUid || player.field.length >= N.RULES.FIELD_LIMIT) break;
          const idx = player.log.findIndex((c) => c.uid === deadUid);
          if (idx >= 0) {
            const [rev] = player.log.splice(idx, 1);
            rev.rested = true;
            rev.playedThisTurn = true;
            rev.tempPower = 0;
            player.field.push(rev);
            engine.addLog(`${logPrefix}ログの ${rev.card.name} をヨコで登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, rev, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, rev);
          }
          break;
        }

        case 'STAGE_UNDER_REVIVE': {
          // バトルで敗北した味方ライバーをステージの下へ置き、指定枚数以上で復活（あくまのす等）
          const need = Math.max(1, numArg || 3);
          const maxLv = numArg2 > 0 ? numArg2 : 3;
          const filter = eff.args[2] || '';
          const deadUid = item.extra && item.extra.deadUid;
          if (!srcInst || !deadUid) break;
          const idx = player.log.findIndex((c) => c.uid === deadUid);
          if (idx < 0) break;
          const [deadCard] = player.log.splice(idx, 1);
          srcInst.underCards = srcInst.underCards || [];
          srcInst.underCards.push(deadCard);
          engine.addLog(`${logPrefix}${deadCard.card.name} を ${srcInst.card.name} の下に置いた（計 ${srcInst.underCards.length}/${need}枚）。`);
          if (srcInst.underCards.length >= need) {
            if (player.stage && player.stage.uid === srcInst.uid) {
              player.stage = null;
              engine.resetCardForZoneLeave(pIdx, srcInst);
              player.log.push(srcInst);
            }
            const cands = player.log.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && matchesFilter(c.card, filter));
            if (cands.length > 0 && player.field.length < N.RULES.FIELD_LIMIT) {
              const rev = cands[cands.length - 1];
              player.log = player.log.filter((c) => c.uid !== rev.uid);
              rev.rested = true;
              rev.playedThisTurn = true;
              player.field.push(rev);
              engine.addLog(`${logPrefix}下のカードが${need}枚到達！ログから ${rev.card.name} をヨコで登場！`);
              N.EffectEngine.enqueueAndRun(engine, pIdx, rev, 'ON_PLAY');
              engine.triggerAllyPlay(pIdx, rev);
            }
          }
          break;
        }

        case 'DEPLOY_FROM_SET': {
          // セットエリアから指定Lv・条件のライバーを登場
          const maxLv = eff.args[0] !== undefined ? parseInt(eff.args[0], 10) : 99;
          const filter = eff.args[1] || '';
          const rested = parseInt(eff.args[2], 10) === 1;
          if (!player.setCard || player.field.length >= N.RULES.FIELD_LIMIT) break;
          const sc = player.setCard;
          if (sc.card.type === 'LIVER' && sc.card.lv <= maxLv && matchesFilter(sc.card, filter)) {
            player.setCard = null;
            sc.rested = rested;
            sc.playedThisTurn = true;
            sc.tempPower = 0;
            player.field.push(sc);
            engine.addLog(`${logPrefix}セットエリアから ${sc.card.name} を${rested ? 'ヨコ' : 'タテ'}で登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, sc, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, sc);
          }
          break;
        }

        case 'REVIVE_LOG_TO_SET': {
          // ログから指定Lv・条件のライバーをセットエリアへ置く
          const minLv = parseInt(eff.args[0], 10) || 0;
          const maxLv = parseInt(eff.args[1], 10) || 99;
          const filter = eff.args[2] || '';
          const cands = player.log.filter((c) => c.card.type === 'LIVER' && c.card.lv >= minLv && c.card.lv <= maxLv && matchesFilter(c.card, filter));
          if (cands.length === 0) break;
          const pick = cands[cands.length - 1];
          player.log = player.log.filter((c) => c.uid !== pick.uid);
          if (player.setCard) player.log.push(player.setCard);
          player.setCard = pick;
          engine.addLog(`${logPrefix}ログから ${pick.card.name} をセットエリアに置いた！`);
          break;
        }

        case 'DEPLOY_FROM_HAND_RAINBOW': {
          // 通常LvA以下、にじエリアN枚以上ならLvB以下の指定タグライバーを手札から登場（静凛 SD01-004）
          const lvLow = parseInt(eff.args[0], 10) || 1;
          const lvHigh = parseInt(eff.args[1], 10) || 2;
          const needRainbow = parseInt(eff.args[2], 10) || 5;
          const filter = eff.args[3] || '';
          const maxLv = player.rainbowArea.length >= needRainbow ? lvHigh : lvLow;
          const cands = player.hand.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && matchesFilter(c.card, filter));
          if (cands.length === 0 || player.field.length >= N.RULES.FIELD_LIMIT) break;
          const deploy = (card) => {
            player.hand = player.hand.filter((c) => c.uid !== card.uid);
            card.rested = false;
            card.playedThisTurn = true;
            card.tempPower = 0;
            player.field.push(card);
            engine.addLog(`${logPrefix}手札から ${card.card.name} を登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, card, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, card);
          };
          if (isCpu || cands.length === 1) {
            const best = [...cands].sort((a, b) => b.card.lv - a.card.lv || (b.card.power || 0) - (a.card.power || 0))[0];
            deploy(best);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 手札から登場させるLv${maxLv}以下のライバーを選択`,
              options: cands.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv}/P${c.card.power})` })),
              count: 1,
              onResolve: (uids) => {
                const c = player.hand.find((x) => x.uid === uids[0]);
                if (c && player.field.length < N.RULES.FIELD_LIMIT) deploy(c);
              }
            };
          }
          break;
        }

        case 'DEPLOY_FROM_LOG_RAINBOW_STAND': {
          // ログからLv以下を通常ヨコ、にじN枚以上ならタテで登場（笹木咲 SD03-005）
          const maxLv = parseInt(eff.args[0], 10) || 1;
          const needRainbow = parseInt(eff.args[1], 10) || 5;
          const filter = eff.args[2] || '';
          const rested = player.rainbowArea.length < needRainbow;
          const cands = player.log.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && matchesFilter(c.card, filter));
          if (cands.length === 0 || player.field.length >= N.RULES.FIELD_LIMIT) break;
          const deploy = (card) => {
            player.log = player.log.filter((c) => c.uid !== card.uid);
            card.rested = rested;
            card.playedThisTurn = true;
            card.tempPower = 0;
            player.field.push(card);
            engine.addLog(`${logPrefix}ログから ${card.card.name} を${rested ? 'ヨコ' : 'タテ'}で登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, card, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, card);
          };
          if (isCpu || cands.length === 1) {
            const best = [...cands].sort((a, b) => {
              const va = (a.card.power || 0) / 500 + (a.card.colors || []).length * 6 + ((a.card.effectCode || '').includes('ON_STAND') || (a.card.effectCode || '').includes('ON_PLAY') ? 12 : 0);
              const vb = (b.card.power || 0) / 500 + (b.card.colors || []).length * 6 + ((b.card.effectCode || '').includes('ON_STAND') || (b.card.effectCode || '').includes('ON_PLAY') ? 12 : 0);
              return vb - va;
            })[0];
            deploy(best);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログから${rested ? 'ヨコ' : 'タテ'}登場させるLv${maxLv}以下ライバーを選択`,
              options: cands.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => {
                const c = player.log.find((x) => x.uid === uids[0]);
                if (c && player.field.length < N.RULES.FIELD_LIMIT) deploy(c);
              }
            };
          }
          break;
        }

        case 'REVEAL_COLOR_MATCH_BUFF': {
          // 相手の裏カラーを1枚表にし、自身と同色なら自身パワー+val（石神のぞみ BP01-099）
          const bonus = numArg || 3000;
          const hidden = opp.colorLine.filter((s) => !s.faceUp);
          if (hidden.length === 0) break;
          const slot = hidden[0];
          revealOppColorSlot(slot);
          if (srcInst && (srcInst.tempAllColors || (srcInst.card.colors || []).includes(slot.color))) {
            srcInst.tempPower += bonus;
            engine.addLog(`${logPrefix}色が一致したため、このターン中パワー +${bonus}！`);
          }
          break;
        }

        case 'REVEAL_COLOR_MATCH_PEEK': {
          // 相手の裏カラーを1枚表にし、自身と同色なら山札上N枚から1枚手札（社築 BP01-050）
          const n = Math.max(1, numArg || 2);
          const hidden = opp.colorLine.filter((s) => !s.faceUp);
          if (hidden.length === 0) break;
          const slot = hidden[0];
          revealOppColorSlot(slot);
          if (srcInst && (srcInst.tempAllColors || (srcInst.card.colors || []).includes(slot.color)) && player.deck.length > 0) {
            const top = player.deck.splice(0, Math.min(n, player.deck.length));
            player.hand.push(top[0]);
            if (top.length > 1) player.deck.unshift(...top.slice(1));
            engine.addLog(`${logPrefix}色一致！山札の上${top.length}枚から1枚手札に加え、残りを山札の上に置いた。`);
            engine.checkDeckOutVictory();
          }
          break;
        }

        case 'RETURN_LOG_LIVER_BOTTOM': {
          // ログのLv以下ライバーをN枚までデッキ下へ戻す（葛葉 SD02-013）
          const n = Math.max(1, numArg || 2);
          const maxLv = numArg2 > 0 ? numArg2 : 2;
          const cands = player.log.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv);
          const pick = cands.slice(-n);
          pick.forEach((c) => {
            player.log = player.log.filter((x) => x.uid !== c.uid);
            player.deck.push(c);
          });
          if (pick.length > 0) {
            engine.addLog(`${logPrefix}ログのLv${maxLv}以下ライバー ${pick.length}枚をデッキの下に戻した。`);
          }
          break;
        }

        case 'DEPLOY_STAGE_FROM_HAND': {
          // 手札から指定ステージを無料登場（イブラヒムチャンネル BP01-031）
          const filter = eff.args[0] || '';
          const idx = player.hand.findIndex((c) => c.card.type === 'STAGE' && matchesFilter(c.card, filter));
          if (idx >= 0) {
            const [st] = player.hand.splice(idx, 1);
            if (player.stage) {
              engine.resetCardForZoneLeave(pIdx, player.stage);
              player.log.push(player.stage);
            }
            st.rested = false;
            player.stage = st;
            engine.addLog(`${logPrefix}手札からステージ ${st.card.name} を登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, st, 'ON_PLAY');
          }
          break;
        }

        case 'DEPLOY_STAGE_FROM_LOG': {
          // ログから指定ステージを無料登場（皇れおチャンネル BP01-061）
          const filter = eff.args[0] || '';
          const idx = player.log.findIndex((c) => c.card.type === 'STAGE' && matchesFilter(c.card, filter));
          if (idx >= 0) {
            const [st] = player.log.splice(idx, 1);
            if (player.stage) {
              engine.resetCardForZoneLeave(pIdx, player.stage);
              player.log.push(player.stage);
            }
            st.rested = false;
            player.stage = st;
            engine.addLog(`${logPrefix}ログからステージ ${st.card.name} を登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, st, 'ON_PLAY');
          }
          break;
        }

        case 'STAND_AND_BUFF_SELF': {
          // 自身をタテにしてパワー+val（倉持めると BP01-104 / でびでび・でびる BP01-020 等）
          if (srcInst) {
            const wasRested = srcInst.rested;
            srcInst.rested = false;
            srcInst.tempPower += numArg;
            engine.addLog(`${logPrefix}${srcInst.card.name} をタテにし、このターン中パワー +${numArg}！`);
            if (wasRested) N.EffectEngine.enqueueAndRun(engine, pIdx, srcInst, 'ON_STAND');
          }
          break;
        }

        case 'DRAW_AND_BUFF_SELF': {
          // N枚ドロー＋自身パワー+val（レイン・パターソン BP01-051）
          const n = Math.max(1, numArg || 1);
          const bonus = numArg2 || 0;
          const drawn = engine.drawCards(pIdx, n, true);
          if (srcInst) srcInst.tempPower += bonus;
          engine.addLog(`${logPrefix}${drawn}枚ドローし、このターン中自身のパワー +${bonus}！`);
          break;
        }

        case 'DRAW_AND_DEPLOY_HAND': {
          // N枚ドロー＋手札からLv以下（同じ#制限対応）ライバー登場（早瀬走 BP01-046）
          const n = Math.max(1, numArg || 1);
          const maxLv = numArg2 > 0 ? numArg2 : 5;
          const filter = eff.args[2] || '';
          const srcTags = (item.sourceCard && item.sourceCard.tags) || [];
          const requireSameTag = filter === 'SAME_TAG' || (item.sourceCard && (item.sourceCard.effectText || '').includes('同じ#'));
          engine.drawCards(pIdx, n, true);
          const cands = player.hand.filter((c) => {
            if (c.card.type !== 'LIVER' || c.card.lv > maxLv) return false;
            if (filter && filter !== 'SAME_TAG' && !matchesFilter(c.card, filter)) return false;
            if (requireSameTag && srcTags.length > 0 && !(c.card.tags || []).some((t) => srcTags.includes(t))) return false;
            return true;
          });
          if (cands.length > 0 && player.field.length < N.RULES.FIELD_LIMIT) {
            const pick = [...cands].sort((a, b) => (b.card.power || 0) - (a.card.power || 0))[0];
            player.hand = player.hand.filter((c) => c.uid !== pick.uid);
            pick.rested = false;
            pick.playedThisTurn = true;
            player.field.push(pick);
            engine.addLog(`${logPrefix}${n}枚引き、手札から ${pick.card.name} を登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, pick, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, pick);
          }
          break;
        }

        case 'SELF_BOUNCE_PEEK_DEPLOY': {
          // 自身を手札に戻し、山札上N枚からLv以下・指定タグのライバーをヨコで登場（石神/倉持/獅子堂）
          const n = Math.min(Math.max(1, numArg || 3), player.deck.length);
          const maxLv = numArg2 > 0 ? numArg2 : 4;
          const filter = eff.args[2] || '';
          if (!srcInst) break;
          const fIdx = player.field.findIndex((c) => c.uid === srcInst.uid);
          if (fIdx < 0) break;
          const [rem] = player.field.splice(fIdx, 1);
          engine.resetCardForZoneLeave(pIdx, rem);
          player.hand.push(rem);
          engine.addLog(`${logPrefix}${rem.card.name} を手札に戻した。`);
          if (n === 0) break;
          const top = player.deck.splice(0, n);
          const valid = top.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && matchesFilter(c.card, filter));
          if (valid.length > 0 && player.field.length < N.RULES.FIELD_LIMIT) {
            const pick = [...valid].sort((a, b) => (b.card.power || 0) - (a.card.power || 0))[0];
            top.forEach((c) => {
              if (c.uid === pick.uid) {
                c.rested = true;
                c.playedThisTurn = true;
                player.field.push(c);
                engine.addLog(`${logPrefix}山札上${n}枚から ${c.card.name} をヨコで登場させた！`);
                N.EffectEngine.enqueueAndRun(engine, pIdx, c, 'ON_PLAY');
                engine.triggerAllyPlay(pIdx, c);
              } else {
                player.deck.push(c);
              }
            });
          } else {
            player.deck.push(...top);
          }
          engine.checkDeckOutVictory();
          break;
        }

        case 'DEBUFF_AND_LOCK_ALL': {
          // 相手1体のパワー-val＆攻撃・カラーコール・ブロッカー不可（赤羽葉子のこわいはなし BP01-053）
          const val = numArg || 2000;
          if (opp.field.length === 0) break;
          const apply = (t) => {
            t.tempPower -= val;
            t.cantAttack = true;
            t.cantColorCall = true;
            t.cantBlock = true;
            engine.addLog(`${logPrefix}相手の ${t.card.name} のパワー -${val}＆攻撃・カラーコール・ブロッカー不可！`);
          };
          if (opp.field.length === 1 || isCpu) {
            const pick = [...opp.field].sort((a, b) => (a.rested ? 1 : 0) - (b.rested ? 1 : 0) || engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a))[0];
            apply(pick);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: パワー-${val}＆行動封鎖する相手ライバーを選択`,
              options: opp.field.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: 1,
              onResolve: (uids) => {
                const t = opp.field.find((c) => c.uid === uids[0]);
                if (t) apply(t);
              }
            };
          }
          break;
        }

        case 'REVEAL_AND_ALL_COLORS': {
          // 相手カラー1枚表＆条件に合う味方1体全7色付与（イブラヒム BP01-038）
          const filter = eff.args[0] || '';
          const hidden = opp.colorLine.find((s) => !s.faceUp);
          if (hidden) revealOppColorSlot(hidden);
          const cands = player.field.filter((c) => matchesFilter(c.card, filter));
          const target = cands.find((c) => !c.rested) || cands[0];
          if (target) {
            target.tempAllColors = true;
            engine.addLog(`${logPrefix}${target.card.name} はこのターン中すべての色（7色）を得た！`);
          }
          break;
        }

        case 'OPP_REVEAL_AND_STAND': {
          // 自分の裏カラー1枚表→Lv以下味方ヨコライバー1体タテ（加賀美ハヤトチャンネル SD04-001）
          const maxLv = numArg >= 0 ? numArg : 1;
          const myHidden = player.colorLine.find((s) => !s.faceUp);
          const restedAllies = player.field.filter((c) => c.rested && c.card.lv <= maxLv);
          if (!myHidden || restedAllies.length === 0) break;
          myHidden.faceUp = true;
          const target = restedAllies[0];
          target.rested = false;
          engine.addLog(`${logPrefix}自分のカラー（【${N.COLORS[myHidden.color]?.name || myHidden.color}】）を表にし、${target.card.name} をタテにした！`);
          N.EffectEngine.enqueueAndRun(engine, pIdx, target, 'ON_STAND');
          break;
        }

        case 'DEPLOY_SET_OR_HAND': {
          // 手札かセットエリアからLv以下・指定タグライバー登場（熱き勝負師たち BP01-060）
          const maxLv = parseInt(eff.args[0], 10) || 5;
          const filter = eff.args[1] || '';
          const rested = parseInt(eff.args[2], 10) === 1;
          if (player.field.length >= N.RULES.FIELD_LIMIT) break;
          if (player.setCard && player.setCard.card.type === 'LIVER' && player.setCard.card.lv <= maxLv && matchesFilter(player.setCard.card, filter)) {
            const sc = player.setCard;
            player.setCard = null;
            sc.rested = rested;
            sc.playedThisTurn = true;
            player.field.push(sc);
            engine.addLog(`${logPrefix}セットエリアから ${sc.card.name} を${rested ? 'ヨコ' : 'タテ'}で登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, sc, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, sc);
            break;
          }
          const hIdx = player.hand.findIndex((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv && matchesFilter(c.card, filter));
          if (hIdx >= 0) {
            const [hc] = player.hand.splice(hIdx, 1);
            hc.rested = rested;
            hc.playedThisTurn = true;
            player.field.push(hc);
            engine.addLog(`${logPrefix}手札から ${hc.card.name} を${rested ? 'ヨコ' : 'タテ'}で登場させた！`);
            N.EffectEngine.enqueueAndRun(engine, pIdx, hc, 'ON_PLAY');
            engine.triggerAllyPlay(pIdx, hc);
          }
          break;
        }

        case 'LOG_EVENT_BOTTOM_DRAW': {
          // ログの指定タグイベント1枚をデッキ下に戻して1ドロー（赤羽葉子 BP01-033）
          const filter = eff.args[0] || '';
          const idx = player.log.findIndex((c) => c.card.type === 'EVENT' && matchesFilter(c.card, filter));
          if (idx < 0) break;
          const [ev] = player.log.splice(idx, 1);
          player.deck.push(ev);
          const drawn = engine.drawCards(pIdx, 1, true);
          engine.addLog(`${logPrefix}ログの ${ev.card.name} をデッキの下に置き、${drawn}枚ドロー！`);
          break;
        }

        case 'REST_AND_FREEZE_ENEMY': {
          // 相手ライバー1枚を選びヨコにし、次の相手のスタートフェイズにタテにならない（でびでび・でびる BP01-019）
          if (opp.field.length === 0) break;
          const n = Math.min(Math.max(1, numArg || 1), opp.field.length);
          const apply = (t) => {
            t.rested = true;
            t.frozen = true;
            engine.addLog(`${logPrefix}相手の ${t.card.name} をヨコにし、次のスタートフェイズにタテにならなくした！`);
          };
          if (opp.field.length <= n || isCpu) {
            const sorted = [...opp.field].sort((a, b) => (a.rested ? 1 : 0) - (b.rested ? 1 : 0) || engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a));
            sorted.slice(0, n).forEach(apply);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ヨコ＆次ターン復帰不可にする相手ライバーを選択`,
              options: opp.field.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)} / ${c.rested ? 'ヨコ' : 'タテ'})` })),
              count: n,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const t = opp.field.find((c) => c.uid === uid);
                  if (t) apply(t);
                });
              }
            };
          }
          break;
        }

        case 'POSSESSION_BATTLE': {
          // パワーが異なるライバー合計2枚を選び、パワーの小さい方1枚をログに置く（憑依バトル BP01-054）
          const allUnits = [
            ...player.field.map((c) => ({ owner: pIdx, inst: c, power: engine.getEffectivePower(pIdx, c), side: '自分' })),
            ...opp.field.map((c) => ({ owner: oppIdx, inst: c, power: engine.getEffectivePower(oppIdx, c), side: '相手' }))
          ];
          const distinctPowers = new Set(allUnits.map((u) => u.power));
          if (allUnits.length < 2 || distinctPowers.size < 2) break;

          const resolvePair = (u1, u2) => {
            if (!u1 || !u2 || u1.power === u2.power) return;
            const loser = u1.power < u2.power ? u1 : u2;
            const winner = u1.power < u2.power ? u2 : u1;
            if (loser.owner === oppIdx) {
              if (tryDestroyEnemy(loser.inst)) {
                engine.addLog(`${logPrefix}${winner.inst.card.name}(${winner.power}) vs ${loser.inst.card.name}(${loser.power}) → 相手の ${loser.inst.card.name} をログに送った！`);
              }
            } else {
              engine.addLog(`${logPrefix}${winner.inst.card.name}(${winner.power}) vs ${loser.inst.card.name}(${loser.power}) → 自分の ${loser.inst.card.name} をログに送った！`);
              engine.sendOwnFieldCardToLogByEffect(pIdx, loser.inst);
            }
          };

          if (isCpu) {
            // CPUは相手の最も強いライバーを自分のより強いライバー（または相手2番手）で落とせる最良ペアを選択
            const oppUnits = allUnits.filter((u) => u.owner === oppIdx).sort((a, b) => b.power - a.power);
            let bestPair = null;
            for (const o of oppUnits) {
              const stronger = allUnits.find((u) => u.inst.uid !== o.inst.uid && u.power > o.power);
              if (stronger) {
                bestPair = [stronger, o];
                break;
              }
            }
            if (bestPair) resolvePair(bestPair[0], bestPair[1]);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName} (1/2): 比較する1体目のライバーを選択`,
              options: allUnits.map((u) => ({ uid: u.inst.uid, card: u.inst.card, label: `[${u.side}] ${u.inst.card.name} (P:${u.power})` })),
              count: 1,
              onResolve: (uids1) => {
                const first = allUnits.find((u) => u.inst.uid === uids1[0]);
                if (!first) return;
                const secondPool = allUnits.filter((u) => u.inst.uid !== first.inst.uid && u.power !== first.power);
                if (secondPool.length === 0) return;
                state.pendingChoice = {
                  type: 'SELECT_CARD',
                  playerIndex: pIdx,
                  title: `${item.sourceName} (2/2): ${first.inst.card.name}(P:${first.power}) とパワーが異なる2体目を選択`,
                  options: secondPool.map((u) => ({ uid: u.inst.uid, card: u.inst.card, label: `[${u.side}] ${u.inst.card.name} (P:${u.power})` })),
                  count: 1,
                  onResolve: (uids2) => {
                    const second = secondPool.find((u) => u.inst.uid === uids2[0]);
                    if (second) resolvePair(first, second);
                  }
                };
              }
            };
          }
          break;
        }

        case 'DISCARD_BOUNCE_SAME_LV': {
          // 手札のLv以下カード1枚をログに置き、同じLvの相手ライバーすべてを手札に戻す（大敗 BP01-118）
          const maxLv = numArg > 0 ? numArg : 3;
          const handCands = player.hand.filter((c) => c.card.lv <= maxLv);
          if (handCands.length === 0) break;

          const doDiscardAndBounce = (handUid) => {
            if (!handUid || handUid === '__SKIP__') return;
            const idx = player.hand.findIndex((c) => c.uid === handUid);
            if (idx < 0) return;
            const [dropped] = player.hand.splice(idx, 1);
            player.log.push(dropped);
            const targetLv = dropped.card.lv;
            const bounceTargets = opp.field.filter((e) => e.card.lv === targetLv);
            bounceTargets.forEach((t) => {
              opp.field = opp.field.filter((c) => c.uid !== t.uid);
              engine.resetCardForZoneLeave(oppIdx, t);
              opp.hand.push(t);
            });
            engine.addLog(`${logPrefix}手札の ${dropped.card.name}（Lv${targetLv}）をログに置き、相手のLv${targetLv}ライバー ${bounceTargets.length}体を手札に戻した！`);
          };

          if (isCpu) {
            const ranked = handCands
              .map((c) => ({ inst: c, hits: opp.field.filter((e) => e.card.lv === c.card.lv).length }))
              .filter((x) => x.hits > 0)
              .sort((a, b) => b.hits - a.hits || a.inst.card.lv - b.inst.card.lv);
            if (ranked.length > 0) doDiscardAndBounce(ranked[0].inst.uid);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログに置くLv${maxLv}以下の手札を選択（同Lvの相手ライバー全バウンス）`,
              options: [
                { uid: '__SKIP__', card: null, label: 'ログに置かない（キャンセル）' },
                ...handCands.map((c) => {
                  const cnt = opp.field.filter((e) => e.card.lv === c.card.lv).length;
                  return { uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv} → 相手${cnt}体バウンス)` };
                })
              ],
              count: 1,
              onResolve: (uids) => doDiscardAndBounce(uids[0])
            };
          }
          break;
        }

        case 'SCRY_REORDER': {
          // 山札の上N枚を見て、デッキの上か下へ置く（葉山舞鈴 BP01-110）
          const n = Math.min(Math.max(1, numArg || 5), player.deck.length);
          if (n === 0) break;
          const top = player.deck.splice(0, n);
          if (isCpu) {
            // CPUは低Lv・多色カードを山札上へソートして戻す
            top.sort((a, b) => (a.card.lv || 0) - (b.card.lv || 0) || (b.card.colors || []).length - (a.card.colors || []).length);
            player.deck.unshift(...top);
            engine.addLog(`${logPrefix}山札の上${n}枚を確認し、最適な順番で山札の上に置いた。`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 山札の上${n}枚を確認（選んだカードを山札の一番上へ／下に送る選択も可）`,
              options: [
                { uid: '__ALL_BOTTOM__', card: null, label: `⬇ ${n}枚すべてを山札の下に置く` },
                ...top.map((c, idx) => ({ uid: c.uid, card: c.card, label: `⬆ 一番上に置く: ${c.card.name} (Lv${c.card.lv} / 元#${idx + 1})` }))
              ],
              count: 1,
              onResolve: (uids) => {
                const pick = uids[0];
                if (pick === '__ALL_BOTTOM__') {
                  player.deck.push(...top);
                  engine.addLog(`${logPrefix}山札の上${n}枚を確認し、すべてデッキの下に置いた。`);
                } else {
                  const chosen = top.find((c) => c.uid === pick);
                  const rest = top.filter((c) => c.uid !== pick);
                  if (chosen) player.deck.unshift(chosen, ...rest);
                  else player.deck.unshift(...top);
                  engine.addLog(`${logPrefix}山札の上${n}枚を並び替え、${chosen ? chosen.card.name : '1枚'} を一番上にしてデッキの上に置いた。`);
                }
              }
            };
          }
          break;
        }

        case 'KENMOCHI_POWER_TRANSFER': {
          // 剣持刀也(CH) 起動メイン：剣持以外のタテ#弾丸1体をヨコ→剣持1体にパワー加算＆自裏カラー1枚表
          const sources = player.field.filter((c) => !c.rested && !c.card.name.includes('剣持刀也') && matchesFilter(c.card, '#弾丸'));
          const targets = player.field.filter((c) => c.card.name.includes('剣持刀也'));
          if (sources.length === 0 || targets.length === 0) break;
          const runTransfer = (src) => {
            const dst = [...targets].sort((a, b) => (a.rested ? 1 : 0) - (b.rested ? 1 : 0) || engine.getEffectivePower(pIdx, b) - engine.getEffectivePower(pIdx, a))[0];
            src.rested = true;
            const addP = engine.getEffectivePower(pIdx, src);
            dst.tempPower += addP;
            engine.addLog(`${logPrefix}${src.card.name} をヨコにし、${dst.card.name} のパワー +${addP}！`);
            const myHidden = player.colorLine.find((s) => !s.faceUp);
            if (myHidden) {
              myHidden.faceUp = true;
              engine.addLog(`${logPrefix}自分の裏カラー1枚を表にした（【${N.COLORS[myHidden.color]?.name || myHidden.color}】）。`);
            }
          };
          if (isCpu || sources.length === 1) {
            const bestSrc = [...sources].sort((a, b) => engine.getEffectivePower(pIdx, b) - engine.getEffectivePower(pIdx, a))[0];
            runTransfer(bestSrc);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ヨコにしてパワーを渡す#弾丸ライバーを選択`,
              options: sources.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(pIdx, c)})` })),
              count: 1,
              onResolve: (uids) => {
                const src = player.field.find((c) => c.uid === uids[0] && !c.rested);
                if (src) runTransfer(src);
              }
            };
          }
          break;
        }

        case 'YORUMI_STEP_UP': {
          // 夜見れな(CH) 起動メイン：場の「夜見れな」1体をデッキ下→上1枚ログ送り、Lv+1＆同#ライバーなら登場
          const yorumis = player.field.filter((c) => c.card.name.includes('夜見れな'));
          if (yorumis.length === 0 || player.deck.length === 0) break;
          const doStepUp = (target) => {
            player.field = player.field.filter((c) => c.uid !== target.uid);
            const prevLv = target.card.lv;
            const prevTags = target.card.tags || [];
            engine.resetCardForZoneLeave(pIdx, target);
            player.deck.push(target);
            const top = player.deck.shift();
            if (!top) return;
            player.log.push(top);
            const sameTag = (top.card.tags || []).some((t) => prevTags.includes(t));
            engine.addLog(`${logPrefix}${target.card.name}(Lv${prevLv})を山札下に置き、上の ${top.card.name}(Lv${top.card.lv}) をログへ。`);
            if (top.card.type === 'LIVER' && top.card.lv === prevLv + 1 && sameTag && player.field.length < N.RULES.FIELD_LIMIT) {
              player.log.pop();
              top.rested = false;
              top.playedThisTurn = true;
              player.field.push(top);
              engine.addLog(`${logPrefix}条件一致（Lv${prevLv + 1}＆同#）！${top.card.name} を登場させた！`);
              N.EffectEngine.enqueueAndRun(engine, pIdx, top, 'ON_PLAY');
              engine.triggerAllyPlay(pIdx, top);
            }
            engine.checkDeckOutVictory();
          };
          if (isCpu || yorumis.length === 1) {
            const pick = [...yorumis].sort((a, b) => (a.rested ? 0 : 1) - (b.rested ? 0 : 1) || a.card.lv - b.card.lv)[0];
            doStepUp(pick);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: デッキの下に置く「夜見れな」を選択`,
              options: yorumis.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (uids) => {
                const t = player.field.find((c) => c.uid === uids[0]);
                if (t) doStepUp(t);
              }
            };
          }
          break;
        }

        case 'OSEKI_LEVEL_UP': {
          // おせき班(CH) ターン終了時：場の#Brown1体をログ送り→手札のLv+1 #Brownをヨコで登場
          const tag = eff.args[0] || '#Brown';
          const pairs = [];
          player.field.forEach((f) => {
            if (!matchesFilter(f.card, tag)) return;
            const nextHand = player.hand.filter((h) => h.card.type === 'LIVER' && h.card.lv === f.card.lv + 1 && matchesFilter(h.card, tag));
            nextHand.forEach((h) => pairs.push({ fieldInst: f, handInst: h }));
          });
          if (pairs.length === 0) break;
          const doLevelUp = (pair) => {
            engine.addLog(`${logPrefix}${pair.fieldInst.card.name}(Lv${pair.fieldInst.card.lv})をログに置き、手札から ${pair.handInst.card.name}(Lv${pair.handInst.card.lv}) をヨコで登場！`);
            engine.sendOwnFieldCardToLogByEffect(pIdx, pair.fieldInst);
            const hIdx = player.hand.findIndex((c) => c.uid === pair.handInst.uid);
            if (hIdx >= 0 && player.field.length < N.RULES.FIELD_LIMIT) {
              const [hc] = player.hand.splice(hIdx, 1);
              hc.rested = true;
              hc.playedThisTurn = true;
              player.field.push(hc);
              N.EffectEngine.enqueueAndRun(engine, pIdx, hc, 'ON_PLAY');
              engine.triggerAllyPlay(pIdx, hc);
            }
          };
          if (isCpu) {
            const best = [...pairs].sort((a, b) => (b.handInst.card.power || 0) - (a.handInst.card.power || 0))[0];
            doLevelUp(best);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 進化させる${tag}の組み合わせを選択`,
              options: [
                { uid: '__SKIP__', card: null, label: '発動しない' },
                ...pairs.map((pr, idx) => ({
                  uid: `PAIR_${idx}`,
                  card: pr.handInst.card,
                  label: `${pr.fieldInst.card.name}(Lv${pr.fieldInst.card.lv}) → ${pr.handInst.card.name}(Lv${pr.handInst.card.lv})`
                }))
              ],
              count: 1,
              onResolve: (uids) => {
                const u = uids[0];
                if (!u || u === '__SKIP__') return;
                const idx = parseInt(u.replace('PAIR_', ''), 10);
                if (pairs[idx]) doLevelUp(pairs[idx]);
              }
            };
          }
          break;
        }

        case 'SAKUYUI_MILL_PICK': {
          // さくゆい(CH) 味方Lv5以上#ゲーマー登場時：山札上1枚ログ送り→笹木咲/椎名唯華ライバーなら手札へ
          if (player.deck.length === 0) break;
          const top = player.deck.shift();
          player.log.push(top);
          if (top.card.type === 'LIVER' && (top.card.name.includes('笹木咲') || top.card.name.includes('椎名唯華'))) {
            player.log.pop();
            player.hand.push(top);
            engine.addLog(`${logPrefix}山札上の ${top.card.name} を手札に加えた！`);
          } else {
            engine.addLog(`${logPrefix}山札上の ${top.card.name} をログに置いた。`);
          }
          engine.checkDeckOutVictory();
          break;
        }

        case 'DISCARD_HAND': {
          if (player.hand.length === 0) break;
          const n = Math.min(Math.max(1, numArg), player.hand.length);
          if (isCpu || player.hand.length <= n) {
            for (let i = 0; i < n; i++) {
              const c = player.hand.pop();
              if (c) player.log.push(c);
            }
            engine.addLog(`${logPrefix}手札を${n}枚ログに送った。`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログに送る手札を${n}枚選択`,
              options: player.hand.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: n,
              onResolve: (uids) => {
                uids.forEach((uid) => {
                  const idx = player.hand.findIndex((c) => c.uid === uid);
                  if (idx >= 0) {
                    const [c] = player.hand.splice(idx, 1);
                    player.log.push(c);
                    engine.addLog(`${logPrefix}${c.card.name} をログに送った。`);
                  }
                });
              }
            };
          }
          break;
        }

        default:
          engine.addLog(`${logPrefix}未定義の効果アクション (${eff.raw}) — 手動補助パネルで処理してください。`);
      }
    }
  };
})(window);
