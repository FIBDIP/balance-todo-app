/* ========================================================
   Balance — Minimalist To-Do TMA Logic
   CloudStorage, Dates, Priorities, History, Search,
   Recurring Tasks, Subtasks, Streaks, Week Stats
   ======================================================== */

document.addEventListener('DOMContentLoaded', () => {

  // ── Telegram ────────────────────────────────
  const tg = window.Telegram?.WebApp;
  const inTG = !!tg?.initData;
  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('secondary_bg_color'); } catch (_) {}
    try { tg.setBackgroundColor('secondary_bg_color'); } catch (_) {}
  }

  const haptic = {
    light:   () => tg?.HapticFeedback?.impactOccurred('light'),
    medium:  () => tg?.HapticFeedback?.impactOccurred('medium'),
    success: () => tg?.HapticFeedback?.notificationOccurred('success'),
    warning: () => tg?.HapticFeedback?.notificationOccurred('warning'),
    select:  () => tg?.HapticFeedback?.selectionChanged(),
  };

  // ── Constants ───────────────────────────────
  const STORAGE_KEY = 'balance_v5';
  const CATEGORIES  = ['study', 'sport', 'games', 'rest', 'work', 'home', 'shopping', 'health', 'friends', 'hobby'];
  const CAT_LABELS  = { study: 'Учеба', sport: 'Спорт', games: 'Игры', rest: 'Отдых', work: 'Работа', home: 'Дом', shopping: 'Покупки', health: 'Здоровье', friends: 'Друзья', hobby: 'Хобби' };
  const CAT_EMOJI   = { study: '📚', sport: '🏋️', games: '🎮', rest: '🧘', work: '💼', home: '🏠', shopping: '🛒', health: '❤️', friends: '👥', hobby: '🎨' };
  const CAT_COLORS  = { study: '#5856d6', sport: '#ff9500', games: '#af52de', rest: '#34c759', work: '#007aff', home: '#ff6b6b', shopping: '#ffd43b', health: '#ff2d55', friends: '#5ac8fa', hobby: '#ffcc00' };
  const RECUR_LABELS = { daily: 'Каждый день', weekdays: 'По будням', weekly: 'Раз в неделю' };
  const DAY_NAMES   = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };

  // ── State ───────────────────────────────────
  let data = { tasks: [], history: [] };
  let selectedDate = todayStr();
  let modalSubtasks = [];
  let showingOverdue = false;

  // ── Helpers ─────────────────────────────────
  function localDateStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function todayStr() { return localDateStr(new Date()); }

  function dateOffset(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return localDateStr(d);
  }

  function formatDateFull(iso) {
    const today = todayStr();
    if (iso === today) return 'Сегодня';
    if (iso === dateOffset(1)) return 'Завтра';
    if (iso === dateOffset(-1)) return 'Вчера';
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
  }

  function formatDateShort(iso) {
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  }

  function formatTime(isoFull) {
    return new Date(isoFull).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  function isOverdue(dateStr) { return dateStr < todayStr(); }

  function escHtml(str) { const d = document.createElement('div'); d.textContent = str; return d.innerHTML; }

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  // ── Storage ─────────────────────────────────
  function save(cb) {
    const json = JSON.stringify(data);
    if (inTG && tg.CloudStorage) {
      tg.CloudStorage.setItem(STORAGE_KEY, json, () => cb && cb());
    } else {
      localStorage.setItem(STORAGE_KEY, json);
      if (cb) cb();
    }
  }

  function load(cb) {
    const parse = (raw) => {
      if (!raw) return;
      try {
        const p = JSON.parse(raw);
        if (p.tasks) data.tasks = p.tasks;
        if (p.history) data.history = p.history;
      } catch (_) {}
    };
    if (inTG && tg.CloudStorage) {
      tg.CloudStorage.getItem(STORAGE_KEY, (err, val) => { if (!err && val) parse(val); cb(); });
    } else {
      parse(localStorage.getItem(STORAGE_KEY));
      cb();
    }
  }

  // ── Recurring ───────────────────────────────
  function processRecurring() {
    const today = todayStr();
    const todayDow = new Date().getDay(); // 0=Sun
    const toCreate = [];

    data.tasks.forEach(t => {
      if (!t.recurring || t.recurring === 'none') return;
      if (t.date >= today) return; // not yet past

      let shouldRepeat = false;
      if (t.recurring === 'daily') shouldRepeat = true;
      else if (t.recurring === 'weekdays') shouldRepeat = todayDow >= 1 && todayDow <= 5;
      else if (t.recurring === 'weekly') {
        const origDow = new Date(t.date + 'T00:00:00').getDay();
        shouldRepeat = todayDow === origDow;
      }

      if (shouldRepeat) {
        // Check if a copy for today already exists
        const exists = data.tasks.some(
          x => x.text === t.text && x.category === t.category && x.date === today
        );
        if (!exists) {
          toCreate.push({
            ...t,
            id: uid(),
            date: today,
            done: false,
            createdAt: new Date().toISOString(),
            subtasks: (t.subtasks || []).map(s => ({ ...s, id: uid(), done: false })),
          });
        }
      }
    });

    if (toCreate.length > 0) {
      data.tasks.push(...toCreate);
      save();
    }
  }

  // ── Streaks ─────────────────────────────────
  function calcStreak() {
    let streak = 0;
    const d = new Date();
    d.setDate(d.getDate() - 1); // start from yesterday

    for (let i = 0; i < 365; i++) {
      const ds = d.toISOString().slice(0, 10);
      // All tasks for this day (active + history)
      const active = data.tasks.filter(t => t.date === ds);
      const hist = data.history.filter(h => h.date === ds);
      const total = active.length + hist.length;

      if (total === 0) break; // no tasks = streak breaks

      const allDone = active.every(t => t.done) && hist.length > 0 || (active.length === 0 && hist.length > 0);
      const undone = active.filter(t => !t.done).length;

      if (undone > 0) break;
      if (total > 0) streak++;

      d.setDate(d.getDate() - 1);
    }

    // Check if today is fully done too
    const todayActive = data.tasks.filter(t => t.date === todayStr());
    const todayHist = data.history.filter(h => h.date === todayStr());
    const todayTotal = todayActive.length + todayHist.length;
    if (todayTotal > 0 && todayActive.filter(t => !t.done).length === 0) {
      streak++;
    }

    return streak;
  }

  function renderStreak() {
    const streak = calcStreak();
    const badge = document.getElementById('streak-badge');
    const num = document.getElementById('streak-num');
    if (streak > 0) {
      badge.style.display = 'flex';
      num.textContent = streak;
    } else {
      badge.style.display = 'none';
    }
  }

  // ── Week Stats ──────────────────────────────
  function renderWeekStats() {
    const bars = document.getElementById('week-bars');
    const label = document.getElementById('week-label');
    bars.innerHTML = '';

    let totalWeek = 0, doneWeek = 0;

    for (let i = -6; i <= 0; i++) {
      const ds = dateOffset(i);
      const d = new Date(ds + 'T00:00:00');
      const active = data.tasks.filter(t => t.date === ds);
      const hist = data.history.filter(h => h.date === ds);
      const total = active.length + hist.length;
      const done = active.filter(t => t.done).length + hist.length;

      totalWeek += total;
      doneWeek += done;

      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      const isToday = i === 0;

      const bar = document.createElement('div');
      bar.className = `week-bar${isToday ? ' today' : ''}`;
      bar.style.height = '32px';
      bar.innerHTML = `
        <span class="week-bar-label">${DAY_NAMES[d.getDay()]}</span>
        <div class="week-bar-fill" style="height:${Math.max(pct, total > 0 ? 8 : 0)}%"></div>
      `;
      bars.appendChild(bar);
    }

    if (totalWeek === 0) {
      label.textContent = 'Начни неделю!';
    } else {
      const weekPct = Math.round((doneWeek / totalWeek) * 100);
      label.textContent = `${weekPct}% за неделю`;
    }
  }

  // ── Greeting ────────────────────────────────
  function updateGreeting() {
    const el = document.getElementById('greeting');
    const hour = new Date().getHours();
    let name = '';
    if (tg?.initDataUnsafe?.user?.first_name) name = ', ' + tg.initDataUnsafe.user.first_name;

    if (hour >= 5 && hour < 12)       el.textContent = `Доброе утро${name} 👋`;
    else if (hour >= 12 && hour < 18) el.textContent = `Добрый день${name} 👋`;
    else if (hour >= 18 && hour < 23) el.textContent = `Добрый вечер${name} 👋`;
    else                              el.textContent = `Доброй ночи${name} 🌙`;
  }

  function updateTitle() {
    document.getElementById('task-date-title').textContent = formatDateFull(selectedDate);
  }

  // ── Date Strip ──────────────────────────────
  function renderDateStrip() {
    const strip = document.getElementById('date-strip');
    strip.innerHTML = '';

    for (let i = -3; i <= 10; i++) {
      const ds = dateOffset(i);
      const d = new Date(ds + 'T00:00:00');

      const el = document.createElement('button');
      el.className = 'date-item';
      if (ds === todayStr()) el.classList.add('today');
      if (ds === selectedDate) el.classList.add('selected');

      const hasTasks = data.tasks.some(t => t.date === ds && !t.done);
      if (hasTasks) el.classList.add('has-tasks');
      if (isOverdue(ds) && hasTasks) el.classList.add('overdue');

      el.innerHTML = `<span class="day-name">${DAY_NAMES[d.getDay()]}</span><span class="day-num">${d.getDate()}</span>`;

      el.addEventListener('click', () => {
        selectedDate = ds;
        showingOverdue = false;
        haptic.select();
        renderDateStrip();
        renderTasks();
        updateTitle();
      });

      strip.appendChild(el);
    }

    requestAnimationFrame(() => {
      const sel = strip.querySelector('.selected');
      if (sel) sel.scrollIntoView({ inline: 'center', behavior: 'smooth' });
    });
  }

  // ── Overdue Banner ──────────────────────────
  function renderOverdue() {
    const banner = document.getElementById('overdue-banner');
    const text = document.getElementById('overdue-text');

    const overdueTasks = data.tasks.filter(t => isOverdue(t.date) && !t.done);

    if (overdueTasks.length > 0 && selectedDate === todayStr()) {
      banner.classList.add('visible');
      banner.style.display = '';
      const n = overdueTasks.length;
      const w = n === 1 ? 'задача' : (n < 5 ? 'задачи' : 'задач');
      text.textContent = `${n} просроченн${n === 1 ? 'ая' : 'ых'} ${w}`;
    } else {
      banner.classList.remove('visible');
      banner.style.display = 'none';
    }
  }

  // ── Render Tasks ────────────────────────────
  function renderTasks() {
    const container = document.getElementById('task-sections');
    const emptyEl = document.getElementById('empty-tasks');

    let dayTasks;
    if (showingOverdue) {
      dayTasks = data.tasks.filter(t => isOverdue(t.date) && !t.done);
    } else {
      dayTasks = data.tasks.filter(t => t.date === selectedDate);
    }

    renderOverdue();

    if (dayTasks.length === 0) {
      container.innerHTML = '';
      emptyEl.style.display = 'block';
      return;
    }
    emptyEl.style.display = 'none';

    const groups = {};
    CATEGORIES.forEach(c => {
      const ct = dayTasks.filter(t => t.category === c);
      if (ct.length > 0) groups[c] = ct;
    });

    container.innerHTML = '';

    Object.entries(groups).forEach(([cat, tasks]) => {
      const section = document.createElement('div');
      section.className = 'task-section';

      const sorted = [...tasks].sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        return (PRIORITY_ORDER[a.priority] || 1) - (PRIORITY_ORDER[b.priority] || 1);
      });

      const remaining = sorted.filter(t => !t.done).length;

      section.innerHTML = `
        <div class="section-header">
          <div class="section-dot" style="background:${CAT_COLORS[cat]}"></div>
          <h3>${CAT_LABELS[cat]}</h3>
          <span class="section-count">${remaining} / ${sorted.length}</span>
        </div>
      `;

      sorted.forEach(task => section.appendChild(createTaskCard(task)));
      container.appendChild(section);
    });
  }

  // ── Task Card ───────────────────────────────
  function createTaskCard(task) {
    const card = document.createElement('div');
    card.className = `task-card${task.done ? ' done' : ''}`;
    card.setAttribute('data-priority', task.priority || 'medium');

    // Checkbox
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'task-check';
    check.checked = task.done;

    const toggleDone = () => {
      const t = data.tasks.find(x => x.id === task.id);
      if (!t) return;
      t.done = !t.done;
      check.checked = t.done;

      if (t.done) {
        haptic.success();
        card.classList.add('completing');
        data.history.unshift({ ...t, doneAt: new Date().toISOString() });
        setTimeout(() => {
          data.tasks = data.tasks.filter(x => x.id !== t.id);
          save();
          renderTasks();
          renderDateStrip();
          renderWeekStats();
          renderStreak();
        }, 350);
      } else {
        haptic.select();
        card.classList.toggle('done', false);
        save();
        renderWeekStats();
        renderStreak();
      }
    };

    check.addEventListener('change', toggleDone);

    // Body
    const body = document.createElement('div');
    body.className = 'task-body';

    const textEl = document.createElement('div');
    textEl.className = 'task-text';
    textEl.textContent = task.text;
    textEl.addEventListener('click', () => {
      // Toggle subtask visibility
      const subs = card.querySelector('.task-subtasks');
      if (subs) subs.style.display = subs.style.display === 'none' ? 'block' : 'none';
    });
    body.appendChild(textEl);

    // Notes preview
    if (task.notes) {
      const notes = document.createElement('div');
      notes.className = 'task-notes-preview';
      notes.textContent = task.notes;
      body.appendChild(notes);
    }

    // Meta
    const meta = document.createElement('div');
    meta.className = 'task-meta';

    if (task.priority === 'high') {
      const tag = document.createElement('span');
      tag.className = 'task-tag priority-high';
      tag.textContent = '🔴 Важно';
      meta.appendChild(tag);
    }

    if (isOverdue(task.date) && !task.done) {
      const tag = document.createElement('span');
      tag.className = 'task-tag overdue';
      tag.textContent = `Просрочено · ${formatDateShort(task.date)}`;
      meta.appendChild(tag);
    }

    if (task.recurring && task.recurring !== 'none') {
      const tag = document.createElement('span');
      tag.className = 'task-tag recurring';
      tag.textContent = '🔄 ' + RECUR_LABELS[task.recurring];
      meta.appendChild(tag);
    }

    // Subtask progress
    if (task.subtasks && task.subtasks.length > 0) {
      const stDone = task.subtasks.filter(s => s.done).length;
      const stTotal = task.subtasks.length;
      const pctSt = Math.round((stDone / stTotal) * 100);

      const prog = document.createElement('span');
      prog.className = 'subtask-progress';
      prog.innerHTML = `
        <span class="subtask-progress-bar"><span class="subtask-progress-fill" style="width:${pctSt}%"></span></span>
        ${stDone}/${stTotal}
      `;
      meta.appendChild(prog);
    }

    if (meta.children.length > 0) body.appendChild(meta);

    // Subtasks expandable (hidden by default)
    if (task.subtasks && task.subtasks.length > 0) {
      const subsEl = document.createElement('div');
      subsEl.className = 'task-subtasks';
      subsEl.style.display = 'none';

      task.subtasks.forEach((st, si) => {
        const item = document.createElement('div');
        item.className = `subtask-item${st.done ? ' done' : ''}`;

        const stCheck = document.createElement('input');
        stCheck.type = 'checkbox';
        stCheck.className = 'subtask-check';
        stCheck.checked = st.done;
        stCheck.addEventListener('change', () => {
          const t = data.tasks.find(x => x.id === task.id);
          if (t && t.subtasks[si]) {
            t.subtasks[si].done = !t.subtasks[si].done;
            item.classList.toggle('done', t.subtasks[si].done);
            stCheck.checked = t.subtasks[si].done;
            haptic.light();
            save();
            // Update progress inline
            renderTasks();
          }
        });

        const stText = document.createElement('span');
        stText.className = 'subtask-text';
        stText.textContent = st.text;

        item.appendChild(stCheck);
        item.appendChild(stText);
        subsEl.appendChild(item);
      });

      body.appendChild(subsEl);
    }

    // Delete
    const del = document.createElement('button');
    del.className = 'task-delete';
    del.setAttribute('aria-label', 'Удалить');
    del.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
    del.addEventListener('click', () => {
      haptic.warning();
      card.classList.add('removing');
      setTimeout(() => {
        data.tasks = data.tasks.filter(x => x.id !== task.id);
        save();
        renderTasks();
        renderDateStrip();
        renderWeekStats();
        renderStreak();
      }, 300);
    });

    card.appendChild(check);
    card.appendChild(body);
    card.appendChild(del);
    return card;
  }

  // ── Search ──────────────────────────────────
  const searchBar = document.getElementById('search-bar');
  const searchInput = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');

  document.getElementById('btn-search').addEventListener('click', () => {
    searchBar.classList.toggle('open');
    haptic.light();
    if (searchBar.classList.contains('open')) {
      searchInput.focus();
    } else {
      searchInput.value = '';
      searchResults.style.display = 'none';
    }
  });

  document.getElementById('btn-search-close').addEventListener('click', () => {
    searchBar.classList.remove('open');
    searchInput.value = '';
    searchResults.style.display = 'none';
  });

  searchInput.addEventListener('input', () => {
    const q = searchInput.value.trim().toLowerCase();
    if (q.length < 2) {
      searchResults.style.display = 'none';
      return;
    }

    const results = data.tasks.filter(t => t.text.toLowerCase().includes(q) || (t.notes && t.notes.toLowerCase().includes(q)));
    const histResults = data.history.filter(h => h.text.toLowerCase().includes(q)).slice(0, 5);

    searchResults.style.display = 'block';
    searchResults.innerHTML = '';

    if (results.length === 0 && histResults.length === 0) {
      searchResults.innerHTML = '<div style="padding:12px;text-align:center;color:var(--hint);font-size:0.85rem">Ничего не найдено</div>';
      return;
    }

    results.forEach(t => {
      const item = document.createElement('div');
      item.className = 'search-result-item';
      item.innerHTML = `
        <div class="search-result-dot" style="background:${CAT_COLORS[t.category] || '#8e8e93'}"></div>
        <span class="search-result-text">${escHtml(t.text)}</span>
        <span class="search-result-date">${formatDateShort(t.date)}</span>
      `;
      item.addEventListener('click', () => {
        selectedDate = t.date;
        showingOverdue = false;
        searchBar.classList.remove('open');
        searchInput.value = '';
        searchResults.style.display = 'none';
        haptic.light();
        renderDateStrip();
        renderTasks();
        updateTitle();
      });
      searchResults.appendChild(item);
    });

    histResults.forEach(h => {
      const item = document.createElement('div');
      item.className = 'search-result-item';
      item.style.opacity = '0.5';
      item.innerHTML = `
        <div class="search-result-dot" style="background:${CAT_COLORS[h.category] || '#8e8e93'}"></div>
        <span class="search-result-text" style="text-decoration:line-through">${escHtml(h.text)}</span>
        <span class="search-result-date">✓ ${formatDateShort(h.date)}</span>
      `;
      searchResults.appendChild(item);
    });
  });

  // ── History ─────────────────────────────────
  function renderHistory() {
    const container = document.getElementById('history-list');
    const emptyEl = document.getElementById('empty-history');
    const subtitle = document.getElementById('history-subtitle');
    const statsEl = document.getElementById('history-stats');

    if (data.history.length === 0) {
      container.innerHTML = '';
      emptyEl.style.display = 'block';
      statsEl.innerHTML = '';
      subtitle.textContent = 'Выполненные задачи';
      return;
    }

    emptyEl.style.display = 'none';
    subtitle.textContent = `${data.history.length} задач выполнено`;

    // Stats cards
    const catCounts = {};
    CATEGORIES.forEach(c => catCounts[c] = 0);
    data.history.forEach(h => { if (catCounts[h.category] !== undefined) catCounts[h.category]++; });

    statsEl.innerHTML = '';
    CATEGORIES.forEach(c => {
      const card = document.createElement('div');
      card.className = 'history-stat-card';
      card.innerHTML = `
        <div class="history-stat-num" style="color:${CAT_COLORS[c]}">${catCounts[c]}</div>
        <div class="history-stat-label">${CAT_EMOJI[c]} ${CAT_LABELS[c]}</div>
      `;
      statsEl.appendChild(card);
    });

    // Grouped list
    const groups = {};
    data.history.forEach(h => {
      const dk = h.doneAt ? h.doneAt.slice(0, 10) : h.date;
      if (!groups[dk]) groups[dk] = [];
      groups[dk].push(h);
    });

    const sortedDates = Object.keys(groups).sort((a, b) => b.localeCompare(a));
    container.innerHTML = '';

    sortedDates.forEach(dk => {
      const group = document.createElement('div');
      group.className = 'history-group';

      const header = document.createElement('div');
      header.className = 'history-date';
      header.textContent = formatDateFull(dk);
      group.appendChild(header);

      groups[dk].forEach(h => {
        const item = document.createElement('div');
        item.className = 'history-item';
        item.innerHTML = `
          <div class="history-dot" style="background:${CAT_COLORS[h.category] || '#8e8e93'}"></div>
          <span class="history-item-text">${escHtml(h.text)}</span>
          <span class="history-item-time">${h.doneAt ? formatTime(h.doneAt) : ''}</span>
        `;
        group.appendChild(item);
      });
      container.appendChild(group);
    });
  }

  // ── Navigation ──────────────────────────────
  const navItems = document.querySelectorAll('.nav-item[data-view]');
  const views = document.querySelectorAll('.view');

  navItems.forEach(btn => {
    btn.addEventListener('click', () => {
      const viewId = btn.getAttribute('data-view');
      haptic.light();
      views.forEach(v => v.classList.remove('active'));
      navItems.forEach(n => n.classList.remove('active'));
      document.getElementById(`view-${viewId}`).classList.add('active');
      btn.classList.add('active');
      if (viewId === 'history') renderHistory();
    });
  });

  // ── Modal ───────────────────────────────────
  const overlay = document.getElementById('modal-overlay');
  const inputText = document.getElementById('input-task-text');
  const inputDate = document.getElementById('input-task-date');
  const inputNotes = document.getElementById('input-task-notes');
  const inputSubtask = document.getElementById('input-subtask');
  const modalSubtasksList = document.getElementById('modal-subtasks');

  let selCategory = 'study';
  let selPriority = 'medium';
  let selRecurring = 'none';

  function openModal() {
    inputText.value = '';
    inputNotes.value = '';
    inputDate.value = selectedDate;
    selCategory = 'study';
    selPriority = 'medium';
    selRecurring = 'none';
    modalSubtasks = [];
    renderModalSubtasks();
    updateAllChips();
    overlay.classList.add('open');
    haptic.light();
    setTimeout(() => inputText.focus(), 350);
  }

  function closeModal() {
    overlay.classList.remove('open');
  }

  function updateAllChips() {
    document.querySelectorAll('#chip-category .chip').forEach(c => c.classList.toggle('active', c.dataset.value === selCategory));
    document.querySelectorAll('#chip-priority .chip').forEach(c => c.classList.toggle('active', c.dataset.value === selPriority));
    document.querySelectorAll('#chip-recurring .chip').forEach(c => c.classList.toggle('active', c.dataset.value === selRecurring));
  }

  function setupChipGroup(groupId, setter) {
    document.getElementById(groupId).querySelectorAll('.chip').forEach(chip => {
      chip.addEventListener('click', () => {
        setter(chip.dataset.value);
        updateAllChips();
        haptic.select();
      });
    });
  }

  setupChipGroup('chip-category', v => selCategory = v);
  setupChipGroup('chip-priority', v => selPriority = v);
  setupChipGroup('chip-recurring', v => selRecurring = v);

  // Modal subtasks
  function renderModalSubtasks() {
    modalSubtasksList.innerHTML = '';
    modalSubtasks.forEach((st, i) => {
      const item = document.createElement('div');
      item.className = 'modal-subtask-item';
      item.innerHTML = `
        <span style="flex:1">${escHtml(st)}</span>
        <button class="subtask-remove" data-idx="${i}" aria-label="Удалить">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      `;
      item.querySelector('.subtask-remove').addEventListener('click', () => {
        modalSubtasks.splice(i, 1);
        renderModalSubtasks();
        haptic.light();
      });
      modalSubtasksList.appendChild(item);
    });
  }

  document.getElementById('btn-add-subtask').addEventListener('click', () => {
    const v = inputSubtask.value.trim();
    if (!v) return;
    modalSubtasks.push(v);
    inputSubtask.value = '';
    renderModalSubtasks();
    haptic.light();
  });

  inputSubtask.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-add-subtask').click();
    }
  });

  // Button handlers
  document.getElementById('btn-add-task').addEventListener('click', openModal);
  document.getElementById('btn-add-first')?.addEventListener('click', openModal);
  document.getElementById('btn-cancel-task').addEventListener('click', () => { closeModal(); haptic.light(); });
  overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });

  document.getElementById('btn-save-task').addEventListener('click', () => {
    const text = inputText.value.trim();
    if (!text) { haptic.warning(); inputText.focus(); return; }

    const dateVal = inputDate.value || selectedDate;

    data.tasks.push({
      id: uid(),
      text,
      notes: inputNotes.value.trim() || '',
      category: selCategory,
      date: dateVal,
      priority: selPriority,
      recurring: selRecurring,
      done: false,
      createdAt: new Date().toISOString(),
      subtasks: modalSubtasks.map(s => ({ id: uid(), text: s, done: false })),
    });

    haptic.success();
    closeModal();
    save();

    if (dateVal === selectedDate || showingOverdue) renderTasks();
    renderDateStrip();
    renderWeekStats();
    renderStreak();
  });

  // ── Overdue: show all ───────────────────────
  document.getElementById('btn-show-overdue').addEventListener('click', () => {
    showingOverdue = true;
    haptic.light();
    document.getElementById('task-date-title').textContent = 'Просроченные';
    // Deselect date strip
    document.querySelectorAll('.date-item').forEach(d => d.classList.remove('selected'));
    renderTasks();
  });

  // ── Clear History ───────────────────────────
  document.getElementById('btn-clear-history').addEventListener('click', () => {
    if (data.history.length === 0) return;
    haptic.warning();
    if (tg?.showConfirm) {
      tg.showConfirm('Очистить всю историю?', ok => {
        if (ok) { data.history = []; save(); renderHistory(); renderWeekStats(); renderStreak(); haptic.success(); }
      });
    } else {
      if (confirm('Очистить всю историю?')) {
        data.history = [];
        save();
        renderHistory();
        renderWeekStats();
        renderStreak();
      }
    }
  });

  // ── Init ────────────────────────────────────
  updateGreeting();
  updateTitle();

  load(() => {
    processRecurring();
    renderDateStrip();
    renderTasks();
    renderWeekStats();
    renderStreak();
  });

});
