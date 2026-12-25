// ハイブリッド自動効果エンジン（DSLパーサー＆自動実行）
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  // effectCode 文字列をパースして効果オブジェクト配列を返す
  // 例: "ON_PLAY:DRAW(2);ON_ATTACK:BUFF_SELF(2000)"
  // トリガー色指定例: "TRIGGER(R):DRAW(1)"
  N.parseEffectCode = function (effectCode) {
    if (!effectCode || typeof effectCode !== 'string') return [];
    const chunks = effectCode
      .split(/[;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const parsed = [];
    chunks.forEach((chunk) => {
      const colonIdx = chunk.indexOf(':');
      if (colonIdx < 0) return;
      const timingRaw = chunk.slice(0, colonIdx).trim();
      const actionRaw = chunk.slice(colonIdx + 1).trim();

      // タイミングとオプション括弧（例: TRIGGER(R) / ACTIVATE_MAIN(REST)）を抽出
      const tMatch = timingRaw.match(/^([A-Z_]+)(?:\(([^)]*)\))?$/i);
      if (!tMatch) return;
      const timing = tMatch[1].toUpperCase();
      const timingParam = tMatch[2] ? tMatch[2].trim().toUpperCase() : '';

      // アクション名と引数を抽出
      const aMatch = actionRaw.match(/^([A-Z_]+)(?:\(([^)]*)\))?$/i);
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
        action,
        args,
        raw: chunk
      });
    });

    return parsed;
  };

  // 単一の効果を実行する（対象選択が必要な場合は game.pendingPrompt 経由またはAI自動選択）
  N.EffectEngine = {
    // 指定カード・指定タイミングの効果一覧を取得
    getEffectsForTiming(cardDef, timing, extra) {
      if (!cardDef || !cardDef.effectCode) return [];
      const list = N.parseEffectCode(cardDef.effectCode);
      return list.filter((eff) => {
        if (eff.timing !== timing) return false;
        if (timing === 'TRIGGER' && extra && extra.color) {
          if (!eff.timingParam || eff.timingParam === 'ANY') return true;
          const colors = eff.timingParam.split(/[|/]/).map(N.normalizeColor).filter(Boolean);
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
        if (!inst) return;
        const effects = this.getEffectsForTiming(inst.card, 'STATIC');
        effects.forEach((eff) => {
          if (eff.action === 'BUFF_ALL_ALLIES') {
            bonus += parseInt(eff.args[0], 10) || 0;
          } else if (eff.action === 'BUFF_SELF' && targetInstance && inst.uid === targetInstance.uid) {
            bonus += parseInt(eff.args[0], 10) || 0;
          }
        });
      };

      checkSource(p.channel);
      if (p.stage) checkSource(p.stage);
      p.field.forEach(checkSource);

      return bonus;
    },

    // 効果リストを順次実行（非同期選択が必要な場合はプロンプトをセットして継続キューに積む）
    enqueueAndRun(engine, playerIndex, sourceInstance, timing, extra) {
      if (!sourceInstance || !sourceInstance.card) return;
      const effects = this.getEffectsForTiming(sourceInstance.card, timing, extra);
      if (effects.length === 0) return;

      effects.forEach((eff) => {
        engine.state.effectQueue.push({
          playerIndex,
          sourceUid: sourceInstance.uid,
          sourceName: sourceInstance.card.name,
          effect: eff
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
      const isCpu = player.isCpu;

      const findSource = () => {
        const inField = player.field.find((c) => c.uid === item.sourceUid);
        if (inField) return inField;
        if (player.stage && player.stage.uid === item.sourceUid) return player.stage;
        if (player.channel && player.channel.uid === item.sourceUid) return player.channel;
        return null;
      };

      const logPrefix = `✨ [${player.name}] ${item.sourceName} の効果: `;

      switch (eff.action) {
        case 'DRAW': {
          const n = Math.max(1, numArg);
          const drawn = engine.drawCards(pIdx, n, true);
          engine.addLog(`${logPrefix}${drawn}枚ドロー。`);
          break;
        }

        case 'BUFF_SELF': {
          const src = findSource();
          if (src) {
            src.tempPower += numArg;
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
            const target = player.field[0];
            target.tempPower += numArg;
            engine.addLog(`${logPrefix}${target.card.name} のパワー +${numArg}。`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: パワー+${numArg}する味方ライバーを選択`,
              options: player.field.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(pIdx, c)})` })),
              count: 1,
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
                  const t = player.field.find((c) => c.uid === uid);
                  if (t) {
                    t.tempPower += numArg;
                    engine.addLog(`${logPrefix}${t.card.name} のパワー +${numArg}。`);
                  }
                });
              }
            };
          }
          break;
        }

        case 'DEBUFF_ENEMY': {
          if (opp.field.length === 0) break;
          if (opp.field.length === 1 || isCpu) {
            // CPUは一番パワーが高い相手を弱体化
            const sorted = [...opp.field].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a));
            const target = sorted[0];
            target.tempPower -= numArg;
            engine.addLog(`${logPrefix}相手の ${target.card.name} のパワー -${numArg}。`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: パワー-${numArg}する相手ライバーを選択`,
              options: opp.field.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: 1,
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
                  const t = opp.field.find((c) => c.uid === uid);
                  if (t) {
                    t.tempPower -= numArg;
                    engine.addLog(`${logPrefix}相手の ${t.card.name} のパワー -${numArg}。`);
                  }
                });
              }
            };
          }
          break;
        }

        case 'REST_ENEMY': {
          const candidates = opp.field.filter((c) => !c.rested);
          if (candidates.length === 0) {
            engine.addLog(`${logPrefix}対象となるタテ向きの相手ライバーがいません。`);
            break;
          }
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
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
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
          const src = findSource();
          if (src) {
            const wasRested = src.rested;
            src.rested = false;
            engine.addLog(`${logPrefix}${src.card.name} をタテ向きに戻した！`);
            if (wasRested) N.EffectEngine.enqueueAndRun(engine, pIdx, src, 'ON_STAND');
          }
          break;
        }

        case 'STAND_ALLY': {
          const candidates = player.field.filter((c) => c.rested);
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
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name}` })),
              count: n,
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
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

        case 'FREEZE_ENEMY': {
          const candidates = opp.field.filter((c) => c.rested);
          if (candidates.length === 0) {
            engine.addLog(`${logPrefix}対象のヨコ向き相手ライバーがいません。`);
            break;
          }
          const n = Math.min(Math.max(1, numArg), candidates.length);
          if (candidates.length <= n || isCpu) {
            const sorted = [...candidates].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a));
            sorted.slice(0, n).forEach((t) => {
              t.frozen = true;
              engine.addLog(`${logPrefix}相手の ${t.card.name} は次のスタートフェイズにタテにならない！`);
            });
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 次のスタートフェイズにタテ復帰不可にする相手ヨコライバーを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: n,
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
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

        case 'ALL_COLORS_SELF': {
          const src = findSource();
          if (src) {
            src.tempAllColors = true;
            engine.addLog(`${logPrefix}このターン中、${src.card.name} はすべての色（7色）を得た！`);
          }
          break;
        }

        case 'REVEAL_OPP_COLOR': {
          const hidden = opp.colorLine.filter((slot) => !slot.faceUp);
          if (hidden.length === 0) {
            engine.addLog(`${logPrefix}相手の裏向きカラーカードがありません。`);
            break;
          }
          const n = Math.min(Math.max(1, numArg), hidden.length);
          const revealSlot = (slot) => {
            slot.faceUp = true;
            const colInfo = N.COLORS[slot.color];
            engine.addLog(`${logPrefix}相手のカラーカードを表にした（【${colInfo ? colInfo.name : slot.color}】）！`);
            // 非ターンプレイヤーのトリガー判定
            if (oppIdx !== state.activePlayer) {
              N.EffectEngine.enqueueAndRun(engine, oppIdx, opp.channel, 'TRIGGER', { color: slot.color });
              if (opp.stage) N.EffectEngine.enqueueAndRun(engine, oppIdx, opp.stage, 'TRIGGER', { color: slot.color });
              opp.field.forEach((f) => N.EffectEngine.enqueueAndRun(engine, oppIdx, f, 'TRIGGER', { color: slot.color }));
            }
          };
          if (hidden.length <= n || isCpu) {
            hidden.slice(0, n).forEach(revealSlot);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 表向きにする相手の裏向きカラーを${n}枚選択`,
              options: hidden.map((slot) => ({ uid: slot.uid, card: null, label: `相手のカラーライン #${opp.colorLine.indexOf(slot) + 1}` })),
              count: n,
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
                  const slot = opp.colorLine.find((s) => s.uid === uid);
                  if (slot && !slot.faceUp) revealSlot(slot);
                });
              }
            };
          }
          break;
        }

        case 'BLOCKER': {
          // 常時キーワード能力のためキュー実行時は何もしない
          break;
        }

        case 'SEND_ENEMY_TO_LOG': {
          const maxP = numArg > 0 ? numArg : Infinity;
          const candidates = opp.field.filter((c) => engine.getEffectivePower(oppIdx, c) <= maxP);
          if (candidates.length === 0) {
            engine.addLog(`${logPrefix}条件を満たす相手ライバーがいません。`);
            break;
          }
          if (candidates.length === 1 || isCpu) {
            const target = [...candidates].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a))[0];
            opp.field = opp.field.filter((c) => c.uid !== target.uid);
            target.rested = false;
            target.tempPower = 0;
            opp.log.push(target);
            engine.addLog(`${logPrefix}相手の ${target.card.name} をログに送った！`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログに送る相手ライバーを選択${maxP < Infinity ? ` (P${maxP}以下)` : ''}`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: 1,
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
                  const idx = opp.field.findIndex((c) => c.uid === uid);
                  if (idx >= 0) {
                    const [removed] = opp.field.splice(idx, 1);
                    removed.rested = false;
                    removed.tempPower = 0;
                    opp.log.push(removed);
                    engine.addLog(`${logPrefix}相手の ${removed.card.name} をログに送った！`);
                  }
                });
              }
            };
          }
          break;
        }

        case 'BOUNCE_ENEMY': {
          if (opp.field.length === 0) break;
          const n = Math.min(Math.max(1, numArg), opp.field.length);
          if (opp.field.length <= n || isCpu) {
            const targets = [...opp.field].sort((a, b) => engine.getEffectivePower(oppIdx, b) - engine.getEffectivePower(oppIdx, a)).slice(0, n);
            targets.forEach((t) => {
              opp.field = opp.field.filter((c) => c.uid !== t.uid);
              t.rested = false;
              t.tempPower = 0;
              opp.hand.push(t);
              engine.addLog(`${logPrefix}相手の ${t.card.name} を手札に戻した！`);
            });
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 手札に戻す相手ライバーを${n}体選択`,
              options: opp.field.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (P:${engine.getEffectivePower(oppIdx, c)})` })),
              count: n,
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
                  const idx = opp.field.findIndex((c) => c.uid === uid);
                  if (idx >= 0) {
                    const [removed] = opp.field.splice(idx, 1);
                    removed.rested = false;
                    removed.tempPower = 0;
                    opp.hand.push(removed);
                    engine.addLog(`${logPrefix}相手の ${removed.card.name} を手札に戻した！`);
                  }
                });
              }
            };
          }
          break;
        }

        case 'SALVAGE_LOG': {
          // 発動元のイベントカード自身は回収対象から除外する
          const candidates = player.log.filter((c) => c.uid !== item.sourceUid);
          if (candidates.length === 0) {
            engine.addLog(`${logPrefix}ログに回収できるカードがありません。`);
            break;
          }
          const n = Math.min(Math.max(1, numArg), candidates.length);
          if (isCpu) {
            // パワー・色数・種類で有用なカードから優先回収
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
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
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

        case 'PEEK_TOP': {
          const n = Math.min(Math.max(1, numArg), player.deck.length);
          if (n === 0) break;
          const topCards = player.deck.splice(0, n);
          if (isCpu) {
            const pick = topCards.shift();
            player.hand.push(pick);
            player.deck.push(...topCards);
            engine.addLog(`${logPrefix}山札の上から${n}枚を見て1枚手札に加えた。`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 山札の上${n}枚から1枚手札に加える（残りは山札の下）`,
              options: topCards.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (selectedUids) => {
                const pickedUid = selectedUids[0];
                topCards.forEach((c) => {
                  if (c.uid === pickedUid) {
                    player.hand.push(c);
                    engine.addLog(`${logPrefix}${c.card.name} を手札に加えた。`);
                  } else {
                    player.deck.push(c);
                  }
                });
              }
            };
          }
          break;
        }

        case 'PEEK_COLOR': {
          // 相手のカラーラインの裏向きかつ未確認のカードを優先して確認済みにする
          const hidden = opp.colorLine.filter((slot) => !slot.faceUp && !slot.peekedBy[pIdx]);
          if (hidden.length === 0) {
            engine.addLog(`${logPrefix}確認できる未確認の裏向きカラーカードがありません。`);
            break;
          }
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
              options: hidden.map((slot, idx) => ({
                uid: slot.uid,
                card: null,
                label: `相手のカラーライン #${opp.colorLine.indexOf(slot) + 1}（裏向き）`
              })),
              count: n,
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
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

        case 'FLIP_COLOR_DOWN': {
          const faceUps = player.colorLine.filter((s) => s.faceUp);
          if (faceUps.length === 0) {
            engine.addLog(`${logPrefix}自分のカラーラインに表向きのカードがありません。`);
            break;
          }
          const n = Math.min(Math.max(1, numArg), faceUps.length);
          faceUps.slice(0, n).forEach((s) => {
            s.faceUp = false;
            s.peekedBy = [false, false];
            engine.addLog(`${logPrefix}自分の表向きカラーカードを1枚裏向きに戻した。`);
          });
          break;
        }

        case 'DEPLOY_FROM_LOG': {
          const maxLv = numArg >= 0 ? numArg : 99;
          const candidates = player.log.filter((c) => c.card.type === 'LIVER' && c.card.lv <= maxLv);
          if (candidates.length === 0) {
            engine.addLog(`${logPrefix}ログにLv${maxLv}以下のライバーがいません。`);
            break;
          }
          if (player.field.length >= N.RULES.FIELD_LIMIT) {
            engine.addLog(`${logPrefix}フィールドが満杯のため登場できません。`);
            break;
          }
          if (isCpu || candidates.length === 1) {
            const pick = candidates[candidates.length - 1];
            player.log = player.log.filter((c) => c.uid !== pick.uid);
            pick.rested = false;
            pick.tempPower = 0;
            player.field.push(pick);
            engine.addLog(`${logPrefix}ログから ${pick.card.name} を登場させた！`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: ログから登場させるLv${maxLv}以下のライバーを選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv} / P${c.card.power})` })),
              count: 1,
              onResolve: (selectedUids) => {
                const uid = selectedUids[0];
                const idx = player.log.findIndex((c) => c.uid === uid);
                if (idx >= 0 && player.field.length < N.RULES.FIELD_LIMIT) {
                  const [card] = player.log.splice(idx, 1);
                  card.rested = false;
                  card.tempPower = 0;
                  player.field.push(card);
                  engine.addLog(`${logPrefix}ログから ${card.card.name} を登場させた！`);
                }
              }
            };
          }
          break;
        }

        case 'SEARCH_TAG': {
          const tagQuery = (eff.args[0] || '').trim();
          const candidates = player.deck.filter((c) => (c.card.tags || []).some((t) => t === tagQuery || t === `#${tagQuery}`));
          if (candidates.length === 0) {
            engine.addLog(`${logPrefix}山札に「${tagQuery}」を持つカードがありません。`);
            break;
          }
          if (isCpu) {
            const pick = candidates[0];
            player.deck = player.deck.filter((c) => c.uid !== pick.uid);
            player.hand.push(pick);
            engine.shuffleArray(player.deck);
            engine.addLog(`${logPrefix}山札から「${tagQuery}」のカードを1枚手札に加えた。`);
          } else {
            state.pendingChoice = {
              type: 'SELECT_CARD',
              playerIndex: pIdx,
              title: `${item.sourceName}: 山札から「${tagQuery}」のカードを1枚選択`,
              options: candidates.map((c) => ({ uid: c.uid, card: c.card, label: `${c.card.name} (Lv${c.card.lv})` })),
              count: 1,
              onResolve: (selectedUids) => {
                const uid = selectedUids[0];
                const idx = player.deck.findIndex((c) => c.uid === uid);
                if (idx >= 0) {
                  const [card] = player.deck.splice(idx, 1);
                  player.hand.push(card);
                  engine.shuffleArray(player.deck);
                  engine.addLog(`${logPrefix}${card.card.name} を手札に加え、山札をシャッフルした。`);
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
              onResolve: (selectedUids) => {
                selectedUids.forEach((uid) => {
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
