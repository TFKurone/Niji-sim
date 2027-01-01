// にじななシミュレーター UIコントローラー
(function (global) {
  const N = (global.Nijinana = global.Nijinana || {});

  const app = {
    cards: [],
    cardMap: new Map(),
    decks: [],
    currentDeckId: null,
    editingDeck: null, // { id, name, channelId, thumbnailId, colorIds, cards }
    deckViewMode: 'list', // 'list' | 'detail' | 'edit'
    deckMatchChannelClass: true,
    engine: new N.GameEngine(),
    online: new N.OnlineManager(),
    deviceSync: new N.DeviceSyncManager(),
    onlinePeerInfo: null,

    // UI状態
    selectedAttackerUid: null,
    lastLocalPlayer: null,
    deckSearch: { keyword: '', type: '', cardClass: '', lv: '', colors: [], autoOnly: false },
    poolSearch: { keyword: '', type: '', cardClass: '', lv: '', colors: [], autoOnly: false },
    editingCardId: null,
    choiceModalState: null,
    onlineChoiceReqId: null,
    onlineChoiceTimer: null,
    onlineWaitingChoice: false
  };

  // HTMLエスケープ
  function esc(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // トースト通知
  function toast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  // カードデータ再読込
  function reloadData() {
    app.cards = N.Storage.getCards();
    app.cardMap = new Map(app.cards.map((c) => [c.id, c]));
    app.decks = N.Storage.getDecks();
    if (!app.currentDeckId || !app.decks.some((d) => d.id === app.currentDeckId)) {
      app.currentDeckId = app.decks[0] ? app.decks[0].id : null;
      if (app.deckViewMode === 'detail' && !app.currentDeckId) {
        app.deckViewMode = 'list';
      }
    }
    if (app.deckViewMode !== 'edit') {
      loadDeckIntoEditor(app.currentDeckId);
    }
    renderDeckSelectors();
    renderDeckBuilder();
    renderPoolGrid();
  }

  // ===== タブ切り替え（PC上部タブ＆スマホ下部固定ボトムナビ完全同期） =====
  function switchTab(tab) {
    document.querySelectorAll('[data-tab]').forEach((b) => {
      const isAct = b.dataset.tab === tab;
      b.classList.toggle('active', isAct);
      if (b.getAttribute('role') === 'tab') {
        b.setAttribute('aria-selected', isAct ? 'true' : 'false');
      }
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${tab}`);
    });
  }

  function initTabs() {
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab(btn.dataset.tab);
      });
    });
  }

  // ===== 共通カード検索フィルタUI生成 =====
  function mountSearchControls(containerId, stateObj, onChange) {
    const root = document.getElementById(containerId);
    if (!root) return;

    const colorButtons = N.COLOR_ORDER.map((c) => {
      const info = N.COLORS[c];
      return `<button type="button" class="color-chip-btn" data-color="${c}" style="border-color:${info.hex}">${info.name}</button>`;
    }).join('');

    root.innerHTML = `
      <div class="search-row">
        <input type="text" class="search-keyword" placeholder="キーワード検索（カード名・番号・#タグ・効果テキスト / スペースでAND検索）">
        <select class="search-type" style="width:auto;">
          <option value="">種類: すべて</option>
          <option value="LIVER">ライバー</option>
          <option value="EVENT">イベント</option>
          <option value="STAGE">ステージ</option>
          <option value="CHANNEL">チャンネル</option>
          <option value="COLOR">カラー</option>
        </select>
        <select class="search-class" style="width:auto;">
          <option value="">クラス: すべて</option>
          <option value="SOL">☀ ソル</option>
          <option value="LUNA">☾ ルナ</option>
          <option value="STELLA">☆ ステラ</option>
          <option value="COMET">☄ コメット</option>
        </select>
        <select class="search-lv" style="width:auto;">
          <option value="">Lv: すべて</option>
          <option value="0">Lv 0</option>
          <option value="1">Lv 1</option>
          <option value="2">Lv 2</option>
          <option value="3">Lv 3</option>
          <option value="4">Lv 4</option>
          <option value="5">Lv 5</option>
          <option value="6+">Lv 6以上</option>
        </select>
      </div>
      <div class="search-row">
        <div class="color-filter-bar">
          <span class="zone-label">色:</span>
          ${colorButtons}
        </div>
        <label class="checkbox-label" style="font-size:0.78rem;display:flex;align-items:center;gap:4px;">
          <input type="checkbox" class="search-auto-only"> 自動効果ありのみ
        </label>
        <button type="button" class="btn btn-xs btn-ghost search-reset">条件リセット</button>
      </div>
    `;

    const kwEl = root.querySelector('.search-keyword');
    const typeEl = root.querySelector('.search-type');
    const clsEl = root.querySelector('.search-class');
    const lvEl = root.querySelector('.search-lv');
    const autoEl = root.querySelector('.search-auto-only');
    const resetBtn = root.querySelector('.search-reset');

    kwEl.addEventListener('input', () => {
      stateObj.keyword = kwEl.value;
      onChange();
    });
    typeEl.addEventListener('change', () => {
      stateObj.type = typeEl.value;
      onChange();
    });
    clsEl.addEventListener('change', () => {
      stateObj.cardClass = clsEl.value;
      onChange();
    });
    lvEl.addEventListener('change', () => {
      stateObj.lv = lvEl.value;
      onChange();
    });
    autoEl.addEventListener('change', () => {
      stateObj.autoOnly = autoEl.checked;
      onChange();
    });

    root.querySelectorAll('.color-chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const col = btn.dataset.color;
        const idx = stateObj.colors.indexOf(col);
        if (idx >= 0) {
          stateObj.colors.splice(idx, 1);
          btn.classList.remove('active');
          btn.style.background = '';
        } else {
          stateObj.colors.push(col);
          btn.classList.add('active');
          btn.style.background = N.COLORS[col].hex;
        }
        onChange();
      });
    });

    resetBtn.addEventListener('click', () => {
      stateObj.keyword = '';
      stateObj.type = '';
      stateObj.cardClass = '';
      stateObj.lv = '';
      stateObj.colors = [];
      stateObj.autoOnly = false;
      kwEl.value = '';
      typeEl.value = '';
      clsEl.value = '';
      lvEl.value = '';
      autoEl.checked = false;
      root.querySelectorAll('.color-chip-btn').forEach((b) => {
        b.classList.remove('active');
        b.style.background = '';
      });
      onChange();
    });
  }

  // カード検索フィルタ実行
  function filterCards(cards, q) {
    const terms = String(q.keyword || '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return cards.filter((c) => {
      if (q.type && c.type !== q.type) return false;
      if (q.cardClass) {
        const clsList = c.cardClasses && c.cardClasses.length > 0 ? c.cardClasses : c.cardClass ? [c.cardClass] : [];
        if (!clsList.includes(q.cardClass)) return false;
      }
      if (q.lv !== '') {
        if (q.lv === '6+') {
          if (c.lv < 6) return false;
        } else if (c.lv !== parseInt(q.lv, 10)) {
          return false;
        }
      }
      if (q.colors.length > 0) {
        const hasAny = q.colors.some((col) => (c.colors || []).includes(col));
        if (!hasAny) return false;
      }
      if (q.autoOnly && !c.effectCode) return false;

      if (terms.length > 0) {
        const clsName = c.cardClass && N.CLASSES[c.cardClass] ? N.CLASSES[c.cardClass].name : '';
        const typeName = N.CARD_TYPES[c.type] || '';
        const colNames = (c.colors || []).map((col) => N.COLORS[col]?.name || col).join(' ');
        const haystack = [
          c.id,
          c.name,
          typeName,
          c.cardClass,
          clsName,
          colNames,
          (c.tags || []).join(' '),
          c.limit,
          c.rarity,
          c.effectText,
          c.effectCode
        ]
          .join(' ')
          .toLowerCase();
        if (!terms.every((t) => haystack.includes(t))) return false;
      }
      return true;
    });
  }

  // ===== カード詳細モーダル（対戦中のクイック行動ボタンにも対応） =====
  function showCardDetail(card, instanceInfo) {
    const body = document.getElementById('modal-card-detail-body');
    const imgUrl = N.resolveImageUrl(card);
    const cls = N.CLASSES[card.cardClass];
    const colorBadges = (card.colors || [])
      .map((col) => {
        const info = N.COLORS[col];
        return info ? `<span class="tag-pill" style="background:${info.hex};color:#fff;">${info.name}</span>` : '';
      })
      .join(' ');

    const powerText = instanceInfo
      ? `${instanceInfo.effectivePower} (素: ${card.power}${instanceInfo.tempPower ? ` / 一時: ${instanceInfo.tempPower >= 0 ? '+' : ''}${instanceInfo.tempPower}` : ''})`
      : card.power;

    const actions = (instanceInfo && instanceInfo.actions) || [];
    const actionsHtml =
      actions.length > 0
        ? `<div class="detail-modal-actions">${actions
            .map((a, idx) => `<button type="button" class="btn ${a.cls || 'btn-primary'}" data-detail-act="${idx}">${esc(a.label)}</button>`)
            .join('')}</div>`
        : '';

    body.innerHTML = `
      <div class="detail-layout">
        <div class="detail-image-box" style="border-color:${cls ? cls.color : '#475569'}">
          ${imgUrl ? `<img src="${esc(imgUrl)}" alt="${esc(card.name)}" onerror="this.style.display='none'">` : `<div style="text-align:center;padding:12px;color:#94a3b8;"><strong>${esc(card.id)}</strong><br>${esc(N.CARD_TYPES[card.type] || card.type)}</div>`}
        </div>
        <div>
          <div style="font-size:0.76rem;color:#94a3b8;">${esc(card.id)} ${card.rarity ? `/ ${esc(card.rarity)}` : ''}</div>
          <h2 style="margin:2px 0 8px;">${esc(card.name)}</h2>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
            <span class="stat-chip">${esc(N.CARD_TYPES[card.type] || card.type)}</span>
            ${cls ? `<span class="stat-chip" style="border-color:${cls.color}">${cls.symbol} ${cls.name}</span>` : ''}
            ${card.type !== 'CHANNEL' && card.type !== 'COLOR' ? `<span class="stat-chip">Lv ${card.lv}</span>` : ''}
            ${card.type === 'LIVER' ? `<span class="stat-chip">パワー ${powerText}</span>` : ''}
          </div>
          <div style="margin-bottom:8px;">色: ${colorBadges || '<span style="color:#94a3b8;">なし</span>'}</div>
          ${card.limit ? `<div style="margin-bottom:6px;font-size:0.82rem;color:#b45309;font-weight:700;">限定条件: ${esc(card.limit)}</div>` : ''}
          ${card.restriction ? `<div style="margin-bottom:6px;font-size:0.82rem;color:#be123c;font-weight:700;">使用制限: ${esc(card.restriction)}（デッキ合計1枚まで）</div>` : ''}
          <div class="catalog-tags" style="margin-bottom:10px;">
            ${(card.tags || []).map((t) => `<span class="tag-pill">${esc(t)}</span>`).join('')}
          </div>
          <div style="background:#f1f5f9;border:1px solid #dbe3f0;color:#1e293b;padding:10px;border-radius:8px;font-size:0.84rem;line-height:1.5;margin-bottom:8px;">
            ${esc(card.effectText || '（効果テキストなし）')}
          </div>
          ${card.effectCode ? `<div style="font-size:0.74rem;color:#64748b;word-break:break-all;">自動効果コード: <code>${esc(card.effectCode)}</code></div>` : ''}
          ${actionsHtml}
        </div>
      </div>
    `;

    body.querySelectorAll('[data-detail-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = actions[parseInt(btn.dataset.detailAct, 10)];
        document.getElementById('modal-card-detail').style.display = 'none';
        if (act && typeof act.onClick === 'function') act.onClick();
      });
    });

    document.getElementById('modal-card-detail').style.display = 'flex';
  }

  // ===== 選択モーダル（コスト選択・効果対象選択・ログ閲覧） =====
  function openChoiceModal(opts) {
    // opts: { title, desc, options: [{ uid, card, label, sub }], count, exact, readOnly, onConfirm, onCancel }
    app.choiceModalState = {
      selected: [],
      exact: opts.exact !== false,
      count: opts.count || 1,
      costMode: !!opts.costMode,
      costMap: opts.costMap || null,
      readOnly: !!opts.readOnly,
      onConfirm: opts.onConfirm,
      onCancel: opts.onCancel
    };

    const modal = document.getElementById('modal-choice');
    const titleEl = document.getElementById('modal-choice-title');
    const descEl = document.getElementById('modal-choice-desc');
    const listEl = document.getElementById('modal-choice-list');
    const confirmBtn = document.getElementById('modal-choice-confirm');
    const cancelBtn = document.getElementById('modal-choice-cancel');
    const closeBtn = document.getElementById('modal-choice-close');

    titleEl.textContent = opts.title || '選択してください';
    descEl.textContent = opts.desc || (opts.readOnly ? '' : `${opts.count}枚選択して「決定」を押してください。`);
    confirmBtn.style.display = opts.readOnly ? 'none' : '';
    cancelBtn.style.display = opts.hideCancel ? 'none' : '';
    closeBtn.style.display = opts.hideCancel ? 'none' : '';

    const calcSelectedCost = () => {
      if (!app.choiceModalState.costMode || !app.choiceModalState.costMap) {
        return app.choiceModalState.selected.length;
      }
      return app.choiceModalState.selected.reduce((sum, u) => sum + (app.choiceModalState.costMap[u] || 1), 0);
    };

    const updateConfirmState = () => {
      if (opts.readOnly) return;
      const val = calcSelectedCost();
      const target = app.choiceModalState.count;
      if (app.choiceModalState.costMode) {
        const hasDouble = app.choiceModalState.selected.some((u) => (app.choiceModalState.costMap[u] || 1) >= 2);
        const valid = val === target || (hasDouble && val === target + 1 && val - 2 < target);
        confirmBtn.disabled = !valid;
        confirmBtn.textContent = `決定 (コスト ${val}/${target})`;
      } else {
        confirmBtn.disabled = app.choiceModalState.exact ? val !== target : val === 0;
        confirmBtn.textContent = `決定 (${val}/${target})`;
      }
    };

    listEl.innerHTML = '';
    if (!opts.options || opts.options.length === 0) {
      listEl.innerHTML = '<div style="color:#94a3b8;padding:12px;">対象のカードがありません。</div>';
    } else {
      opts.options.forEach((item) => {
        const div = document.createElement('div');
        div.className = 'choice-item';
        const imgUrl = item.card ? N.resolveImageUrl(item.card) : '';
        div.innerHTML = `
          ${imgUrl ? `<img src="${esc(imgUrl)}" style="width:100%;height:78px;object-fit:cover;border-radius:5px;" onerror="this.style.display='none'">` : ''}
          <strong>${esc(item.label || (item.card ? item.card.name : item.uid))}</strong>
          ${item.sub ? `<span style="font-size:0.72rem;color:#64748b;">${esc(item.sub)}</span>` : ''}
          ${item.card && item.card.effectText ? `<span style="font-size:0.7rem;color:#334155;">${esc(item.card.effectText.slice(0, 48))}</span>` : ''}
        `;

        div.addEventListener('click', () => {
          if (opts.readOnly) {
            if (item.card) showCardDetail(item.card);
            return;
          }
          const sel = app.choiceModalState.selected;
          const idx = sel.indexOf(item.uid);
          if (idx >= 0) {
            sel.splice(idx, 1);
            div.classList.remove('selected');
          } else {
            if (app.choiceModalState.count === 1 && !app.choiceModalState.costMode) {
              sel.length = 0;
              listEl.querySelectorAll('.choice-item').forEach((el) => el.classList.remove('selected'));
            }
            const curTotal = calcSelectedCost();
            if (curTotal < app.choiceModalState.count) {
              sel.push(item.uid);
              div.classList.add('selected');
            }
          }
          updateConfirmState();
        });
        listEl.appendChild(div);
      });
    }

    updateConfirmState();
    modal.style.display = 'flex';
  }

  function closeChoiceModal(runCancel) {
    const modal = document.getElementById('modal-choice');
    modal.style.display = 'none';
    const st = app.choiceModalState;
    app.choiceModalState = null;
    if (runCancel && st && typeof st.onCancel === 'function') {
      st.onCancel();
    }
  }

  // ===== 対戦セットアップ＆モード制御 =====
  function renderDeckSelectors() {
    const optsHtml =
      app.decks.length === 0
        ? '<option value="">（デッキなし — デッキ構築タブで作成）</option>'
        : app.decks
            .map((d) => {
              const val = N.validateDeck(d, app.cardMap);
              return `<option value="${esc(d.id)}">${esc(d.name)} (${(d.cards || []).length}枚${val.valid ? '' : ' ⚠'})</option>`;
            })
            .join('');

    const sel0 = document.getElementById('play-deck-p0');
    const sel1 = document.getElementById('play-deck-p1');
    const prev0 = sel0.value;
    const prev1 = sel1.value;
    sel0.innerHTML = optsHtml;
    sel1.innerHTML = optsHtml;

    if (prev0 && app.decks.some((d) => d.id === prev0)) sel0.value = prev0;
    if (prev1 && app.decks.some((d) => d.id === prev1)) sel1.value = prev1;
    else if (app.decks.length > 1) sel1.value = app.decks[1].id;
  }

  function updateSetupVisibility() {
    const mode = document.getElementById('play-mode').value;
    const cpuLevel = document.getElementById('play-cpu-level').value || 'lv2';
    const isLv5 = mode === 'cpu' && cpuLevel === 'lv5';
    const lv5RandEl = document.getElementById('lv5-random-meta-deck');
    const useLv5Random = isLv5 && lv5RandEl && lv5RandEl.checked;

    document.getElementById('online-lobby').style.display = mode === 'online' ? 'block' : 'none';
    document.getElementById('play-deck-p1-wrap').style.display = mode === 'online' ? 'none' : '';
    const p1Sel = document.getElementById('play-deck-p1');
    if (p1Sel) {
      p1Sel.disabled = useLv5Random;
      p1Sel.title = useLv5Random ? 'Lv5の勝率上位タイプ別ランダム選出がONのため自動選択されます' : '';
    }
    document.getElementById('play-cpu-level-wrap').style.display = mode === 'cpu' ? '' : 'none';
    const lv5Panel = document.getElementById('lv5-meta-panel');
    if (lv5Panel) {
      lv5Panel.style.display = isLv5 ? 'block' : 'none';
      if (isLv5) renderLv5MetaPanel();
    }
    document.getElementById('play-first-wrap').style.display = mode === 'online' ? 'none' : '';
    document.getElementById('play-privacy-wrap').style.display = mode === 'local' ? '' : 'none';
    document.getElementById('btn-start-game').style.display = mode === 'online' ? 'none' : '';
  }

  function renderLv5MetaPanel() {
    const el = document.getElementById('lv5-meta-status');
    if (!el || !N.Lv5Meta) return;
    const meta = N.Lv5Meta.load();
    const ranking = N.Lv5Meta.getMetaDeckRanking(app.cardMap);
    const availCnt = ranking.filter((r) => r.available).length;
    const myWr = meta.totalGames > 0 ? `${Math.round((meta.totalWins / meta.totalGames) * 100)}% (${meta.totalWins}勝${meta.totalGames - meta.totalWins}敗)` : '未対戦';
    const chips = ranking
      .map((r, idx) => {
        const pct = (r.wr * 100).toFixed(1);
        return `<span class="stat-chip ${r.available ? '' : 'dim'}" title="${esc(r.name)} (${r.wins}/${r.games})">${idx + 1}. ${esc(r.typeLabel)}: <strong>${pct}%</strong>${r.available ? '' : ' (未読込)'}</span>`;
      })
      .join('');
    el.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:5px;font-size:0.78rem;">
        <span class="tag-pill" style="background:#4f46e5;color:#fff;">🧬 第${meta.generation}世代</span>
        <span>対人通算: <strong>${esc(myWr)}</strong></span>
        <span style="color:#64748b;">${availCnt > 0 ? `環境プリセット ${availCnt}/${ranking.length}種 使用可能` : '※カードプール未読込時はマイデッキから勝率順ランダム選出'}</span>
      </div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;">${chips}</div>
    `;
  }

  function startLocalOrCpuGame() {
    N.CpuAI.stop();
    const mode = document.getElementById('play-mode').value;
    const cpuLevel = document.getElementById('play-cpu-level').value || 'lv2';
    N.Storage.saveSettings({ cpuLevel });
    const deck0 = app.decks.find((d) => d.id === document.getElementById('play-deck-p0').value) || app.decks[0];
    let deck1 = app.decks.find((d) => d.id === document.getElementById('play-deck-p1').value) || deck0;

    // Lv5 勝率上位タイプ別ランダムデッキ選出
    let lv5Picked = null;
    const lv5RandEl = document.getElementById('lv5-random-meta-deck');
    if (mode === 'cpu' && cpuLevel === 'lv5' && lv5RandEl && lv5RandEl.checked && N.Lv5Meta) {
      lv5Picked = N.Lv5Meta.pickAdaptiveDeck(app.cardMap, app.decks);
      if (lv5Picked && lv5Picked.deck) {
        deck1 = lv5Picked.deck;
      }
    }

    if (!deck0 || !deck1) {
      toast('デッキが見つかりません。先にデッキを作成してください。', 'error');
      return;
    }

    const firstSel = document.getElementById('play-first').value;
    const firstPlayer = mode === 'solo' ? 0 : firstSel === 'random' ? Math.floor(Math.random() * 2) : parseInt(firstSel, 10);

    const cpuLabel = N.CpuAI.LEVEL_LABELS[cpuLevel] || cpuLevel.toUpperCase();
    const lv5Gen = cpuLevel === 'lv5' && N.Lv5Meta ? `・第${N.Lv5Meta.load().generation}世代` : '';
    const cpuName = lv5Picked
      ? `CPU (${cpuLabel}${lv5Gen} / ${lv5Picked.typeLabel})`
      : `CPU (${cpuLabel}${lv5Gen})`;
    const names =
      mode === 'solo'
        ? ['自分（一人回し）', '仮想相手（練習的）']
        : mode === 'cpu'
        ? ['あなた', cpuName]
        : ['プレイヤー1', 'プレイヤー2'];

    app.selectedAttackerUid = null;
    app.lastLocalPlayer = null;

    app.engine.startGame({
      mode,
      cpuLevel,
      deck0,
      deck1,
      cardMap: app.cardMap,
      firstPlayer,
      names
    });

    if (lv5Picked && app.engine.state) {
      app.engine.state.lv5MetaDeckId = lv5Picked.metaDeckId;
      app.engine.addLog(`🎲 Lv5極が勝率上位タイプ【${lv5Picked.typeLabel}：${lv5Picked.name}（現在勝率 ${(lv5Picked.wr * 100).toFixed(1)}%）】を自動選出しました！`);
      renderBattleLog();
      toast(`🎲 Lv5選出デッキ: ${lv5Picked.typeLabel}（${lv5Picked.name}）`, 'info');
    }

    document.getElementById('play-setup-bar').style.display = 'none';
    document.getElementById('btn-toggle-setup').style.display = '';
    document.getElementById('play-empty-state').style.display = 'none';
    document.getElementById('battle-compact-bar').style.display = 'flex';
    document.getElementById('battle-layout').style.display = 'grid';
    document.getElementById('online-chat-box').style.display = 'none';

    if (mode === 'cpu') {
      N.CpuAI.scheduleIfNeeded(app.engine);
    }
  }

  // ===== オンライン対戦ロジック =====
  function getMyOnlineInfo() {
    const name = document.getElementById('online-name').value.trim() || N.Storage.getSettings().playerName || 'プレイヤー';
    N.Storage.saveSettings({ playerName: name });
    const deck = app.decks.find((d) => d.id === document.getElementById('play-deck-p0').value) || app.decks[0];
    // 自分のデッキで使うカード定義を同梱（画像URLは安全のため送信せず、相手端末のローカル画像とID紐付け表示）
    const neededIds = new Set([deck.channelId, ...(deck.cards || []), ...(deck.colorIds || [])]);
    const usedCards = [];
    neededIds.forEach((cid) => {
      const c = app.cardMap.get(cid);
      if (c) usedCards.push(Object.assign({}, c, { imageUrl: '' }));
    });
    return { name, deck, usedCards };
  }

  function initOnlineHandlers() {
    const statusBadge = document.getElementById('online-status-badge');
    const statusText = document.getElementById('online-status-text');
    const copyBtn = document.getElementById('btn-copy-room-code');
    const discBtn = document.getElementById('btn-online-disconnect');

    app.online.on('status', (st) => {
      statusBadge.className = `status-pill ${st.state}`;
      statusBadge.textContent = { idle: '未接続', connecting: '接続中', waiting: '待機中', connected: '接続済', disconnected: '切断', error: 'エラー' }[st.state] || st.state;
      statusText.textContent = st.message || '';
      copyBtn.style.display = st.roomCode ? '' : 'none';
      discBtn.style.display = st.state !== 'idle' ? '' : 'none';
    });

    app.online.on('error', (msg) => {
      toast(msg, 'error');
    });

    app.online.on('message', (packet) => {
      if (packet.type === 'HELLO') {
        app.onlinePeerInfo = packet.payload;
        toast(`${packet.payload.name} と接続しました！`, 'success');

        // ホスト側がゲームを初期化して同期送信
        if (app.online.role === 'host') {
          const myInfo = getMyOnlineInfo();
          const mergedMap = new Map(app.cardMap);
          (packet.payload.usedCards || []).forEach((c) => mergedMap.set(c.id, N.normalizeCard(c)));
          const firstPlayer = Math.floor(Math.random() * 2);

          app.engine.startGame({
            mode: 'online',
            deck0: myInfo.deck,
            deck1: packet.payload.deck,
            cardMap: mergedMap,
            firstPlayer,
            names: [myInfo.name, packet.payload.name]
          });

          showOnlineBattleView();
          app.online.syncState(app.engine.serializeState());
        }
      } else if (packet.type === 'STATE_SYNC') {
        clearOnlineChoiceWait();
        app.selectedAttackerUid = null;
        showOnlineBattleView();
        app.engine.loadSerializedState(packet.payload);
      } else if (packet.type === 'CHOICE_REQUEST') {
        const req = packet.payload;
        if (!req || req.playerIndex !== app.online.myPlayerIndex) return;
        const st = app.engine.state;
        const myAutoOn = !st || !Array.isArray(st.interruptAuto) || st.interruptAuto[app.online.myPlayerIndex] !== false;
        // 自分の割り込み確認がOFFなら、割り込みリクエストは即自動パスを返送
        if (req.isInterrupt && !myAutoOn) {
          app.online.sendChoiceResponse(req.requestId, ['__NO_INTERCEPT__']);
          return;
        }
        // 既存モーダルがあれば閉じて最新の確認モーダルを表示
        if (app.choiceModalState) closeChoiceModal(false);
        openChoiceModal({
          title: req.title || '⚡ 割り込み・効果の確認',
          desc: req.isInterrupt ? '発動する効果を選ぶか、「発動しない」を選んで決定してください。' : `${req.count}枚選択してください。`,
          options: req.options || [],
          count: req.count || 1,
          exact: true,
          hideCancel: true,
          onConfirm: (selectedUids) => {
            app.online.sendChoiceResponse(req.requestId, selectedUids);
          }
        });
      } else if (packet.type === 'CHOICE_RESPONSE') {
        const res = packet.payload;
        if (!res || !app.onlineWaitingChoice || res.requestId !== app.onlineChoiceReqId) return;
        clearOnlineChoiceWait();
        app.engine.resolvePendingChoice(res.selectedUids || []);
        syncOnlineIfNeeded();
      } else if (packet.type === 'INTERRUPT_PREF') {
        const pref = packet.payload;
        if (pref && app.engine.state) {
          app.engine.setInterruptAuto(pref.playerIndex, pref.enabled);
        }
      } else if (packet.type === 'CHAT') {
        if (app.engine.state) {
          app.engine.addLog(`💬 [${packet.payload.senderName}] ${packet.payload.text}`);
          renderBattleLog();
        }
      }
    });

    document.getElementById('btn-online-create').addEventListener('click', () => {
      const code = document.getElementById('online-room-code').value;
      app.online.createRoom(code, getMyOnlineInfo());
    });

    document.getElementById('btn-online-join').addEventListener('click', () => {
      const code = document.getElementById('online-room-code').value;
      app.online.joinRoom(code, getMyOnlineInfo());
    });

    document.getElementById('btn-online-disconnect').addEventListener('click', () => {
      app.online.disconnect();
    });

    document.getElementById('btn-copy-room-code').addEventListener('click', () => {
      if (app.online.roomCode && navigator.clipboard) {
        navigator.clipboard.writeText(app.online.roomCode);
        toast(`ルームコード「${app.online.roomCode}」をコピーしました`, 'success');
      }
    });

    document.getElementById('btn-online-chat-send').addEventListener('click', sendOnlineChat);
    document.getElementById('online-chat-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendOnlineChat();
    });
  }

  function showOnlineBattleView() {
    document.getElementById('play-setup-bar').style.display = 'none';
    document.getElementById('btn-toggle-setup').style.display = '';
    document.getElementById('play-empty-state').style.display = 'none';
    document.getElementById('battle-compact-bar').style.display = 'flex';
    document.getElementById('battle-layout').style.display = 'grid';
    document.getElementById('online-chat-box').style.display = 'flex';
  }

  function sendOnlineChat() {
    const input = document.getElementById('online-chat-input');
    const text = input.value.trim();
    if (!text || !app.online.connected) return;
    const myName = app.engine.state ? app.engine.state.players[app.online.myPlayerIndex].name : '自分';
    app.online.sendChat(myName, text);
    if (app.engine.state) {
      app.engine.addLog(`💬 [${myName}] ${text}`);
      renderBattleLog();
    }
    input.value = '';
  }

  function clearOnlineChoiceWait() {
    if (app.onlineChoiceTimer) {
      clearTimeout(app.onlineChoiceTimer);
      app.onlineChoiceTimer = null;
    }
    app.onlineWaitingChoice = false;
    app.onlineChoiceReqId = null;
  }

  function forceSkipOnlineChoiceWait() {
    const st = app.engine.state;
    clearOnlineChoiceWait();
    if (!st || !st.pendingChoice) return;
    const ch = st.pendingChoice;
    const fallback = ch.isInterrupt ? ['__NO_INTERCEPT__'] : ch.options.slice(0, ch.count).map((o) => o.uid);
    app.engine.addLog('⏩ 相手側確認をスキップしました。');
    app.engine.resolvePendingChoice(fallback);
    syncOnlineIfNeeded();
  }

  function syncOnlineIfNeeded() {
    if (app.engine.state && app.engine.state.mode === 'online' && app.online.connected) {
      const ch = app.engine.state.pendingChoice;
      // 相手の判断が必要な割り込み・トリガー選択が発生した場合、P2Pで相手画面へ確認モーダルを送信！
      if (ch && ch.playerIndex !== app.online.myPlayerIndex) {
        const oppAutoOn = !Array.isArray(app.engine.state.interruptAuto) || app.engine.state.interruptAuto[ch.playerIndex] !== false;
        if (ch.isInterrupt && !oppAutoOn) {
          app.engine.resolvePendingChoice(['__NO_INTERCEPT__']);
          syncOnlineIfNeeded();
          return;
        }
        if (!app.onlineWaitingChoice) {
          const reqId = `req_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
          app.onlineChoiceReqId = reqId;
          app.onlineWaitingChoice = true;
          // 相手画面にも最新盤面を見せてから選択確認モーダルを送信
          app.online.syncState(app.engine.serializeState());
          app.online.sendChoiceRequest({
            requestId: reqId,
            playerIndex: ch.playerIndex,
            title: ch.title,
            count: ch.count,
            isInterrupt: Boolean(ch.isInterrupt),
            options: ch.options
          });
          // 30秒タイムアウトでフリーズ防止
          app.onlineChoiceTimer = setTimeout(() => {
            if (app.onlineWaitingChoice && app.onlineChoiceReqId === reqId) {
              toast('相手側の応答がタイムアウトしたため自動スキップしました。', 'info');
              forceSkipOnlineChoiceWait();
            }
          }, 30000);
          renderCenterControls(app.engine.state, getViewerIndex(app.engine.state));
        }
        return;
      }
      if (!ch) {
        clearOnlineChoiceWait();
        app.online.syncState(app.engine.serializeState());
      }
    }
  }

  // ===== 対戦ボード描画 =====
  function getViewerIndex(state) {
    if (!state) return 0;
    if (state.mode === 'online') return app.online.myPlayerIndex;
    if (state.mode === 'local') {
      return state.phase === 'MULLIGAN' ? state.mulliganStep : state.activePlayer;
    }
    return 0;
  }

  function canCurrentViewerAct(state) {
    if (!state || state.phase === 'GAME_OVER') return false;
    const viewer = getViewerIndex(state);
    if (state.phase === 'MULLIGAN') {
      return state.mulliganStep === viewer && !state.players[viewer].isCpu;
    }
    if (state.mode === 'cpu') {
      return state.activePlayer === 0;
    }
    if (state.mode === 'online') {
      return state.activePlayer === app.online.myPlayerIndex && !app.onlineWaitingChoice;
    }
    return state.activePlayer === viewer;
  }

  function renderGame(state) {
    if (!state) return;

    const viewer = getViewerIndex(state);
    const opponent = 1 - viewer;

    // ローカル2人対戦のターン交代プライバシー幕
    if (state.mode === 'local' && document.getElementById('local-privacy-toggle').checked) {
      const currentActor = state.phase === 'MULLIGAN' ? state.mulliganStep : state.activePlayer;
      if (app.lastLocalPlayer !== null && app.lastLocalPlayer !== currentActor && state.phase !== 'GAME_OVER') {
        document.getElementById('privacy-title').textContent = `${state.players[currentActor].name} の番です`;
        document.getElementById('privacy-desc').textContent = '手札が見えないよう交代してからボタンを押してください。';
        document.getElementById('modal-privacy').style.display = 'flex';
      }
      app.lastLocalPlayer = currentActor;
    }

    // HUD更新（分かりやすい「先攻○T / 後攻○T」表記）
    document.getElementById('hud-turn-badge').textContent = app.engine.getTurnDisplayLabel();
    document.getElementById('hud-active-name').textContent =
      state.phase === 'MULLIGAN'
        ? `マリガン: ${state.players[state.mulliganStep].name}`
        : `${state.players[state.activePlayer].name} のターン`;
    document.getElementById('hud-phase-badge').textContent = N.PHASES[state.phase]?.label || state.phase;

    // Lv5 対戦決着時に自動で戦績＆学習ウェイトを更新（「最強を更新し続ける」）
    if (state.phase === 'GAME_OVER' && N.Lv5Meta) {
      const lr = N.Lv5Meta.recordMatchResult(state);
      if (lr) {
        if (lr.evolved) {
          app.engine.addLog(`🧬 Lv5極が敗因を学習し、第${lr.generation}世代へ最強ウェイトを更新しました！`);
          toast(`🧬 Lv5極が学習して第${lr.generation}世代へ進化しました！`, 'success');
        }
        renderLv5MetaPanel();
      }
    }

    document.querySelectorAll('#hud-phase-steps span').forEach((sp) => {
      sp.classList.toggle('active', sp.dataset.phase === state.phase);
    });

    document.getElementById('btn-undo').disabled = app.engine.history.length === 0 || state.mode === 'online';

    // 割り込み確認（AUTO / OFF）ボタンの現在表示を更新
    const intBtn = document.getElementById('btn-toggle-interrupt');
    if (intBtn) {
      const myIdx = state.mode === 'online' ? app.online.myPlayerIndex : viewer;
      const isAuto = !Array.isArray(state.interruptAuto) || state.interruptAuto[myIdx] !== false;
      intBtn.textContent = isAuto ? '⚡ 確認: AUTO' : '⚡ 確認: OFF';
      intBtn.className = `btn btn-xs ${isAuto ? 'btn-accent' : 'btn-ghost'}`;
    }

    // 相手＆自分盤面を描画
    renderPlayerBoard(document.getElementById('zone-opponent'), state, opponent, false, viewer);
    renderPlayerBoard(document.getElementById('zone-self'), state, viewer, true, viewer);

    // 中央操作バー描画
    renderCenterControls(state, viewer);

    // バトルログ描画
    renderBattleLog();

    // 効果の対象選択モーダルが必要なら開く
    if (state.pendingChoice) {
      const ch = state.pendingChoice;
      const isMyChoice =
        state.mode === 'online'
          ? ch.playerIndex === app.online.myPlayerIndex
          : !state.players[ch.playerIndex].isCpu;

      if (isMyChoice && !app.choiceModalState) {
        const chooserName = state.players[ch.playerIndex]?.name || '';
        openChoiceModal({
          title: ch.title,
          desc: ch.isInterrupt
            ? `[${chooserName}] 発動する割り込み効果を選ぶか、「発動しない」を選んで決定してください。`
            : `[${chooserName}] ${ch.count}枚選択してください。`,
          options: ch.options,
          count: ch.count,
          exact: true,
          hideCancel: true,
          onConfirm: (selectedUids) => {
            app.engine.resolvePendingChoice(selectedUids);
            syncOnlineIfNeeded();
            if (state.mode === 'cpu') N.CpuAI.scheduleIfNeeded(app.engine);
          }
        });
      }
    }

    if (state.mode === 'cpu') {
      N.CpuAI.scheduleIfNeeded(app.engine);
    }
  }

  function renderPlayerBoard(container, state, pIdx, isSelf, viewerIdx) {
    const p = state.players[pIdx];
    const isActiveTurn = state.activePlayer === pIdx && state.phase !== 'MULLIGAN';
    const canAct = canCurrentViewerAct(state);
    const isChoosingActionTarget = !isSelf && canAct && state.phase === 'ACTION' && !!app.selectedAttackerUid;

    container.className = `player-board ${isSelf ? 'self-board' : 'opponent-board'} ${isActiveTurn ? 'active-turn' : ''}`;

    // カラーラインHTML
    const colorLineHtml = p.colorLine
      .map((slot, idx) => {
        const col = N.COLORS[slot.color];
        const isPeeked = !slot.faceUp && slot.peekedBy[viewerIdx];
        let cls = 'color-slot';
        let style = '';
        let inner = '?';

        if (slot.faceUp) {
          cls += ' face-up';
          style = `background:${col.hex};border-color:#fff;`;
          inner = `${col.name}`;
        } else if (isPeeked) {
          cls += ' face-down peeked';
          style = `border-color:${col.hex};color:${col.hex};`;
          inner = `👁<br>${col.name}`;
        } else {
          cls += ' face-down';
          inner = `#${idx + 1}`;
        }

        if (isChoosingActionTarget) cls += ' targetable';

        return `<div class="${cls}" style="${style}" data-color-slot="${slot.uid}" data-owner="${pIdx}" title="${slot.faceUp ? `表向き：${col.name}` : isPeeked ? `確認済み：${col.name}` : '裏向きカラーカード'}">${inner}</div>`;
      })
      .join('');

    // にじエリア（7色進捗）
    const ownedRainbowColors = new Set(p.rainbowArea.map((s) => s.color));
    const rainbowHtml = N.COLOR_ORDER.map((c) => {
      const info = N.COLORS[c];
      if (ownedRainbowColors.has(c)) {
        return `<span class="rainbow-pip" style="background:${info.hex}" title="${info.name}（揃済）">${info.name}</span>`;
      }
      return `<span class="rainbow-pip empty" title="${info.name}（未）">${info.name}</span>`;
    }).join('');

    // フィールドライバーHTML
    const fieldHtml =
      p.field.length === 0
        ? `<div class="field-empty-hint">フィールド空き（ライバー最大5枚）</div>`
        : p.field
            .map((inst) => {
              const effP = app.engine.getEffectivePower(pIdx, inst);
              const isSelected = isSelf && app.selectedAttackerUid === inst.uid;
              const isAttackTarget = isChoosingActionTarget && inst.rested;
              const hasActivate =
                isSelf &&
                canAct &&
                state.phase === 'MAIN' &&
                !inst.activatedThisTurn &&
                N.EffectEngine.getEffectsForTiming(inst.card, 'ACTIVATE_MAIN').length > 0;
              const canDragAction = isSelf && canAct && state.phase === 'ACTION' && !inst.rested;
              return buildCardHtml(inst, {
                zone: 'field',
                owner: pIdx,
                effectivePower: effP,
                selected: isSelected,
                targetable: isAttackTarget,
                showActivate: hasActivate,
                draggable: canDragAction
              });
            })
            .join('');

    // チャンネル・ステージ・セットエリア
    const channelActivate =
      isSelf &&
      canAct &&
      state.phase === 'MAIN' &&
      p.channel &&
      !p.channel.activatedThisTurn &&
      N.EffectEngine.getEffectsForTiming(p.channel.card, 'ACTIVATE_MAIN').length > 0;

    const channelHtml = p.channel
      ? buildCardHtml(p.channel, { zone: 'channel', owner: pIdx, compact: true, showActivate: channelActivate })
      : '<span style="font-size:0.7rem;color:#64748b;">なし</span>';

    const stageActivate =
      isSelf &&
      canAct &&
      state.phase === 'MAIN' &&
      p.stage &&
      !p.stage.activatedThisTurn &&
      N.EffectEngine.getEffectsForTiming(p.stage.card, 'ACTIVATE_MAIN').length > 0;

    const stageHtml = p.stage
      ? buildCardHtml(p.stage, { zone: 'stage', owner: pIdx, compact: true, showActivate: stageActivate })
      : '<span style="font-size:0.7rem;color:#64748b;">空き(1)</span>';

    let setHtml = '<span style="font-size:0.7rem;color:#64748b;">空き(1)</span>';
    if (p.setCard) {
      if (isSelf) {
        const canDragSetPlay = canAct && state.phase === 'MAIN';
        setHtml = buildCardHtml(p.setCard, { zone: 'set', owner: pIdx, compact: true, draggable: canDragSetPlay });
      } else {
        setHtml = `<div class="tcg-card compact face-down-card">SET<br>裏向き</div>`;
      }
    }

    // 手札（自分のみ内容表示、相手は枚数のみ）
    const canDragHand = isSelf && canAct && (state.phase === 'MAIN' || state.phase === 'SET');
    const handSectionHtml = isSelf
      ? `
        <div class="hand-zone">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <span class="zone-label">✋ 自分の手札 (${p.hand.length}枚) — タップで効果確認${state.phase === 'MAIN' && canAct ? ' / 場へドラッグでプレイ' : state.phase === 'SET' && canAct ? ' / セットエリアへドラッグで配置' : ''}</span>
          </div>
          <div class="hand-cards-row">
            ${
              p.hand.length === 0
                ? '<div class="field-empty-hint">手札がありません</div>'
                : p.hand.map((inst) => buildCardHtml(inst, { zone: 'hand', owner: pIdx, draggable: canDragHand })).join('')
            }
          </div>
        </div>
      `
      : '';

    const headerHtml = `
      <div class="player-header-bar">
        <div class="player-title">
          <span>${isSelf ? '👤' : '🎯'} ${esc(p.name)}</span>
          ${isActiveTurn ? '<span class="tag-pill" style="background:#0f172a;color:#fff;">手番</span>' : ''}
        </div>
        <div class="player-stats">
          <span class="stat-chip">🃏 山札: <strong>${p.deck.length}</strong></span>
          <span class="stat-chip">✋ 手札: <strong>${p.hand.length}</strong></span>
          <span class="stat-chip clickable" data-open-log="${pIdx}">📜 ログ: <strong>${p.log.length}</strong></span>
          <span class="stat-chip" style="border-color:#ec4899;">🌈 にじ: <strong>${p.rainbowArea.length}/7</strong></span>
        </div>
      </div>
    `;

    const colorBarHtml = `
      <div class="color-zones-row ${isSelf ? 'self-color-row' : 'opp-color-row'}">
        <div class="color-line-wrap">
          <span class="zone-label">${isSelf ? '自分のカラーライン:' : '相手のカラーライン:'}</span>
          ${colorLineHtml || '<span style="font-size:0.75rem;color:#94a3b8;">すべてにじエリアへ移動済</span>'}
        </div>
        <div class="rainbow-area-wrap">
          <span class="zone-label">にじ(${p.rainbowArea.length}/7):</span>
          ${rainbowHtml}
        </div>
      </div>
    `;

    const boardMainHtml = `
      <div class="board-main-row">
        <div class="side-slots">
          <div class="mini-zone" data-drop-zone="channel" data-owner="${pIdx}"><div class="mini-zone-title">チャンネル</div>${channelHtml}</div>
          <div class="mini-zone" data-drop-zone="stage" data-owner="${pIdx}"><div class="mini-zone-title">ステージ</div>${stageHtml}</div>
          <div class="mini-zone ${isSelf ? 'mini-zone-set' : ''}" data-drop-zone="set" data-owner="${pIdx}"><div class="mini-zone-title">${isSelf ? 'セットエリア' : '相手セット'}</div>${setHtml}</div>
        </div>
        <div class="field-slots" data-drop-zone="field" data-owner="${pIdx}">${fieldHtml}</div>
      </div>
    `;

    // 相手は上がカラーライン・下がフィールド、自分は上がフィールド・下がカラーライン＆手札
    if (isSelf) {
      container.innerHTML = headerHtml + boardMainHtml + colorBarHtml + handSectionHtml;
    } else {
      container.innerHTML = headerHtml + colorBarHtml + boardMainHtml;
    }

    // イベント紐付け
    bindBoardEvents(container, state, pIdx, isSelf);
  }

  function buildCardHtml(inst, opts) {
    const card = inst.card;
    const imgUrl = N.resolveImageUrl(card);
    const cls = N.CLASSES[card.cardClass];
    const borderCol = cls ? cls.color : card.colors && card.colors[0] ? N.COLORS[card.colors[0]]?.hex : '#475569';
    const power = opts.effectivePower !== undefined ? opts.effectivePower : card.power;
    const powerClass =
      opts.effectivePower !== undefined && opts.effectivePower > card.power
        ? 'buffed'
        : opts.effectivePower !== undefined && opts.effectivePower < card.power
        ? 'debuffed'
        : '';

    const classes = ['tcg-card'];
    if (opts.compact) classes.push('compact');
    if (inst.rested) classes.push('rested');
    if (opts.selected) classes.push('selected');
    if (opts.targetable) classes.push('targetable');
    if (opts.draggable) classes.push('draggable-card');

    const dots = (card.colors || [])
      .map((c) => `<span class="color-dot" style="background:${N.COLORS[c]?.hex || '#fff'}" title="${N.COLORS[c]?.name || c}"></span>`)
      .join('');

    return `
      <div class="${classes.join(' ')}" style="border-color:${borderCol}" data-card-uid="${inst.uid}" data-zone="${opts.zone}" data-owner="${opts.owner}">
        ${imgUrl ? `<img class="tcg-card-bg-img" src="${esc(imgUrl)}" alt="" onerror="this.style.display='none'">` : ''}
        <div class="tcg-card-top">
          ${card.type !== 'CHANNEL' && card.type !== 'COLOR' ? `<span class="lv-badge">Lv${card.lv}</span>` : `<span class="lv-badge">${cls ? cls.symbol : 'CH'}</span>`}
          <div class="color-dots">${dots}</div>
        </div>
        <div class="tcg-card-mid">
          <div class="tcg-card-name">${esc(card.name)}</div>
          ${!opts.compact ? `<div class="tcg-card-type-line">${esc(N.CARD_TYPES[card.type] || card.type)}${inst.frozen ? ' ❄' : ''}${inst.cantColorCall || inst.cantAttack ? ' 🚫' : ''}${app.engine.hasBlocker && app.engine.hasBlocker(inst) ? ' 🛡' : ''}${Array.isArray(inst.underCards) && inst.underCards.length > 0 ? ` 📦${inst.underCards.length}` : ''}${card.effectCode ? ' ⚡' : ''}</div>` : `${Array.isArray(inst.underCards) && inst.underCards.length > 0 ? `<div class="tcg-card-type-line">📦下:${inst.underCards.length}</div>` : ''}`}
        </div>
        ${opts.showActivate ? `<button type="button" class="card-activate-btn" data-activate-uid="${inst.uid}">起動</button>` : ''}
        <div class="tcg-card-bottom">
          ${card.type === 'LIVER' ? `<span class="power-badge ${powerClass}">${power}</span>` : '<span></span>'}
          <button type="button" class="card-info-btn" data-info-uid="${inst.uid}" title="カード詳細">i</button>
        </div>
      </div>
    `;
  }

  function bindBoardEvents(container, state, pIdx, isSelf) {
    const canAct = canCurrentViewerAct(state);

    // ログ一覧閲覧
    container.querySelectorAll('[data-open-log]').forEach((el) => {
      el.addEventListener('click', () => {
        const ownerIdx = parseInt(el.dataset.openLog, 10);
        const owner = state.players[ownerIdx];
        openChoiceModal({
          title: `${owner.name} のログ一覧 (${owner.log.length}枚)`,
          desc: 'カードをクリックすると詳細を確認できます。',
          readOnly: true,
          options: [...owner.log].reverse().map((c) => ({
            uid: c.uid,
            card: c.card,
            label: c.card.name,
            sub: `Lv${c.card.lv} / ${N.CARD_TYPES[c.card.type]}`
          }))
        });
      });
    });

    // 詳細ボタン
    container.querySelectorAll('[data-info-uid]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const uid = btn.dataset.infoUid;
        const found = findInstanceAnywhere(state, pIdx, uid);
        if (found) {
          showCardDetail(found.card, {
            effectivePower: app.engine.getEffectivePower(pIdx, found),
            tempPower: found.tempPower
          });
        }
      });
    });

    // 起動メインボタン
    container.querySelectorAll('[data-activate-uid]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!canAct) return;
        const res = app.engine.activateMainEffect(pIdx, btn.dataset.activateUid);
        if (!res.ok) toast(res.error, 'error');
        else syncOnlineIfNeeded();
      });
    });

    // カード本体：クリック＝効果確認（詳細モーダル表示）／ドラッグ＆ドロップ＝プレイ・セット・攻撃・カラーコール
    container.querySelectorAll('.tcg-card[data-card-uid]').forEach((el) => {
      const uid = el.dataset.cardUid;
      const zone = el.dataset.zone;
      const owner = parseInt(el.dataset.owner, 10);

      const openCardDetailWithActions = () => {
        const inst = findInstanceAnywhere(state, owner, uid);
        if (!inst) return;

        // もしアクションフェイズで行動元選択中かつ相手ヨコライバーをクリックした場合は即アタック確認（補助）
        if (!isSelf && canAct && state.phase === 'ACTION' && zone === 'field' && app.selectedAttackerUid && inst.rested) {
          const attackerUid = app.selectedAttackerUid;
          app.selectedAttackerUid = null;
          const res = app.engine.attackLiver(state.activePlayer, attackerUid, uid);
          if (!res.ok) toast(res.error, 'error');
          else syncOnlineIfNeeded();
          return;
        }

        // クリック時は常に効果・詳細を表示し、状況に応じたクイック行動ボタンもモーダル内に表示
        const quickActions = [];
        if (isSelf && canAct && state.phase === 'MAIN' && (zone === 'hand' || zone === 'set')) {
          quickActions.push({
            label: `▶ このカードをプレイ (Lv${inst.card.lv})`,
            cls: 'btn-primary',
            onClick: () => initiatePlayCard(owner, inst, zone)
          });
        }
        if (isSelf && canAct && state.phase === 'SET' && zone === 'hand') {
          quickActions.push({
            label: '🃏 セットエリアに裏向きで置く',
            cls: 'btn-accent',
            onClick: () => {
              const res = app.engine.setCardFromHand(owner, uid);
              if (!res.ok) toast(res.error, 'error');
              else syncOnlineIfNeeded();
            }
          });
        }
        if (isSelf && canAct && state.phase === 'MAIN' && (zone === 'field' || zone === 'stage' || zone === 'channel')) {
          const hasAct = !inst.activatedThisTurn && N.EffectEngine.getEffectsForTiming(inst.card, 'ACTIVATE_MAIN').length > 0;
          if (hasAct) {
            quickActions.push({
              label: '⚡ 起動メインを発動',
              cls: 'btn-secondary',
              onClick: () => {
                const res = app.engine.activateMainEffect(owner, uid);
                if (!res.ok) toast(res.error, 'error');
                else syncOnlineIfNeeded();
              }
            });
          }
        }
        if (isSelf && canAct && state.phase === 'ACTION' && zone === 'field' && !inst.rested) {
          quickActions.push({
            label: '⚔ アタック / カラーコール対象を選ぶ',
            cls: 'btn-primary',
            onClick: () => {
              app.selectedAttackerUid = uid;
              renderGame(state);
            }
          });
        }

        showCardDetail(inst.card, {
          effectivePower: app.engine.getEffectivePower(owner, inst),
          tempPower: inst.tempPower,
          actions: quickActions
        });
      };

      const isDraggable = el.classList.contains('draggable-card');
      if (!isDraggable) {
        el.addEventListener('click', openCardDetailWithActions);
        return;
      }

      // Pointer Events による PCマウス＆スマホタッチ両対応 ドラッグ＆ドロップ
      el.addEventListener('pointerdown', (downEvent) => {
        if (downEvent.button !== undefined && downEvent.button !== 0) return;
        if (downEvent.target.closest('button')) return;

        const inst = findInstanceAnywhere(state, owner, uid);
        if (!inst) return;

        const startX = downEvent.clientX;
        const startY = downEvent.clientY;
        let isDragging = false;
        let ghostEl = null;
        let activeZones = [];
        let lastHoverEl = null;

        // このカードの有効なドロップ先一覧を取得
        const getValidDropTargets = () => {
          const targets = [];
          if (state.phase === 'MAIN' && (zone === 'hand' || zone === 'set')) {
            if (inst.card.type === 'STAGE') {
              const stZone = document.querySelector(`.self-board [data-drop-zone="stage"]`);
              const fldZone = document.querySelector(`.self-board [data-drop-zone="field"]`);
              if (stZone) targets.push({ el: stZone, action: 'PLAY' });
              if (fldZone) targets.push({ el: fldZone, action: 'PLAY' });
            } else {
              const fldZone = document.querySelector(`.self-board [data-drop-zone="field"]`);
              const ctrBar = document.getElementById('center-control-bar');
              if (fldZone) targets.push({ el: fldZone, action: 'PLAY' });
              if (ctrBar && inst.card.type === 'EVENT') targets.push({ el: ctrBar, action: 'PLAY' });
            }
          } else if (state.phase === 'SET' && zone === 'hand') {
            const setZone = document.querySelector(`.self-board [data-drop-zone="set"]`);
            const fldZone = document.querySelector(`.self-board [data-drop-zone="field"]`);
            if (setZone) targets.push({ el: setZone, action: 'SET' });
            if (fldZone) targets.push({ el: fldZone, action: 'SET' });
          } else if (state.phase === 'ACTION' && zone === 'field' && !inst.rested) {
            document.querySelectorAll('.opponent-board .color-slot[data-color-slot]').forEach((slotEl) => {
              targets.push({ el: slotEl, action: 'COLOR_CALL', slotUid: slotEl.dataset.colorSlot });
            });
            document.querySelectorAll('.opponent-board .tcg-card.rested[data-zone="field"]').forEach((enemyEl) => {
              targets.push({ el: enemyEl, action: 'ATTACK', targetUid: enemyEl.dataset.cardUid });
            });
          }
          return targets;
        };

        const cleanup = () => {
          document.removeEventListener('pointermove', onMove);
          document.removeEventListener('pointerup', onUp);
          document.removeEventListener('pointercancel', onCancel);
          el.classList.remove('dragging-source');
          if (ghostEl) {
            ghostEl.remove();
            ghostEl = null;
          }
          activeZones.forEach((z) => z.el.classList.remove('drop-zone-active', 'drop-zone-hover'));
          activeZones = [];
          lastHoverEl = null;
        };

        const findHoveredTarget = (clientX, clientY) => {
          for (const z of activeZones) {
            const rect = z.el.getBoundingClientRect();
            if (clientX >= rect.left - 8 && clientX <= rect.right + 8 && clientY >= rect.top - 8 && clientY <= rect.bottom + 8) {
              return z;
            }
          }
          return null;
        };

        const onMove = (moveEvent) => {
          const dx = moveEvent.clientX - startX;
          const dy = moveEvent.clientY - startY;
          const dist = Math.hypot(dx, dy);

          if (!isDragging) {
            // 手札の横スクロールを優先（タッチで水平方向に大きく動いた場合はドラッグをキャンセル）
            if (zone === 'hand' && moveEvent.pointerType === 'touch' && Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.4) {
              cleanup();
              return;
            }
            if (dist < 10) return;

            isDragging = true;
            el.classList.add('dragging-source');
            ghostEl = el.cloneNode(true);
            ghostEl.classList.remove('dragging-source', 'rested');
            ghostEl.classList.add('drag-ghost');
            document.body.appendChild(ghostEl);

            activeZones = getValidDropTargets();
            activeZones.forEach((z) => z.el.classList.add('drop-zone-active'));
          }

          if (isDragging) {
            moveEvent.preventDefault();
            ghostEl.style.left = `${moveEvent.clientX}px`;
            ghostEl.style.top = `${moveEvent.clientY}px`;

            const hovered = findHoveredTarget(moveEvent.clientX, moveEvent.clientY);
            if (lastHoverEl && (!hovered || hovered.el !== lastHoverEl)) {
              lastHoverEl.classList.remove('drop-zone-hover');
              lastHoverEl = null;
            }
            if (hovered && hovered.el !== lastHoverEl) {
              hovered.el.classList.add('drop-zone-hover');
              lastHoverEl = hovered.el;
            }
          }
        };

        const onUp = (upEvent) => {
          const wasDragging = isDragging;
          const dropped = wasDragging ? findHoveredTarget(upEvent.clientX, upEvent.clientY) : null;
          cleanup();

          if (!wasDragging) {
            // ドラッグせず短押しクリック → カード効果・詳細を確認！
            openCardDetailWithActions();
            return;
          }

          if (!dropped) return;

          if (dropped.action === 'PLAY') {
            initiatePlayCard(owner, inst, zone);
          } else if (dropped.action === 'SET') {
            const res = app.engine.setCardFromHand(owner, uid);
            if (!res.ok) toast(res.error, 'error');
            else syncOnlineIfNeeded();
          } else if (dropped.action === 'COLOR_CALL') {
            app.selectedAttackerUid = null;
            const res = app.engine.colorCall(state.activePlayer, uid, dropped.slotUid);
            if (!res.ok) toast(res.error, 'error');
            else syncOnlineIfNeeded();
          } else if (dropped.action === 'ATTACK') {
            app.selectedAttackerUid = null;
            const res = app.engine.attackLiver(state.activePlayer, uid, dropped.targetUid);
            if (!res.ok) toast(res.error, 'error');
            else syncOnlineIfNeeded();
          }
        };

        const onCancel = () => cleanup();

        document.addEventListener('pointermove', onMove, { passive: false });
        document.addEventListener('pointerup', onUp);
        document.addEventListener('pointercancel', onCancel);
      });
    });

    // 相手カラーラインクリック（カラーコール実行）
    container.querySelectorAll('.color-slot[data-color-slot]').forEach((el) => {
      el.addEventListener('click', () => {
        if (!isSelf && canAct && state.phase === 'ACTION' && app.selectedAttackerUid) {
          const attackerUid = app.selectedAttackerUid;
          app.selectedAttackerUid = null;
          const res = app.engine.colorCall(state.activePlayer, attackerUid, el.dataset.colorSlot);
          if (!res.ok) toast(res.error, 'error');
          else syncOnlineIfNeeded();
        }
      });
    });
  }

  function findInstanceAnywhere(state, pIdx, uid) {
    const p = state.players[pIdx];
    if (p.channel && p.channel.uid === uid) return p.channel;
    if (p.stage && p.stage.uid === uid) return p.stage;
    if (p.setCard && p.setCard.uid === uid) return p.setCard;
    return p.field.find((c) => c.uid === uid) || p.hand.find((c) => c.uid === uid) || p.log.find((c) => c.uid === uid) || null;
  }

  // カードプレイ時のコスト＆フィールド入れ替え対話フロー
  function initiatePlayCard(pIdx, inst, source) {
    const p = app.engine.state.players[pIdx];
    const lv = inst.card.lv || 0;

    // コスト候補：自分自身を除く手札＋フィールド（椎名唯華 BP01-041 等の2枚分コスト対応）
    const costMap = {};
    const costOptions = [
      ...p.hand
        .filter((c) => c.uid !== inst.uid)
        .map((c) => {
          costMap[c.uid] = 1;
          return { uid: c.uid, card: c.card, label: `[手札] ${c.card.name}`, sub: `Lv${c.card.lv}` };
        }),
      ...p.field.map((c) => {
        const cv = app.engine.getCostValueForCard(pIdx, inst, c.uid);
        costMap[c.uid] = cv;
        return {
          uid: c.uid,
          card: c.card,
          label: `[場] ${c.card.name}${cv >= 2 ? ' ★2枚分' : ''}`,
          sub: `P${app.engine.getEffectivePower(pIdx, c)} / ${c.rested ? 'ヨコ' : 'タテ'}${cv >= 2 ? ' / コスト2枚分' : ''}`
        };
      })
    ];

    const maxPayable = Object.values(costMap).reduce((s, v) => s + v, 0);
    if (maxPayable < lv) {
      toast(`コスト不足です（必要: 合計${lv}枚分 / 現在最大${maxPayable}枚分）`, 'error');
      return;
    }

    const executeWithCosts = (costUids) => {
      const fieldCosts = costUids.filter((u) => p.field.some((f) => f.uid === u)).length;
      const needReplace = inst.card.type === 'LIVER' && p.field.length - fieldCosts >= N.RULES.FIELD_LIMIT;

      if (needReplace) {
        const remainingField = p.field.filter((f) => !costUids.includes(f.uid));
        openChoiceModal({
          title: 'フィールド満杯（5枚）：ログに送るライバーを選択',
          desc: `${inst.card.name} を出すために、入れ替えてログに送るライバーを1体選んでください。`,
          options: remainingField.map((c) => ({ uid: c.uid, card: c.card, label: c.card.name, sub: `P${app.engine.getEffectivePower(pIdx, c)}` })),
          count: 1,
          exact: true,
          onConfirm: (sel) => {
            const res = app.engine.playCard(pIdx, inst.uid, source, costUids, sel[0]);
            if (!res.ok) toast(res.error, 'error');
            else syncOnlineIfNeeded();
          }
        });
      } else {
        const res = app.engine.playCard(pIdx, inst.uid, source, costUids, null);
        if (!res.ok) toast(res.error, 'error');
        else syncOnlineIfNeeded();
      }
    };

    if (lv === 0) {
      executeWithCosts([]);
    } else {
      openChoiceModal({
        title: `${inst.card.name}（Lv${lv}）のコスト支払い`,
        desc: `手札またはフィールドから合計${lv}枚分選んでログに送ります（セット・ステージは選択不可）。`,
        options: costOptions,
        count: lv,
        costMode: true,
        costMap,
        exact: true,
        onConfirm: (selectedUids) => {
          executeWithCosts(selectedUids);
        }
      });
    }
  }

  // 中央操作バー
  function renderCenterControls(state, viewer) {
    const hintEl = document.getElementById('action-hint');
    const btnsEl = document.getElementById('center-buttons');
    const canAct = canCurrentViewerAct(state);
    btnsEl.innerHTML = '';

    if (state.phase === 'GAME_OVER') {
      const winner = state.players[state.winner];
      hintEl.innerHTML = `🏆 <strong>${esc(winner.name)} の勝利！</strong> — ${esc(state.winReason)}`;
      const btn = document.createElement('button');
      btn.className = 'btn btn-primary';
      btn.textContent = '🔄 もう一度遊ぶ';
      btn.addEventListener('click', () => {
        document.getElementById('play-setup-bar').style.display = 'block';
      });
      btnsEl.appendChild(btn);
      return;
    }

    if (state.phase === 'MULLIGAN') {
      const mPlayer = state.players[state.mulliganStep];
      if (state.mode === 'online' && app.onlineWaitingChoice) {
      hintEl.textContent = '⏳ 相手の割り込み・効果発動確認を待っています（最大30秒）...';
      const skipBtn = document.createElement('button');
      skipBtn.className = 'btn btn-xs btn-ghost';
      skipBtn.textContent = '⏩ 応答がない場合はスキップ';
      skipBtn.addEventListener('click', forceSkipOnlineChoiceWait);
      btnsEl.appendChild(skipBtn);
      return;
    }

    if (!canAct) {
        hintEl.textContent = `⏳ ${mPlayer.name} のマリガン判断を待っています...`;
        return;
      }
      hintEl.textContent = `🃏 マリガン（${mPlayer.name}）：初期手札 ${mPlayer.hand.length}枚 をキープするか、1度だけ全戻しで引き直せます。`;
      const keepBtn = document.createElement('button');
      keepBtn.className = 'btn btn-success';
      keepBtn.textContent = '👌 この手札でキープ';
      keepBtn.addEventListener('click', () => {
        app.engine.resolveMulligan(state.mulliganStep, false);
        syncOnlineIfNeeded();
      });

      const redrawBtn = document.createElement('button');
      redrawBtn.className = 'btn btn-accent';
      redrawBtn.textContent = '🔄 全戻しで引き直す（1回限り）';
      redrawBtn.addEventListener('click', () => {
        app.engine.resolveMulligan(state.mulliganStep, true);
        syncOnlineIfNeeded();
      });

      btnsEl.appendChild(keepBtn);
      btnsEl.appendChild(redrawBtn);
      return;
    }

    if (state.mode === 'online' && app.onlineWaitingChoice) {
      hintEl.textContent = '⏳ 相手の割り込み・効果発動確認を待っています（最大30秒）...';
      const skipBtn = document.createElement('button');
      skipBtn.className = 'btn btn-xs btn-ghost';
      skipBtn.textContent = '⏩ 応答がない場合はスキップ';
      skipBtn.addEventListener('click', forceSkipOnlineChoiceWait);
      btnsEl.appendChild(skipBtn);
      return;
    }

    if (!canAct) {
      hintEl.textContent = `⏳ ${state.players[state.activePlayer].name} の操作を待っています...`;
      return;
    }

    if (state.phase === 'MAIN') {
      hintEl.textContent = '🎴 メインフェイズ：カードをクリックで効果確認 ／ 場へドラッグ＆ドロップでプレイできます。';
      const nextBtn = document.createElement('button');
      nextBtn.className = 'btn btn-primary';
      nextBtn.textContent = state.turn === 1 ? '次へ（先攻1Tはセットフェイズへ）▶' : '⚔ アクションフェイズへ ▶';
      nextBtn.addEventListener('click', () => {
        app.selectedAttackerUid = null;
        app.engine.nextPhase();
        syncOnlineIfNeeded();
      });
      btnsEl.appendChild(nextBtn);
    } else if (state.phase === 'ACTION') {
      if (app.selectedAttackerUid) {
        const attacker = state.players[viewer].field.find((c) => c.uid === app.selectedAttackerUid);
        const colNames = attacker ? (attacker.card.colors || []).map((c) => N.COLORS[c]?.name || c).join('/') : '';
        hintEl.innerHTML = `🎯 <strong>${esc(attacker?.card.name || '')}</strong>（色: ${esc(colNames || 'なし')}）を選択中 → 相手のカラーカード（カラーコール）またはヨコ向きライバー（アタック）をクリック！`;
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'btn btn-ghost';
        cancelBtn.textContent = '選択解除';
        cancelBtn.addEventListener('click', () => {
          app.selectedAttackerUid = null;
          renderGame(state);
        });
        btnsEl.appendChild(cancelBtn);
      } else {
        hintEl.textContent = '⚔ アクションフェイズ：クリックで効果確認 ／ 自分のタテライバーを相手カラーやヨコライバーへドラッグして行動！';
      }
      const nextBtn = document.createElement('button');
      nextBtn.className = 'btn btn-primary';
      nextBtn.textContent = '🃏 セットフェイズへ ▶';
      nextBtn.addEventListener('click', () => {
        app.selectedAttackerUid = null;
        app.engine.nextPhase();
        syncOnlineIfNeeded();
      });
      btnsEl.appendChild(nextBtn);
    } else if (state.phase === 'SET') {
      hintEl.textContent = '🃏 セットフェイズ：クリックで効果確認 ／ 手札をセットエリアへドラッグで裏向き配置（置かずに終了も可）。';
      const endBtn = document.createElement('button');
      endBtn.className = 'btn btn-accent';
      endBtn.textContent = '🌙 セットせずターン終了 ▶';
      endBtn.addEventListener('click', () => {
        app.engine.nextPhase();
        syncOnlineIfNeeded();
      });
      btnsEl.appendChild(endBtn);
    }
  }

  function renderBattleLog() {
    const list = document.getElementById('battle-log-list');
    if (!app.engine.state) return;
    list.innerHTML = app.engine.state.logs.map((line) => `<div class="log-entry">${esc(line)}</div>`).join('');
    list.scrollTop = list.scrollHeight;
  }

  // ===== ハイブリッド手動補助パネル =====
  function openManualPanel() {
    const s = app.engine.state;
    if (!s) return;
    const body = document.getElementById('modal-manual-body');
    const renderBody = () => {
      const st = app.engine.state;
      body.innerHTML = st.players
        .map((p, idx) => {
          const fieldRows = p.field
            .map(
              (c) => `
              <div class="manual-card-row">
                <span><strong>${esc(c.card.name)}</strong> (P:${app.engine.getEffectivePower(idx, c)} / ${c.rested ? 'ヨコ' : 'タテ'})</span>
                <div class="btn-row wrap">
                  <button class="btn btn-xs btn-ghost" data-man="TOGGLE_REST" data-p="${idx}" data-u="${c.uid}">タテ/ヨコ</button>
                  <button class="btn btn-xs btn-ghost" data-man="POWER_UP" data-p="${idx}" data-u="${c.uid}">+1000</button>
                  <button class="btn btn-xs btn-ghost" data-man="POWER_DOWN" data-p="${idx}" data-u="${c.uid}">-1000</button>
                  <button class="btn btn-xs btn-ghost" data-man="RETURN_TO_HAND" data-p="${idx}" data-u="${c.uid}">手札へ</button>
                  <button class="btn btn-xs btn-danger" data-man="SEND_TO_LOG" data-p="${idx}" data-u="${c.uid}">ログ送り</button>
                </div>
              </div>
            `
            )
            .join('');

          const colorRows = p.colorLine
            .map((slot, cIdx) => {
              const info = N.COLORS[slot.color];
              return `
                <div class="manual-card-row">
                  <span>カラー #${cIdx + 1}（${slot.faceUp ? `表:${info.name}` : '裏向き'}）</span>
                  <div class="btn-row">
                    <button class="btn btn-xs btn-ghost" data-man="TOGGLE_COLOR_FACE" data-p="${idx}" data-u="${slot.uid}">表/裏切替</button>
                    <button class="btn btn-xs btn-accent" data-man="MOVE_COLOR_TO_RAINBOW" data-p="${idx}" data-u="${slot.uid}">にじエリアへ</button>
                  </div>
                </div>
              `;
            })
            .join('');

          const logQuick = p.log
            .slice(-5)
            .reverse()
            .map(
              (c) => `
              <div class="manual-card-row">
                <span>[ログ] ${esc(c.card.name)} (Lv${c.card.lv})</span>
                <div class="btn-row">
                  <button class="btn btn-xs btn-ghost" data-man="RETURN_TO_HAND" data-p="${idx}" data-u="${c.uid}">手札回収</button>
                  <button class="btn btn-xs btn-secondary" data-man="DEPLOY_FREE" data-p="${idx}" data-u="${c.uid}">無料登場</button>
                </div>
              </div>
            `
            )
            .join('');

          return `
            <div class="manual-section">
              <div class="pane-header">
                <h3>${esc(p.name)}（山札:${p.deck.length} / 手札:${p.hand.length} / ログ:${p.log.length} / にじ:${p.rainbowArea.length}）</h3>
                <div class="btn-row">
                  <button class="btn btn-xs btn-primary" data-man="DRAW" data-p="${idx}">＋1ドロー</button>
                  <button class="btn btn-xs btn-ghost" data-man="SHUFFLE_DECK" data-p="${idx}">シャッフル</button>
                  ${p.rainbowArea.length > 0 ? `<button class="btn btn-xs btn-ghost" data-man="RETURN_RAINBOW" data-p="${idx}" data-u="${p.rainbowArea[p.rainbowArea.length - 1].uid}">にじ→ライン戻し</button>` : ''}
                </div>
              </div>
              <div style="margin-bottom:6px;"><strong>フィールド</strong>${fieldRows || '<div class="help-xs">なし</div>'}</div>
              <div style="margin-bottom:6px;"><strong>カラーライン</strong>${colorRows || '<div class="help-xs">なし</div>'}</div>
              <div><strong>ログ（直近5枚）</strong>${logQuick || '<div class="help-xs">なし</div>'}</div>
            </div>
          `;
        })
        .join('');

      body.querySelectorAll('[data-man]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.man;
          const pIdx = parseInt(btn.dataset.p, 10);
          const uid = btn.dataset.u;
          if (act === 'POWER_UP') app.engine.manualAction('ADJUST_POWER', { playerIndex: pIdx, uid, delta: 1000 });
          else if (act === 'POWER_DOWN') app.engine.manualAction('ADJUST_POWER', { playerIndex: pIdx, uid, delta: -1000 });
          else if (act === 'RETURN_RAINBOW') app.engine.manualAction('RETURN_RAINBOW_TO_LINE', { playerIndex: pIdx, uid });
          else app.engine.manualAction(act, { playerIndex: pIdx, uid, count: 1 });
          syncOnlineIfNeeded();
          renderBody();
        });
      });
    };

    renderBody();
    document.getElementById('modal-manual').style.display = 'flex';
  }

  // ===== デッキ構築タブ（シャドバ風 3画面切替：一覧 → 詳細 → 編集） =====
  function getDeckThumbnailCard(deck) {
    if (!deck) return null;
    if (deck.thumbnailId && app.cardMap.has(deck.thumbnailId)) {
      return app.cardMap.get(deck.thumbnailId);
    }
    if (deck.channelId && app.cardMap.has(deck.channelId)) {
      return app.cardMap.get(deck.channelId);
    }
    const firstId = (deck.cards || [])[0];
    return firstId && app.cardMap.has(firstId) ? app.cardMap.get(firstId) : null;
  }

  function setDeckViewMode(mode, deckId) {
    app.deckViewMode = mode;
    if (deckId !== undefined) {
      app.currentDeckId = deckId;
    }
    if (mode === 'detail' || mode === 'edit') {
      if (deckId !== null) loadDeckIntoEditor(app.currentDeckId);
    }
    renderDeckBuilder();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function loadDeckIntoEditor(deckId) {
    const found = app.decks.find((d) => d.id === deckId);
    if (found) {
      app.editingDeck = JSON.parse(JSON.stringify(found));
    } else {
      const defaultCh = app.cards.find((c) => c.type === 'CHANNEL');
      app.editingDeck = {
        id: `deck-${Date.now()}`,
        name: '新しいデッキ',
        channelId: defaultCh ? defaultCh.id : '',
        thumbnailId: defaultCh ? defaultCh.id : '',
        colorIds: N.COLOR_ORDER.map((col) => {
          const fromPool = app.cards.find((c) => c.type === 'COLOR' && c.colors.includes(col));
          return fromPool ? fromPool.id : `COL-${col}`;
        }),
        cards: []
      };
    }
  }

  function buildCostCurveData(cardIds) {
    const bins = { '0': 0, '1': 0, '2': 0, '3': 0, '4': 0, '5+': 0 };
    (cardIds || []).forEach((cid) => {
      const c = app.cardMap.get(cid);
      if (!c) return;
      const key = c.lv >= 5 ? '5+' : String(c.lv);
      bins[key]++;
    });
    return bins;
  }

  // 7色＋無色の枚数分布を集計（多色カードは持つ各色それぞれに+1カウント）
  function buildColorDistributionData(cardIds) {
    const counts = { R: 0, O: 0, Y: 0, G: 0, B: 0, I: 0, V: 0, NONE: 0 };
    (cardIds || []).forEach((cid) => {
      const c = app.cardMap.get(cid);
      if (!c) return;
      const cols = Array.isArray(c.colors) ? c.colors.filter((col) => counts[col] !== undefined) : [];
      if (cols.length === 0) {
        counts.NONE++;
      } else {
        cols.forEach((col) => {
          counts[col]++;
        });
      }
    });
    return counts;
  }

  function renderDeckBuilder() {
    document.getElementById('deck-view-list').style.display = app.deckViewMode === 'list' ? 'block' : 'none';
    document.getElementById('deck-view-detail').style.display = app.deckViewMode === 'detail' ? 'block' : 'none';
    document.getElementById('deck-view-edit').style.display = app.deckViewMode === 'edit' ? 'block' : 'none';

    if (app.deckViewMode === 'list') {
      renderDeckListView();
    } else if (app.deckViewMode === 'detail') {
      renderDeckDetailView();
    } else {
      renderDeckEditView();
    }
  }

  // ① デッキ一覧ギャラリー描画
  function renderDeckListView() {
    const grid = document.getElementById('deck-gallery-grid');
    if (app.decks.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;padding:28px;">
          <h3>デッキがまだありません</h3>
          <p class="help-text">「＋ 新規デッキ作成」または「📥 コード / URL読込」からデッキを作成してください。</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = app.decks
      .map((d) => {
        const ch = app.cardMap.get(d.channelId);
        const cls = ch && ch.cardClass ? N.CLASSES[ch.cardClass] : null;
        const thumbCard = getDeckThumbnailCard(d);
        const imgUrl = thumbCard ? N.resolveImageUrl(thumbCard) : '';
        const val = N.validateDeck(d, app.cardMap);
        const total = (d.cards || []).length;

        return `
          <div class="deck-box-card" data-open-deck="${esc(d.id)}">
            <div class="deck-box-cover">
              ${imgUrl ? `<img src="${esc(imgUrl)}" alt="${esc(d.name)}" onerror="this.style.display='none'">` : `<div class="deck-box-cover-fallback">${cls ? cls.symbol : '🃏'}</div>`}
              ${cls ? `<span class="deck-box-class-pill" style="background:${cls.color}">${cls.symbol} ${cls.name}</span>` : ''}
              <span class="deck-box-count-pill ${val.valid ? 'valid' : ''}">${total}/50 ${val.valid ? '✓' : '⚠'}</span>
            </div>
            <div class="deck-box-body">
              <div class="deck-box-title">${esc(d.name)}</div>
              <div class="deck-box-sub">
                <span>CH: ${esc(ch ? ch.name : '未設定')}</span>
                <span>開く ▶</span>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-open-deck]').forEach((el) => {
      el.addEventListener('click', () => {
        setDeckViewMode('detail', el.dataset.openDeck);
      });
    });
  }

  // ② 個別デッキ詳細ビュー描画（カード一覧＋枚数＋コストカーブ）
  function renderDeckDetailView() {
    const deck = app.decks.find((d) => d.id === app.currentDeckId);
    if (!deck) {
      setDeckViewMode('list');
      return;
    }

    const ch = app.cardMap.get(deck.channelId);
    const cls = ch && ch.cardClass ? N.CLASSES[ch.cardClass] : null;
    const thumbCard = getDeckThumbnailCard(deck);
    const thumbUrl = thumbCard ? N.resolveImageUrl(thumbCard) : '';
    const val = N.validateDeck(deck, app.cardMap);

    // 種類別＆コストカーブ集計
    const typeCounts = { LIVER: 0, EVENT: 0, STAGE: 0 };
    (deck.cards || []).forEach((cid) => {
      const c = app.cardMap.get(cid);
      if (c && typeCounts[c.type] !== undefined) typeCounts[c.type]++;
    });
    const bins = buildCostCurveData(deck.cards);
    const maxBin = Math.max(1, ...Object.values(bins));
    const curveHtml = Object.entries(bins)
      .map(([lv, cnt]) => {
        const pct = Math.round((cnt / maxBin) * 100);
        return `
          <div class="curve-col">
            <span class="curve-num">${cnt}</span>
            <div class="curve-bar" style="height:${Math.max(4, pct)}%"></div>
            <span class="curve-lv">Lv${lv}</span>
          </div>
        `;
      })
      .join('');

    const colCounts = buildColorDistributionData(deck.cards);
    const maxCol = Math.max(1, ...Object.values(colCounts));
    const colorOrderWithNone = [...N.COLOR_ORDER, 'NONE'];
    const colorCurveHtml = colorOrderWithNone
      .map((code) => {
        const cnt = colCounts[code] || 0;
        const pct = Math.round((cnt / maxCol) * 100);
        const info = N.COLORS[code];
        const hex = info ? info.hex : '#94a3b8';
        const label = info ? info.name : '無';
        const isZeroColor = code !== 'NONE' && cnt === 0;
        return `
          <div class="curve-col ${isZeroColor ? 'zero-color' : ''}" title="${label}: ${cnt}枚">
            <span class="curve-num">${cnt}</span>
            <div class="curve-bar color-bar" style="height:${cnt > 0 ? Math.max(6, pct) : 3}%;background:${cnt > 0 ? hex : '#e2e8f0'}"></div>
            <span class="curve-lv" style="color:${info ? hex : '#64748b'}">${label}</span>
          </div>
        `;
      })
      .join('');

    document.getElementById('deck-detail-hero').innerHTML = `
      <div class="deck-detail-thumb">
        ${thumbUrl ? `<img src="${esc(thumbUrl)}" alt="${esc(deck.name)}" onerror="this.style.display='none'">` : `<div class="deck-box-cover-fallback">${cls ? cls.symbol : '🃏'}</div>`}
      </div>
      <div class="deck-detail-meta">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          ${cls ? `<span class="tag-pill" style="background:${cls.color};color:#fff;">${cls.symbol} ${cls.name}</span>` : ''}
          <span class="stat-chip">チャンネル: <strong>${esc(ch ? ch.name : '未設定')}</strong></span>
        </div>
        <h2>${esc(deck.name)}</h2>
        <div class="deck-stats-bar">
          <span class="stat-chip">メイン合計: <strong>${(deck.cards || []).length}/50枚</strong></span>
          <span class="stat-chip">ライバー: <strong>${typeCounts.LIVER}</strong></span>
          <span class="stat-chip">イベント: <strong>${typeCounts.EVENT}</strong></span>
          <span class="stat-chip">ステージ: <strong>${typeCounts.STAGE}</strong></span>
        </div>
      </div>
      <div class="deck-detail-charts">
        <div class="cost-curve-box">
          <div class="cost-curve-title">Lv 分布（コストカーブ）</div>
          <div class="cost-curve-bars">${curveHtml}</div>
        </div>
        <div class="cost-curve-box">
          <div class="cost-curve-title">🌈 色分布 <span class="chart-note">※多色は各色に計上</span></div>
          <div class="cost-curve-bars">${colorCurveHtml}</div>
        </div>
      </div>
    `;

    const valBox = document.getElementById('deck-detail-validation');
    valBox.className = `validation-box ${val.valid ? 'valid' : 'invalid'}`;
    valBox.innerHTML = val.valid
      ? '✅ 公式ルール適合（メイン50枚 / 同番号4枚以内 / クラス・限定・IRIS ONE 適合）'
      : `<strong>⚠ ルール未達成:</strong><br>${val.errors.map((e) => `・${esc(e)}`).join('<br>')}`;

    // 採用カードを枚数集計してビジュアルタイル表示
    const counts = new Map();
    (deck.cards || []).forEach((cid) => counts.set(cid, (counts.get(cid) || 0) + 1));
    const sorted = Array.from(counts.entries()).sort((a, b) => {
      const ca = app.cardMap.get(a[0]);
      const cb = app.cardMap.get(b[0]);
      const typeOrder = { LIVER: 0, EVENT: 1, STAGE: 2 };
      const ta = ca ? typeOrder[ca.type] ?? 3 : 9;
      const tb = cb ? typeOrder[cb.type] ?? 3 : 9;
      return ta - tb || (ca?.lv || 0) - (cb?.lv || 0) || a[0].localeCompare(b[0]);
    });

    const cardsHtml = [];
    if (ch) {
      const chImg = N.resolveImageUrl(ch);
      cardsHtml.push(`
        <div class="deck-visual-card channel-card" data-detail-card="${esc(ch.id)}">
          <div class="deck-visual-art">
            ${chImg ? `<img src="${esc(chImg)}" alt="${esc(ch.name)}" onerror="this.style.display='none'">` : `<span class="deck-art-fallback">${cls ? cls.symbol : 'CH'}<br><small>チャンネル</small></span>`}
            <span class="deck-visual-lv is-ch">CH</span>
            <span class="deck-visual-qty ch-badge">チャンネル</span>
          </div>
          <div class="deck-visual-info">
            <div class="deck-visual-name">${esc(ch.name)}</div>
            <div class="deck-visual-sub"><span>${esc(ch.id)}</span><span>×1</span></div>
          </div>
        </div>
      `);
    }

    sorted.forEach(([cid, cnt]) => {
      const c = app.cardMap.get(cid);
      if (!c) {
        cardsHtml.push(`
          <div class="deck-visual-card">
            <div class="deck-visual-art"><span style="font-size:0.75rem;color:#ef4444;">未登録<br>${esc(cid)}</span><span class="deck-visual-qty">×${cnt}</span></div>
            <div class="deck-visual-info"><div class="deck-visual-name">${esc(cid)}</div></div>
          </div>
        `);
        return;
      }
      const imgUrl = N.resolveImageUrl(c);
      const colDots = (c.colors || [])
        .map((col) => `<span class="color-dot" style="background:${N.COLORS[col]?.hex}" title="${N.COLORS[col]?.name}"></span>`)
        .join('');
      cardsHtml.push(`
        <div class="deck-visual-card" data-detail-card="${esc(c.id)}">
          <div class="deck-visual-art">
            ${imgUrl ? `<img src="${esc(imgUrl)}" alt="${esc(c.name)}" onerror="this.style.display='none'">` : `<span class="deck-art-fallback">Lv${c.lv}<br><small>${esc(N.CARD_TYPES[c.type] || c.type)}</small></span>`}
            <span class="deck-visual-lv">Lv${c.lv}</span>
            <span class="deck-visual-qty">×${cnt}</span>
            ${colDots ? `<div class="deck-visual-colors">${colDots}</div>` : ''}
          </div>
          <div class="deck-visual-info">
            <div class="deck-visual-name" title="${esc(c.name)}">${esc(c.name)}</div>
            <div class="deck-visual-sub">
              <span>${esc(N.CARD_TYPES[c.type] || c.type)}</span>
              <span>${c.type === 'LIVER' ? 'P ' + c.power : esc(c.id)}</span>
            </div>
          </div>
        </div>
      `);
    });

    const grid = document.getElementById('deck-detail-cards-grid');
    grid.innerHTML = cardsHtml.length > 0 ? cardsHtml.join('') : '<div class="help-text">カードが入っていません。「✏ 編集する」から追加してください。</div>';
    grid.querySelectorAll('[data-detail-card]').forEach((el) => {
      el.addEventListener('click', () => {
        const c = app.cardMap.get(el.dataset.detailCard);
        if (c) showCardDetail(c);
      });
    });
  }

  // ③ デッキ編集モード描画
  function renderDeckEditView() {
    if (!app.editingDeck) loadDeckIntoEditor(app.currentDeckId);
    const deck = app.editingDeck;

    const chSel = document.getElementById('deck-channel-select');
    const channels = app.cards.filter((c) => c.type === 'CHANNEL');
    chSel.innerHTML = channels
      .map((c) => {
        const cls = N.CLASSES[c.cardClass];
        return `<option value="${esc(c.id)}">${cls ? cls.symbol + ' ' + cls.name + ' / ' : ''}${esc(c.name)} (${esc(c.id)})</option>`;
      })
      .join('');

    document.getElementById('deck-name-input').value = deck.name;
    if (deck.channelId && channels.some((c) => c.id === deck.channelId)) {
      chSel.value = deck.channelId;
    } else if (channels[0]) {
      deck.channelId = channels[0].id;
      chSel.value = deck.channelId;
    }

    // サムネイル候補（チャンネル＋デッキ内カード）
    const uniqueDeckIds = Array.from(new Set([deck.channelId, ...(deck.cards || [])].filter(Boolean)));
    const thumbSel = document.getElementById('deck-thumb-select');
    thumbSel.innerHTML =
      `<option value="">自動（チャンネルカード）</option>` +
      uniqueDeckIds
        .map((cid) => {
          const c = app.cardMap.get(cid);
          return c ? `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.id)})</option>` : '';
        })
        .join('');
    thumbSel.value = deck.thumbnailId && uniqueDeckIds.includes(deck.thumbnailId) ? deck.thumbnailId : '';

    // バリデーション表示
    const val = N.validateDeck(deck, app.cardMap);
    const valBox = document.getElementById('deck-validation-box');
    valBox.className = `validation-box ${val.valid ? 'valid' : 'invalid'}`;
    valBox.innerHTML = val.valid
      ? '✅ 公式ルール適合（メイン50枚 / 同番号4枚以内 / クラス・限定・IRIS ONE 適合）'
      : `<strong>⚠ ルール未達成:</strong> ${val.errors.map((e) => esc(e)).join(' / ')}`;

    // 統計＆ミニコストカーブ
    const typeCounts = { LIVER: 0, EVENT: 0, STAGE: 0 };
    (deck.cards || []).forEach((cid) => {
      const c = app.cardMap.get(cid);
      if (c && typeCounts[c.type] !== undefined) typeCounts[c.type]++;
    });
    document.getElementById('deck-stats-bar').innerHTML = `
      <span class="stat-chip">合計: <strong>${(deck.cards || []).length}/50</strong></span>
      <span class="stat-chip">ライバー: ${typeCounts.LIVER}</span>
      <span class="stat-chip">イベント: ${typeCounts.EVENT}</span>
      <span class="stat-chip">ステージ: ${typeCounts.STAGE}</span>
    `;

    const bins = buildCostCurveData(deck.cards);
    const maxBin = Math.max(1, ...Object.values(bins));
    document.getElementById('deck-edit-curve').innerHTML = Object.entries(bins)
      .map(([lv, cnt]) => {
        const h = Math.round((cnt / maxBin) * 22);
        return `<div class="mini-curve-col" title="Lv${lv}: ${cnt}枚"><div class="mini-curve-bar" style="height:${Math.max(2, h)}px"></div><span class="mini-curve-lv">${lv}</span></div>`;
      })
      .join('');

    const colCounts = buildColorDistributionData(deck.cards);
    const colorsEl = document.getElementById('deck-edit-colors');
    if (colorsEl) {
      colorsEl.innerHTML = [...N.COLOR_ORDER, 'NONE']
        .map((code) => {
          const cnt = colCounts[code] || 0;
          const info = N.COLORS[code];
          const hex = info ? info.hex : '#94a3b8';
          const label = info ? info.name : '無';
          const isZero = code !== 'NONE' && cnt === 0;
          return `
            <span class="mini-color-chip ${isZero ? 'is-zero' : ''}" style="border-color:${hex}" title="${label}: ${cnt}枚（多色カードは各色に計上）">
              <span class="mini-color-dot" style="background:${hex}"></span>
              <span class="mini-color-label">${label}</span>
              <strong>${cnt}</strong>
            </span>
          `;
        })
        .join('');
    }

    // 上段デッキトレイ描画
    const counts = new Map();
    (deck.cards || []).forEach((cid) => counts.set(cid, (counts.get(cid) || 0) + 1));
    const sorted = Array.from(counts.entries()).sort((a, b) => {
      const ca = app.cardMap.get(a[0]);
      const cb = app.cardMap.get(b[0]);
      return (ca?.lv || 0) - (cb?.lv || 0) || a[0].localeCompare(b[0]);
    });

    const tray = document.getElementById('deck-card-list');
    if (sorted.length === 0) {
      tray.innerHTML = '<div class="field-empty-hint">下のカード一覧をクリックするとここにカードが追加されます（★ボタンでデッキのサムネイルに設定可能）</div>';
    } else {
      tray.innerHTML = sorted
        .map(([cid, cnt]) => {
          const c = app.cardMap.get(cid);
          if (!c) return '';
          const imgUrl = N.resolveImageUrl(c);
          const isThumb = deck.thumbnailId === cid;
          const colDots = (c.colors || [])
            .map((col) => `<span class="color-dot" style="background:${N.COLORS[col]?.hex}" title="${N.COLORS[col]?.name}"></span>`)
            .join('');
          return `
            <div class="tray-card ${isThumb ? 'is-thumb' : ''}">
              <div class="tray-card-art" data-deck-detail="${esc(cid)}">
                ${imgUrl ? `<img src="${esc(imgUrl)}" alt="${esc(c.name)}" onerror="this.style.display='none'">` : `<span class="deck-art-fallback">Lv${c.lv}<br><small>${esc(N.CARD_TYPES[c.type] || c.type)}</small></span>`}
                <span class="tray-lv-badge">Lv${c.lv}</span>
                <span class="tray-qty-badge">×${cnt}</span>
                ${colDots ? `<div class="tray-colors">${colDots}</div>` : ''}
                <button type="button" class="tray-thumb-btn ${isThumb ? 'active' : ''}" data-set-thumb="${esc(cid)}" title="このカードをデッキサムネイルにする">★</button>
              </div>
              <div class="tray-card-name" title="${esc(c.name)}">${esc(c.name)}</div>
              <div class="tray-card-btns">
                <button type="button" class="btn btn-xs btn-ghost" data-deck-dec="${esc(cid)}">－</button>
                <button type="button" class="btn btn-xs btn-primary" data-deck-inc="${esc(cid)}">＋</button>
              </div>
            </div>
          `;
        })
        .join('');

      tray.querySelectorAll('[data-deck-inc]').forEach((b) => b.addEventListener('click', () => changeDeckCardCount(b.dataset.deckInc, 1)));
      tray.querySelectorAll('[data-deck-dec]').forEach((b) => b.addEventListener('click', () => changeDeckCardCount(b.dataset.deckDec, -1)));
      tray.querySelectorAll('[data-set-thumb]').forEach((b) =>
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          deck.thumbnailId = deck.thumbnailId === b.dataset.setThumb ? '' : b.dataset.setThumb;
          toast(deck.thumbnailId ? 'デッキのサムネイルカードに設定しました！' : 'サムネイルを自動（チャンネル）に戻しました。', 'success');
          renderDeckEditView();
        })
      );
      tray.querySelectorAll('[data-deck-detail]').forEach((el) =>
        el.addEventListener('click', () => {
          const c = app.cardMap.get(el.dataset.deckDetail);
          if (c) showCardDetail(c);
        })
      );
    }

    renderDeckCatalog();
  }

  function changeDeckCardCount(cardId, delta) {
    if (!app.editingDeck) return;
    const cards = app.editingDeck.cards || [];
    const current = cards.filter((id) => id === cardId).length;
    if (delta > 0) {
      if (current >= N.RULES.MAX_SAME_CARD) {
        toast(`同じカード番号は最大${N.RULES.MAX_SAME_CARD}枚までです。`, 'error');
        return;
      }
      if (cards.length >= N.RULES.DECK_SIZE) {
        toast(`メインデッキは最大${N.RULES.DECK_SIZE}枚です。`, 'error');
        return;
      }
      cards.push(cardId);
    } else {
      const idx = cards.indexOf(cardId);
      if (idx >= 0) cards.splice(idx, 1);
    }
    app.editingDeck.cards = cards;
    renderDeckEditView();
  }

  function renderDeckCatalog() {
    if (app.deckViewMode !== 'edit') return;
    let selectable = app.cards.filter((c) => c.type !== 'COLOR' && c.type !== 'CHANNEL');

    // チャンネルと同クラスのみ表示トグルがONなら自動絞り込み
    if (app.deckMatchChannelClass && app.editingDeck && app.editingDeck.channelId) {
      const ch = app.cardMap.get(app.editingDeck.channelId);
      const chClasses = ch ? (ch.cardClasses && ch.cardClasses.length > 0 ? ch.cardClasses : ch.cardClass ? [ch.cardClass] : []) : [];
      if (chClasses.length > 0) {
        selectable = selectable.filter((c) => {
          const cCls = c.cardClasses && c.cardClasses.length > 0 ? c.cardClasses : c.cardClass ? [c.cardClass] : [];
          return cCls.length === 0 || cCls.some((x) => chClasses.includes(x));
        });
      }
    }

    const typeOrder = { LIVER: 0, EVENT: 1, STAGE: 2 };
    const filtered = filterCards(selectable, app.deckSearch).sort((a, b) => {
      const ta = typeOrder[a.type] ?? 3;
      const tb = typeOrder[b.type] ?? 3;
      return ta - tb || (a.lv || 0) - (b.lv || 0) || a.id.localeCompare(b.id);
    });
    const totalInDeck = (app.editingDeck?.cards || []).length;
    document.getElementById('deck-catalog-count').textContent = `${filtered.length}件 / デッキ ${totalInDeck}/50枚`;

    const grid = document.getElementById('deck-catalog-grid');
    const counts = new Map();
    (app.editingDeck?.cards || []).forEach((cid) => counts.set(cid, (counts.get(cid) || 0) + 1));

    // デッキ編集カタログ：縦長の大判カード画像＋くっきりコスト(Lv)表示のビジュアルタイル
    grid.innerHTML = filtered
      .map((c) => {
        const cnt = counts.get(c.id) || 0;
        return buildDeckCatalogCardHtml(c, cnt);
      })
      .join('');

    grid.querySelectorAll('.deck-cat-card[data-click-add]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        changeDeckCardCount(el.dataset.clickAdd, 1);
      });
    });
    grid.querySelectorAll('[data-cat-add]').forEach((b) => b.addEventListener('click', () => changeDeckCardCount(b.dataset.catAdd, 1)));
    grid.querySelectorAll('[data-cat-dec]').forEach((b) => b.addEventListener('click', () => changeDeckCardCount(b.dataset.catDec, -1)));
    grid.querySelectorAll('[data-cat-info]').forEach((b) =>
      b.addEventListener('click', () => {
        const c = app.cardMap.get(b.dataset.catInfo);
        if (c) showCardDetail(c);
      })
    );
  }

  // デッキ編集用：画像が大きくコスト(Lv)が見やすいビジュアルカードHTML
  function buildDeckCatalogCardHtml(c, inDeckCount) {
    const imgUrl = N.resolveImageUrl(c);
    const cls = N.CLASSES[c.cardClass];
    const colDots = (c.colors || [])
      .map((col) => `<span class="color-dot" style="background:${N.COLORS[col]?.hex}" title="${N.COLORS[col]?.name}"></span>`)
      .join('');
    const maxLimit = c.restriction && /IRIS\s*ONE/i.test(c.restriction) ? 1 : N.RULES.MAX_SAME_CARD;

    return `
      <div class="deck-cat-card ${inDeckCount > 0 ? 'in-deck' : ''}" data-click-add="${esc(c.id)}">
        <div class="deck-cat-art">
          ${imgUrl ? `<img src="${esc(imgUrl)}" alt="${esc(c.name)}" loading="lazy" onerror="this.style.display='none'">` : `<div class="deck-art-fallback">${cls ? cls.symbol : '🃏'}<br><span>${esc(N.CARD_TYPES[c.type] || c.type)}</span></div>`}
          <span class="deck-cat-lv">Lv${c.lv}</span>
          ${inDeckCount > 0 ? `<span class="deck-cat-qty">${inDeckCount}/${maxLimit}</span>` : ''}
          ${c.type === 'LIVER' ? `<span class="deck-cat-power">P ${c.power}</span>` : ''}
          ${colDots ? `<div class="deck-cat-colors">${colDots}</div>` : ''}
        </div>
        <div class="deck-cat-body">
          <div class="deck-cat-name" title="${esc(c.name)}">${esc(c.name)}</div>
          <div class="deck-cat-meta">
            <span>${esc(N.CARD_TYPES[c.type] || c.type)}${cls ? ` / ${cls.name}` : ''}</span>
            <span>${esc(c.id)}</span>
          </div>
          <div class="deck-cat-effect">${esc(c.effectText || '（テキストなし）')}</div>
          <div class="deck-cat-actions">
            <button type="button" class="btn btn-xs btn-ghost" data-cat-info="${esc(c.id)}">詳細</button>
            <div class="deck-cat-stepper">
              ${inDeckCount > 0 ? `<button type="button" class="btn btn-xs btn-ghost" data-cat-dec="${esc(c.id)}">－</button><strong class="deck-cat-num">${inDeckCount}</strong>` : ''}
              <button type="button" class="btn btn-xs btn-primary" data-cat-add="${esc(c.id)}">＋追加</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function buildCatalogCardHtml(c, footerButtonsHtml, opts = {}) {
    const imgUrl = N.resolveImageUrl(c);
    const cls = N.CLASSES[c.cardClass];
    const colDots = (c.colors || [])
      .map((col) => `<span class="color-dot" style="background:${N.COLORS[col]?.hex}" title="${N.COLORS[col]?.name}"></span>`)
      .join('');
    const lvLabel = c.type === 'CHANNEL' ? 'CH' : c.type === 'COLOR' ? 'COL' : `Lv${c.lv}`;

    return `
      <div class="catalog-card-item ${opts.clickableAddId ? 'clickable-add' : ''}" ${opts.clickableAddId ? `data-click-add="${esc(opts.clickableAddId)}"` : ''}>
        ${opts.inDeckCount > 0 ? `<span class="catalog-in-deck-badge">${opts.inDeckCount}/4</span>` : ''}
        <div class="catalog-card-head">
          <div class="catalog-thumb-wrap">
            ${imgUrl ? `<img class="catalog-thumb" src="${esc(imgUrl)}" alt="" loading="lazy" onerror="this.style.display='none'">` : `<div class="catalog-thumb">${cls ? cls.symbol : '🃏'}<br>${lvLabel}</div>`}
            <span class="catalog-lv-pill">${lvLabel}</span>
          </div>
          <div class="catalog-meta">
            <div class="catalog-name">${esc(c.name)}</div>
            <div class="catalog-sub">${esc(c.id)} / ${esc(N.CARD_TYPES[c.type] || c.type)} ${cls ? `/ ${cls.name}` : ''}</div>
            <div style="display:flex;align-items:center;gap:6px;margin-top:4px;flex-wrap:wrap;">
              <span class="lv-badge">${lvLabel}</span>
              ${c.type === 'LIVER' ? `<span class="power-badge">P ${c.power}</span>` : ''}
              <div class="color-dots">${colDots}</div>
            </div>
          </div>
        </div>
        <div class="catalog-effect">${esc(c.effectText || '（テキストなし）')}</div>
        <div class="catalog-tags">
          ${(c.tags || []).map((t) => `<span class="tag-pill">${esc(t)}</span>`).join('')}
          ${c.effectCode ? '<span class="tag-pill" style="background:#dcfce7;color:#15803d;">⚡自動</span>' : ''}
        </div>
        <div class="catalog-actions">${footerButtonsHtml}</div>
      </div>
    `;
  }

  // ===== カードプール管理＆スプレッドシート連携 =====
  function renderPoolGrid() {
    const filtered = filterCards(app.cards, app.poolSearch);
    document.getElementById('pool-count-badge').textContent = `${filtered.length} / ${app.cards.length}件`;
    const grid = document.getElementById('pool-card-grid');

    grid.innerHTML = filtered
      .map((c) =>
        buildCatalogCardHtml(
          c,
          `
          <button type="button" class="btn btn-xs btn-ghost" data-pool-info="${esc(c.id)}">詳細</button>
          <button type="button" class="btn btn-xs btn-secondary" data-pool-edit="${esc(c.id)}">✏ 編集</button>
        `
        )
      )
      .join('');

    grid.querySelectorAll('[data-pool-info]').forEach((b) =>
      b.addEventListener('click', () => {
        const c = app.cardMap.get(b.dataset.poolInfo);
        if (c) showCardDetail(c);
      })
    );
    grid.querySelectorAll('[data-pool-edit]').forEach((b) =>
      b.addEventListener('click', () => {
        const c = app.cardMap.get(b.dataset.poolEdit);
        if (c) loadCardIntoEditor(c);
      })
    );
  }

  function initCardEditor() {
    // 7色チェックボックス生成
    const colRoot = document.getElementById('ed-colors');
    colRoot.innerHTML = N.COLOR_ORDER.map((c) => {
      const info = N.COLORS[c];
      return `
        <label class="color-chip-btn" style="display:inline-flex;align-items:center;gap:4px;border-color:${info.hex}">
          <input type="checkbox" value="${c}"> ${info.name}(${c})
        </label>
      `;
    }).join('');

    // 効果ビルダー選択肢
    const tSel = document.getElementById('eb-timing');
    tSel.innerHTML = N.EFFECT_TIMINGS.map((t) => `<option value="${t.id}">${t.label} (${t.id})</option>`).join('');

    const aSel = document.getElementById('eb-action');
    aSel.innerHTML = N.EFFECT_ACTIONS.map((a) => `<option value="${a.id}" data-hint="${esc(a.argHint)}">${a.label} (${a.id})</option>`).join('');

    const argInput = document.getElementById('eb-arg');
    const updateHint = () => {
      const opt = aSel.selectedOptions[0];
      argInput.placeholder = opt ? opt.dataset.hint : '引数';
    };
    aSel.addEventListener('change', updateHint);
    updateHint();

    document.getElementById('btn-eb-add').addEventListener('click', () => {
      const timing = tSel.value;
      const tParam = document.getElementById('eb-timing-param').value.trim().toUpperCase();
      const action = aSel.value;
      const arg = argInput.value.trim();
      const head = tParam ? `${timing}(${tParam})` : timing;
      const snippet = `${head}:${action}(${arg})`;
      const codeInput = document.getElementById('ed-effect-code');
      codeInput.value = codeInput.value.trim() ? `${codeInput.value.trim()};${snippet}` : snippet;
      toast(`自動効果を追加しました: ${snippet}`, 'success');
    });

    document.getElementById('btn-card-form-clear').addEventListener('click', clearCardEditor);

    document.getElementById('card-editor-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const selectedColors = Array.from(colRoot.querySelectorAll('input:checked')).map((el) => el.value);
      const card = N.normalizeCard({
        id: document.getElementById('ed-id').value,
        name: document.getElementById('ed-name').value,
        type: document.getElementById('ed-type').value,
        cardClass: document.getElementById('ed-class').value,
        colors: selectedColors,
        lv: document.getElementById('ed-lv').value,
        power: document.getElementById('ed-power').value,
        tags: document.getElementById('ed-tags').value,
        limit: document.getElementById('ed-limit').value,
        rarity: document.getElementById('ed-rarity').value,
        effectText: document.getElementById('ed-effect-text').value,
        effectCode: document.getElementById('ed-effect-code').value,
        imageUrl: document.getElementById('ed-image-url').value
      });

      const localImgInput = document.getElementById('ed-local-image');
      if (localImgInput && localImgInput.files && localImgInput.files[0]) {
        await N.registerSingleLocalImage(card.id, localImgInput.files[0]);
        updateLocalImageCountBadge();
      }

      N.Storage.upsertCards([card], 'merge');
      reloadData();
      toast(`カード「${card.name}」を保存しました！`, 'success');
      clearCardEditor();
    });

    document.getElementById('btn-ed-delete').addEventListener('click', () => {
      if (!app.editingCardId) return;
      if (!confirm(`カード「${app.editingCardId}」を削除しますか？`)) return;
      N.Storage.deleteCard(app.editingCardId);
      reloadData();
      clearCardEditor();
      toast('カードを削除しました。');
    });
  }

  function loadCardIntoEditor(c) {
    app.editingCardId = c.id;
    document.getElementById('ed-id').value = c.id;
    document.getElementById('ed-name').value = c.name;
    document.getElementById('ed-type').value = c.type;
    document.getElementById('ed-class').value = c.cardClass || '';
    document.getElementById('ed-lv').value = c.lv;
    document.getElementById('ed-power').value = c.power;
    document.getElementById('ed-tags').value = (c.tags || []).join(' ');
    document.getElementById('ed-limit').value = c.limit || '';
    document.getElementById('ed-rarity').value = c.rarity || '';
    document.getElementById('ed-effect-text').value = c.effectText || '';
    document.getElementById('ed-effect-code').value = c.effectCode || '';
    document.getElementById('ed-image-url').value = c.imageUrl || '';

    document.querySelectorAll('#ed-colors input[type="checkbox"]').forEach((cb) => {
      cb.checked = (c.colors || []).includes(cb.value);
    });
    document.getElementById('btn-ed-delete').style.display = '';
    document.getElementById('card-editor-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function clearCardEditor() {
    app.editingCardId = null;
    document.getElementById('card-editor-form').reset();
    document.querySelectorAll('#ed-colors input[type="checkbox"]').forEach((cb) => (cb.checked = false));
    document.getElementById('btn-ed-delete').style.display = 'none';
  }

  function getImportMode() {
    const checked = document.querySelector('input[name="import-mode"]:checked');
    return checked ? checked.value : 'merge';
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function initImportExportHandlers() {
    const feedback = document.getElementById('import-feedback');
    const sheetInput = document.getElementById('sheet-url-input');
    sheetInput.value = N.Storage.getSettings().sheetUrl || '';

    // 1. GoogleスプレッドシートURLから読込
    document.getElementById('btn-fetch-sheet').addEventListener('click', async () => {
      const rawUrl = sheetInput.value.trim();
      if (!rawUrl) {
        toast('スプレッドシートのURLを入力してください。', 'error');
        return;
      }
      N.Storage.saveSettings({ sheetUrl: rawUrl });
      const csvUrl = N.convertSheetUrlToCsv(rawUrl);
      feedback.textContent = '読み込み中...';
      try {
        const res = await fetch(csvUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const records = N.parseDelimitedText(text);
        if (records.length === 0) throw new Error('有効なカード行が見つかりませんでした。シートの公開設定やヘッダー行を確認してください。');
        N.Storage.upsertCards(records, getImportMode());
        reloadData();
        feedback.textContent = `✅ スプレッドシートから ${records.length} 件のカードを読み込みました！`;
        toast(`${records.length} 件のカードを取り込みました！`, 'success');
      } catch (err) {
        feedback.textContent = `⚠ 読み込み失敗: ${err.message}（file:// 直開き環境や共有設定によるCORS制限時は、下の「範囲コピー＆貼り付け」かCSVファイル読込をお使いください）`;
        toast('スプレッドシートURLの取得に失敗しました。コピペ読込をお試しください。', 'error');
      }
    });

    // 2. コピペ取り込み
    document.getElementById('btn-import-paste').addEventListener('click', () => {
      const text = document.getElementById('paste-csv-input').value;
      const records = N.parseDelimitedText(text);
      if (records.length === 0) {
        toast('読み込めるデータがありません。1行目にヘッダーを含めて貼り付けてください。', 'error');
        return;
      }
      N.Storage.upsertCards(records, getImportMode());
      reloadData();
      feedback.textContent = `✅ 貼り付けデータから ${records.length} 件のカードを取り込みました！`;
      toast(`${records.length} 件のカードを取り込みました！`, 'success');
    });

    // 3. ファイル読込
    document.getElementById('input-cards-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const text = await file.text();
      let records = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        try {
          const parsed = JSON.parse(text);
          records = Array.isArray(parsed) ? parsed.map(N.normalizeCard) : [];
        } catch (err) {
          toast('JSONの形式が正しくありません。', 'error');
          return;
        }
      } else {
        records = N.parseDelimitedText(text);
      }
      if (records.length === 0) {
        toast('カードデータが見つかりませんでした。', 'error');
        return;
      }
      N.Storage.upsertCards(records, getImportMode());
      reloadData();
      feedback.textContent = `✅ ${file.name} から ${records.length} 件のカードを読み込みました！`;
      toast(`${records.length} 件を取り込みました！`, 'success');
      e.target.value = '';
    });

    // CSV / JSON 出力
    document.getElementById('btn-export-csv').addEventListener('click', () => {
      const csv = N.exportCardsToCsv(app.cards);
      downloadFile('nijinana_cards.csv', csv, 'text/csv;charset=utf-8');
    });
    document.getElementById('btn-export-json').addEventListener('click', () => {
      downloadFile('nijinana_cards.json', JSON.stringify(app.cards, null, 2), 'application/json');
    });

    // ローカル画像一括紐付け（IndexedDBへ永続保存）
    const handleImages = async (e) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;
      feedback.textContent = '画像を端末内（ブラウザ）へ最適化保存中...';
      const { matched, totalSaved } = await N.registerLocalImages(files);
      updateLocalImageCountBadge();
      feedback.textContent = `🖼 ${totalSaved} 枚の画像を端末内へ保存しました（現在登録済みカードと ${matched} 件一致）。次回起動時も自動で表示されます！`;
      toast(`${totalSaved} 枚の画像を端末内に保存しました！`, 'success');
      renderPoolGrid();
      renderDeckCatalog();
      if (app.engine.state) renderGame(app.engine.state);
      e.target.value = '';
    };
    document.getElementById('input-image-folder').addEventListener('change', handleImages);
    document.getElementById('input-image-files').addEventListener('change', handleImages);

    document.getElementById('btn-clear-local-images').addEventListener('click', async () => {
      if (!confirm('この端末のブラウザに保存されたローカル画像をすべて削除しますか？')) return;
      await N.ImageStore.clearAll();
      updateLocalImageCountBadge();
      renderPoolGrid();
      renderDeckCatalog();
      if (app.engine.state) renderGame(app.engine.state);
      toast('端末内の保存画像をすべて削除しました。');
    });

    // テスト用サンプルカード・サンプルデッキを一括削除
    document.getElementById('btn-clear-sample-data').addEventListener('click', () => {
      if (!confirm('初期登録されているテスト用のサンプルカード・サンプルデッキをすべて削除しますか？（自分で取り込んだカードや自作デッキは残ります）')) return;
      const res = N.Storage.clearSampleData();
      app.currentDeckId = null;
      reloadData();
      feedback.textContent = `🗑 テスト用データを削除しました（カード ${res.removedCards}枚・デッキ ${res.removedDecks}件を削除）。`;
      toast(`テスト用データを削除しました（カード${res.removedCards}枚 / デッキ${res.removedDecks}件）`, 'success');
    });

    // サンプルリセット
    document.getElementById('btn-reset-sample').addEventListener('click', () => {
      if (!confirm('カードプールとデッキを初期サンプル状態に戻しますか？')) return;
      N.Storage.resetToSample();
      reloadData();
      toast('初期サンプルデータに戻しました。');
    });
  }

  // ===== デッキ操作イベント（3画面切替対応） =====
  function initDeckButtons() {
    // ① デッキ一覧のボタン
    document.getElementById('btn-deck-new').addEventListener('click', () => {
      const defaultCh = app.cards.find((c) => c.type === 'CHANNEL');
      app.editingDeck = {
        id: `deck-${Date.now()}`,
        name: `新規デッキ ${app.decks.length + 1}`,
        channelId: defaultCh ? defaultCh.id : '',
        thumbnailId: defaultCh ? defaultCh.id : '',
        colorIds: N.COLOR_ORDER.map((col) => {
          const fromPool = app.cards.find((c) => c.type === 'COLOR' && c.colors.includes(col));
          return fromPool ? fromPool.id : `COL-${col}`;
        }),
        cards: []
      };
      setDeckViewMode('edit', null);
    });

    const codeBar = document.getElementById('deck-list-code-bar');
    document.getElementById('btn-deck-open-code-import').addEventListener('click', () => {
      codeBar.style.display = codeBar.style.display === 'none' ? 'block' : 'none';
      if (codeBar.style.display === 'block') document.getElementById('deck-code-input').focus();
    });
    document.getElementById('btn-deck-code-bar-close').addEventListener('click', () => {
      codeBar.style.display = 'none';
    });

    // ② 個別デッキ詳細のボタン
    document.getElementById('btn-deck-back-to-list').addEventListener('click', () => {
      setDeckViewMode('list');
    });

    document.getElementById('btn-deck-enter-edit').addEventListener('click', () => {
      setDeckViewMode('edit', app.currentDeckId);
    });

    // ③ 編集モードのボタン＆入力
    document.getElementById('btn-deck-edit-cancel').addEventListener('click', () => {
      if (app.currentDeckId && app.decks.some((d) => d.id === app.currentDeckId)) {
        setDeckViewMode('detail', app.currentDeckId);
      } else {
        setDeckViewMode('list');
      }
    });

    document.getElementById('deck-name-input').addEventListener('input', (e) => {
      if (app.editingDeck) app.editingDeck.name = e.target.value;
    });

    document.getElementById('deck-channel-select').addEventListener('change', (e) => {
      if (app.editingDeck) {
        app.editingDeck.channelId = e.target.value;
        renderDeckEditView();
      }
    });

    document.getElementById('deck-thumb-select').addEventListener('change', (e) => {
      if (app.editingDeck) {
        app.editingDeck.thumbnailId = e.target.value;
        renderDeckEditView();
      }
    });

    document.getElementById('deck-match-channel-class').addEventListener('change', (e) => {
      app.deckMatchChannelClass = e.target.checked;
      renderDeckCatalog();
    });

    document.getElementById('btn-deck-save').addEventListener('click', () => {
      if (!app.editingDeck) return;
      app.editingDeck.name = document.getElementById('deck-name-input').value.trim() || '無名デッキ';
      app.editingDeck.channelId = document.getElementById('deck-channel-select').value;
      app.editingDeck.thumbnailId = document.getElementById('deck-thumb-select').value;
      N.Storage.upsertDeck(app.editingDeck);
      app.currentDeckId = app.editingDeck.id;
      app.deckViewMode = 'detail';
      reloadData();
      toast(`デッキ「${app.editingDeck.name}」を保存しました！`, 'success');
    });

    document.getElementById('btn-deck-clear').addEventListener('click', () => {
      if (!app.editingDeck) return;
      if (!confirm('デッキ内のカードをすべてクリアしますか？')) return;
      app.editingDeck.cards = [];
      renderDeckEditView();
    });

    document.getElementById('btn-deck-delete').addEventListener('click', () => {
      const target = app.decks.find((d) => d.id === app.currentDeckId);
      if (!target) {
        toast('削除できるデッキがありません。', 'error');
        return;
      }
      if (!confirm(`デッキ「${target.name}」を削除しますか？`)) return;
      N.Storage.deleteDeck(target.id);
      app.currentDeckId = null;
      app.deckViewMode = 'list';
      reloadData();
      toast('デッキを削除しました。');
    });

    document.getElementById('btn-deck-export').addEventListener('click', () => {
      const target = app.decks.find((d) => d.id === app.currentDeckId) || app.editingDeck;
      if (!target) return;
      downloadFile(`${target.name}.json`, JSON.stringify(target, null, 2), 'application/json');
    });

    document.getElementById('input-deck-import').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const deck = JSON.parse(await file.text());
        if (!deck || !Array.isArray(deck.cards)) throw new Error('invalid');
        deck.id = deck.id || `deck-${Date.now()}`;
        N.Storage.upsertDeck(deck);
        app.currentDeckId = deck.id;
        app.deckViewMode = 'detail';
        reloadData();
        toast(`デッキ「${deck.name}」を読み込みました！`, 'success');
      } catch (err) {
        toast('デッキJSONの読み込みに失敗しました。', 'error');
      }
      e.target.value = '';
    });

    // デッキコード発行＆コピー
    const copyTextSafe = async (text) => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch (e) {}
      }
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (e) {}
      ta.remove();
      return ok;
    };

    document.getElementById('btn-deck-code-copy').addEventListener('click', async () => {
      const target = app.decks.find((d) => d.id === app.currentDeckId) || app.editingDeck;
      if (!target) return;
      const code = N.encodeDeckCode(target);
      const copied = await copyTextSafe(code);
      toast(copied ? `圧縮デッキコード（${code.length}文字）をコピーしました！` : `コード: ${code}`, 'success');
    });

    document.getElementById('btn-deck-url-copy').addEventListener('click', async () => {
      const target = app.decks.find((d) => d.id === app.currentDeckId) || app.editingDeck;
      if (!target) return;
      const code = N.encodeDeckCode(target);
      const baseUrl = window.location.href.split('#')[0];
      const shareUrl = `${baseUrl}#deck=${encodeURIComponent(code)}`;
      const copied = await copyTextSafe(shareUrl);
      toast(copied ? '共有URLをコピーしました！開くだけでデッキを取り込めます。' : '共有URLをコピーできませんでした。', 'success');
    });

    document.getElementById('btn-deck-code-import').addEventListener('click', () => {
      const raw = document.getElementById('deck-code-input').value;
      if (importDeckFromCodeString(raw)) {
        document.getElementById('deck-code-input').value = '';
        codeBar.style.display = 'none';
      }
    });
  }

  function importDeckFromCodeString(raw) {
    const res = N.decodeDeckCode(raw);
    if (!res.ok) {
      toast(res.error, 'error');
      return false;
    }
    const deck = res.deck;
    const poolColors = N.COLOR_ORDER.map((col) => {
      const existing = (deck.colorIds || []).find((cid) => app.cardMap.has(cid) && app.cardMap.get(cid).colors.includes(col));
      if (existing) return existing;
      const fromPool = app.cards.find((c) => c.type === 'COLOR' && c.colors.includes(col));
      return fromPool ? fromPool.id : `COL-${col}`;
    });
    deck.colorIds = poolColors;

    N.Storage.upsertDeck(deck);
    app.currentDeckId = deck.id;
    app.deckViewMode = 'detail';
    reloadData();

    const missing = deck.cards.filter((cid) => !app.cardMap.has(cid)).length;
    if (missing > 0) {
      toast(`デッキ「${deck.name}」を取り込みました（未登録カードが${missing}枚あります。先にカードプールを読み込むと表示されます）`, 'info');
    } else {
      toast(`デッキ「${deck.name}」（${deck.cards.length}枚）を読み込みました！`, 'success');
    }
    return true;
  }

  // URLハッシュ（#deck=NJ2-... / NJ7D1-...）からの自動デッキ読込
  function checkDeckHashOnLoad() {
    const hash = window.location.hash || '';
    if (!hash.includes('deck=')) return;
    const res = N.decodeDeckCode(hash);
    if (!res.ok) return;
    if (confirm(`共有されたデッキ「${res.deck.name}」（${res.deck.cards.length}枚）を読み込みますか？`)) {
      importDeckFromCodeString(hash);
      // デッキ構築タブへ切り替え
      switchTab('deck');
    }
    // 処理後にURLのハッシュを消してリロード時の重複読込を防止
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }

  // ===== ガイド画面の自動効果表 =====
  function renderGuideEffectTable() {
    const wrap = document.getElementById('guide-effect-table');
    const timingRows = N.EFFECT_TIMINGS.map((t) => `<tr><td><code>${t.id}</code></td><td>${t.label}</td></tr>`).join('');
    const actionRows = N.EFFECT_ACTIONS.map((a) => `<tr><td><code>${a.id}</code></td><td>${a.label}</td><td>${a.argHint}</td></tr>`).join('');
    wrap.innerHTML = `
      <table class="guide-table" style="margin-bottom:10px;">
        <thead><tr><th>タイミング</th><th>発動条件</th></tr></thead>
        <tbody>${timingRows}</tbody>
      </table>
      <table class="guide-table">
        <thead><tr><th>アクション</th><th>処理内容</th><th>引数</th></tr></thead>
        <tbody>${actionRows}</tbody>
      </table>
    `;
  }

  // ===== 共通モーダル・ボタン初期化 =====
  function initGlobalEvents() {
    document.getElementById('play-mode').addEventListener('change', updateSetupVisibility);
    document.getElementById('play-cpu-level').addEventListener('change', updateSetupVisibility);
    const lv5RandCheck = document.getElementById('lv5-random-meta-deck');
    if (lv5RandCheck) lv5RandCheck.addEventListener('change', updateSetupVisibility);

    const lv5EvolveBtn = document.getElementById('btn-lv5-evolve');
    if (lv5EvolveBtn) {
      lv5EvolveBtn.addEventListener('click', () => {
        lv5EvolveBtn.disabled = true;
        lv5EvolveBtn.textContent = '🧬 自己対戦学習中...';
        setTimeout(() => {
          const res = N.Lv5Meta.evolveBySelfPlay(app.cardMap, app.decks, 8);
          lv5EvolveBtn.disabled = false;
          lv5EvolveBtn.textContent = '🧬 今すぐ自己対戦で強化';
          renderLv5MetaPanel();
          if (res.improved) {
            toast(`🧬 自己対戦で新ウェイトが勝利（${res.candWins}/${res.total}）！第${res.generation}世代へ進化しました！`, 'success');
          } else {
            toast(`🧪 自己対戦テスト完了（候補 ${res.candWins}/${res.total}）— 現第${res.generation}世代の最強ウェイトを維持しました。`, 'info');
          }
        }, 40);
      });
    }

    const lv5ResetBtn = document.getElementById('btn-lv5-reset');
    if (lv5ResetBtn) {
      lv5ResetBtn.addEventListener('click', () => {
        if (!confirm('Lv5の学習世代・戦績・デッキ勝率を初期状態（研究済み最強ベース）に戻しますか？')) return;
        N.Lv5Meta.reset();
        renderLv5MetaPanel();
        toast('Lv5の学習データを初期化しました。');
      });
    }

    document.getElementById('btn-start-game').addEventListener('click', startLocalOrCpuGame);

    document.getElementById('btn-show-setup').addEventListener('click', () => {
      const bar = document.getElementById('play-setup-bar');
      bar.style.display = bar.style.display === 'none' ? 'block' : 'none';
    });
    document.getElementById('btn-toggle-setup').addEventListener('click', () => {
      document.getElementById('play-setup-bar').style.display = 'none';
    });

    document.getElementById('btn-toggle-interrupt').addEventListener('click', () => {
      const st = app.engine.state;
      if (!st) return;
      const myIdx = st.mode === 'online' ? app.online.myPlayerIndex : getViewerIndex(st);
      const cur = !Array.isArray(st.interruptAuto) || st.interruptAuto[myIdx] !== false;
      const next = !cur;
      app.engine.setInterruptAuto(myIdx, next);
      if (st.mode === 'online' && app.online.connected) {
        app.online.sendInterruptPref(myIdx, next);
      }
      toast(next ? '⚡ 割り込み確認を AUTO（条件成立時に確認）にしました。' : '⚡ 割り込み確認を OFF（自動スキップ）にしました。', 'info');
    });

    document.getElementById('btn-undo').addEventListener('click', () => {
      if (!app.engine.undo()) toast('これ以上戻せません。');
    });

    document.getElementById('btn-open-manual').addEventListener('click', openManualPanel);

    document.getElementById('btn-toggle-log').addEventListener('click', () => {
      document.getElementById('battle-side-panel').classList.toggle('open');
    });
    document.getElementById('btn-close-log').addEventListener('click', () => {
      document.getElementById('battle-side-panel').classList.remove('open');
    });

    document.getElementById('btn-privacy-ready').addEventListener('click', () => {
      document.getElementById('modal-privacy').style.display = 'none';
    });

    // 共通閉じるボタン
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.closeModal).style.display = 'none';
      });
    });

    // 選択モーダルボタン
    document.getElementById('modal-choice-confirm').addEventListener('click', () => {
      const st = app.choiceModalState;
      if (!st) return;
      const picks = [...st.selected];
      const cb = st.onConfirm;
      closeChoiceModal(false);
      if (typeof cb === 'function') cb(picks);
    });
    document.getElementById('modal-choice-cancel').addEventListener('click', () => closeChoiceModal(true));
    document.getElementById('modal-choice-close').addEventListener('click', () => closeChoiceModal(true));

    // エンジン更新購読
    app.engine.onUpdate = (state) => {
      renderGame(state);
    };

    initDeviceSyncHandlers();
    initCloudSyncHandlers();
  }

  // ===== Firebase ログイン＆リアルタイム自動同期UI =====
  function initCloudSyncHandlers() {
    const openBtn = document.getElementById('btn-open-cloud-auth');
    const modal = document.getElementById('modal-cloud-auth');
    const outView = document.getElementById('cloud-logged-out-view');
    const inView = document.getElementById('cloud-logged-in-view');
    const userLabel = document.getElementById('cloud-user-label');
    const badge = document.getElementById('cloud-status-badge');
    const statusText = document.getElementById('cloud-status-text');
    const cardsToggle = document.getElementById('cloud-sync-cards-toggle');

    if (!N.CloudSync) return;

    openBtn.addEventListener('click', () => {
      modal.style.display = 'flex';
    });

    N.CloudSync.on('auth', (user) => {
      if (user) {
        const display = user.displayName || user.email || 'ログイン中';
        outView.style.display = 'none';
        inView.style.display = 'block';
        userLabel.textContent = user.email ? `${display} (${user.email})` : display;
        openBtn.textContent = `☁ ${display.slice(0, 10)}`;
        openBtn.className = 'btn btn-xs btn-success';
      } else {
        outView.style.display = 'block';
        inView.style.display = 'none';
        userLabel.textContent = '-';
        openBtn.textContent = '☁ ログイン / 自動同期';
        openBtn.className = 'btn btn-xs btn-primary';
      }
    });

    N.CloudSync.on('status', (st) => {
      badge.className = `status-pill ${st.state === 'synced' ? 'connected' : st.state === 'syncing' ? 'waiting' : st.state === 'error' ? 'error' : ''}`;
      badge.textContent = { idle: '未ログイン', offline: 'オフライン', syncing: '同期中', synced: '同期済', error: 'エラー' }[st.state] || st.state;
      statusText.textContent = st.message || '';
    });

    N.CloudSync.on('error', (msg) => {
      toast(msg, 'error');
    });

    N.CloudSync.on('remote-applied', (info) => {
      app.currentDeckId = null;
      reloadData();
      const s = N.Storage.getSettings();
      if (s.playerName) document.getElementById('online-name').value = s.playerName;
      if (s.cpuLevel) document.getElementById('play-cpu-level').value = s.cpuLevel;
      toast(`☁ クラウドから最新データを同期しました（${info.summary || ''}）`, 'success');
    });

    cardsToggle.addEventListener('change', () => {
      N.CloudSync.syncCardsEnabled = cardsToggle.checked;
    });

    document.getElementById('btn-cloud-google').addEventListener('click', () => {
      N.CloudSync.signInWithGoogle();
    });

    document.getElementById('btn-cloud-email-login').addEventListener('click', () => {
      const email = document.getElementById('cloud-email').value;
      const pw = document.getElementById('cloud-password').value;
      if (!email || !pw) {
        toast('メールアドレスとパスワードを入力してください。', 'error');
        return;
      }
      N.CloudSync.signInWithEmail(email, pw);
    });

    document.getElementById('btn-cloud-email-signup').addEventListener('click', () => {
      const email = document.getElementById('cloud-email').value;
      const pw = document.getElementById('cloud-password').value;
      if (!email || pw.length < 6) {
        toast('メールアドレスと6文字以上のパスワードを入力してください。', 'error');
        return;
      }
      N.CloudSync.signUpWithEmail(email, pw);
    });

    document.getElementById('btn-cloud-push-now').addEventListener('click', async () => {
      const ok = await N.CloudSync.pushNow(false);
      if (ok) toast('クラウドへ保存しました！', 'success');
    });

    document.getElementById('btn-cloud-pull-now').addEventListener('click', async () => {
      await N.CloudSync.pullNow();
    });

    document.getElementById('btn-cloud-logout').addEventListener('click', async () => {
      await N.CloudSync.signOut();
      toast('ログアウトしました。');
    });

    // ページ起動時に自動初期化（ログイン済みセッションがあれば自動復元）
    setTimeout(() => {
      N.CloudSync.init();
    }, 200);
  }

  // ===== 6桁ペアリング端末同期（PC⇔スマホ） =====
  function initDeviceSyncHandlers() {
    const modal = document.getElementById('modal-device-sync');
    const badge = document.getElementById('sync-status-badge');
    const statusText = document.getElementById('sync-status-text');
    const codeDisp = document.getElementById('sync-code-display');
    const stopBtn = document.getElementById('btn-sync-stop');
    const codeInput = document.getElementById('sync-code-input');

    const resetStatus = () => {
      badge.className = 'status-pill';
      badge.textContent = '待機前';
      statusText.textContent = '送りたい側で「6桁コードを発行」、受け取る側でコードを入力して「同期を受け取る」を押してください。';
      codeDisp.style.display = 'none';
      stopBtn.style.display = 'none';
    };

    const openModal = () => {
      document.getElementById('sync-count-decks').textContent = String(app.decks.length);
      document.getElementById('sync-count-cards').textContent = String(app.cards.length);
      resetStatus();
      modal.style.display = 'flex';
    };

    const closeModal = () => {
      app.deviceSync.close();
      modal.style.display = 'none';
    };

    document.getElementById('btn-open-device-sync').addEventListener('click', openModal);
    document.getElementById('btn-close-device-sync').addEventListener('click', closeModal);

    app.deviceSync.on('status', (st) => {
      badge.className = `status-pill ${st.state === 'waiting' ? 'waiting' : st.state === 'error' ? 'error' : st.state === 'transferring' ? 'connected' : ''}`;
      badge.textContent = { connecting: '接続中', waiting: '待機中', transferring: '転送中', error: 'エラー' }[st.state] || st.state;
      statusText.textContent = st.message || '';
      if (st.state === 'waiting' && st.code) {
        codeDisp.textContent = `${st.code.slice(0, 3)}-${st.code.slice(3)}`;
        codeDisp.style.display = 'block';
        stopBtn.style.display = '';
      } else if (st.state === 'error') {
        codeDisp.style.display = 'none';
        stopBtn.style.display = 'none';
      }
    });

    app.deviceSync.on('error', (msg) => {
      toast(msg, 'error');
    });

    app.deviceSync.on('done', (info) => {
      badge.className = 'status-pill connected';
      badge.textContent = '同期完了';
      statusText.textContent = `✅ 相手端末への同期が完了しました！（${info.summary || ''}）`;
      codeDisp.style.display = 'none';
      stopBtn.style.display = 'none';
      toast('相手端末への同期が完了しました！', 'success');
    });

    app.deviceSync.on('received', ({ bundle, ack }) => {
      const mode = bundle.mode || 'replace';
      let summaryParts = [];

      if (Array.isArray(bundle.cards)) {
        N.Storage.upsertCards(bundle.cards, mode);
        summaryParts.push(`カード${bundle.cards.length}枚`);
      }

      if (Array.isArray(bundle.decks)) {
        if (mode === 'replace') {
          N.Storage.saveDecks(bundle.decks);
        } else {
          const cur = N.Storage.getDecks();
          const map = new Map(cur.map((d) => [d.id, d]));
          bundle.decks.forEach((d) => map.set(d.id, d));
          N.Storage.saveDecks(Array.from(map.values()));
        }
        summaryParts.push(`デッキ${bundle.decks.length}件`);
      }

      if (bundle.settings && typeof bundle.settings === 'object') {
        N.Storage.saveSettings(bundle.settings);
        if (bundle.settings.playerName) document.getElementById('online-name').value = bundle.settings.playerName;
        if (bundle.settings.cpuLevel) document.getElementById('play-cpu-level').value = bundle.settings.cpuLevel;
      }

      app.currentDeckId = null;
      reloadData();
      const summary = summaryParts.join(' / ');
      ack(summary);

      badge.className = 'status-pill connected';
      badge.textContent = '同期完了';
      statusText.textContent = `✅ 同期を受け取りました！（${summary}）`;
      codeInput.value = '';
      toast(`端末同期が完了しました（${summary}）！`, 'success');
    });

    document.getElementById('btn-sync-start-send').addEventListener('click', () => {
      const includeDecks = document.getElementById('sync-opt-decks').checked;
      const includeCards = document.getElementById('sync-opt-cards').checked;
      const includeSettings = document.getElementById('sync-opt-settings').checked;
      if (!includeDecks && !includeCards && !includeSettings) {
        toast('送信する項目を1つ以上選んでください。', 'error');
        return;
      }
      const modeEl = document.querySelector('input[name="sync-merge-mode"]:checked');
      const mode = modeEl ? modeEl.value : 'replace';

      app.deviceSync.startSender(() => ({
        version: 1,
        mode,
        decks: includeDecks ? N.Storage.getDecks() : null,
        cards: includeCards ? N.Storage.getCards() : null,
        settings: includeSettings ? N.Storage.getSettings() : null
      }));
    });

    document.getElementById('btn-sync-stop').addEventListener('click', () => {
      app.deviceSync.close();
      resetStatus();
      toast('同期待機を中止しました。');
    });

    document.getElementById('btn-sync-start-recv').addEventListener('click', () => {
      app.deviceSync.startReceiver(codeInput.value);
    });
  }

  function updateLocalImageCountBadge() {
    const el = document.getElementById('local-image-count');
    if (el) el.textContent = String(N.ImageStore.getCount());
  }

  // ===== アプリ初期化 =====
  document.addEventListener('DOMContentLoaded', async () => {
    initTabs();
    mountSearchControls('deck-search-controls', app.deckSearch, renderDeckCatalog);
    mountSearchControls('pool-search-controls', app.poolSearch, renderPoolGrid);
    initCardEditor();
    initImportExportHandlers();
    initDeckButtons();
    initOnlineHandlers();
    initGlobalEvents();
    renderGuideEffectTable();

    const savedSettings = N.Storage.getSettings();
    document.getElementById('online-name').value = savedSettings.playerName || 'プレイヤー1';
    if (savedSettings.cpuLevel) {
      document.getElementById('play-cpu-level').value = savedSettings.cpuLevel;
    }
    updateSetupVisibility();
    reloadData();
    checkDeckHashOnLoad();

    // 端末内IndexedDBに保存済みのローカル画像を復元
    const restored = await N.ImageStore.loadAllIntoMemory();
    updateLocalImageCountBadge();
    if (restored > 0) {
      renderPoolGrid();
      renderDeckCatalog();
    }
  });
})(window);
