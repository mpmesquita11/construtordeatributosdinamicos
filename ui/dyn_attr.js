// v4.3.4 — Selecionado usa só a seleção; toolbar/cabeçalho ok;
// "NOVOS": suporta inserção na camada selecionada via flag in_selected_layer (sem depender do checkbox existir);
// remove do servidor com atualização otimista; filtro e "marcar todos" funcionais.

(function () {
  'use strict';

  var TAB = 'cadastrados';
  var DATA = { cadastrados: [], selecionado: [], novos: [] };

  var TBody, Grid, NovosForm;
  var BarEl, ApplyEl, QEl, ListWrap;

  var actionToolbar, cadLeft, cadRight;
  var originalQParent;

  // ---------- Utils ----------
  function escapeHtml(s) {
    return s ? s.replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    }) : '';
  }
  function getEl(id) { return document.getElementById(id); }
  function hideIfExists(sel){ var el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (el) el.style.display = 'none'; }
  function showIfExists(sel, display){ var el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (el) el.style.display = display || ''; }
  function isShown(el){
    if(!el) return false;
    var cs = window.getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && el.offsetHeight > 0;
  }

  // --- posiciona a área rolável da lista logo abaixo do ÚLTIMO elemento visível (tabs / bar / toolbar)
  function updateListTop(){
    var header = document.querySelector('.header');
    var tabs   = document.querySelector('.tabs');
    var bar    = document.querySelector('.bar');
    var tool   = document.getElementById('actionToolbar');
    var parts = [header, tabs, (isShown(bar)? bar : null), (tool && isShown(tool) ? tool : null)].filter(Boolean);
    var last = parts.length ? parts[parts.length - 1] : null;
    var px = 0;
    if (last){
      var r = last.getBoundingClientRect();
      px = Math.round(r.top + window.scrollY + r.height) + 8;
    }
    document.documentElement.style.setProperty('--list-top', px + 'px');
    if (ListWrap) ListWrap.style.display = (TAB === 'novos') ? 'none' : 'block';
  }

  function normalizeValueForDC(raw) {
    var s = (raw || '').trim();
    if (!s) return '';
    if (s.charAt(0) !== '=') return s;
    var inner = s.slice(1).trim();
    if (!inner) return '';
    return '=' + inner;
  }

  function autoGrowTextarea(ta) {
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = (ta.scrollHeight) + 'px';
  }
  function wireAutoGrow(container) {
    var root = container || document;
    var tads = root.querySelectorAll('textarea');
    for (var i = 0; i < tads.length; i++) {
      var ta = tads[i];
      ta.addEventListener('input', function(e){ autoGrowTextarea(e.target); });
      autoGrowTextarea(ta);
    }
  }

  // ---------- Toolbar ----------
  function buildToolbarOnce() {
    if (actionToolbar) return;

    actionToolbar = document.createElement('div');
    actionToolbar.id = 'actionToolbar';
    actionToolbar.style.display = 'none';
    actionToolbar.style.width = '100%';
    actionToolbar.style.gap = '12px';
    actionToolbar.style.alignItems = 'center';
    actionToolbar.style.flexWrap = 'wrap';
    actionToolbar.style.margin = '4px 0';
    actionToolbar.style.justifyContent = 'space-between';
    actionToolbar.style.position = 'sticky';
    actionToolbar.style.top = 'calc(var(--header-height) + var(--tabs-height) + var(--bar-height) - 4px)';
    actionToolbar.style.background = '#fff';
    actionToolbar.style.boxShadow = 'var(--shadow)';
    actionToolbar.style.padding = '4px 0';
    actionToolbar.style.zIndex = '40'; // acima do thead

    // Left: filtro
    cadLeft = document.createElement('div');
    cadLeft.style.display = 'flex';
    cadLeft.style.flex = '0 0 300px';
    cadLeft.style.minWidth = '260px';
    cadLeft.style.alignItems = 'center';
    cadLeft.style.justifyContent = 'flex-start';

    // Right: botões
    cadRight = document.createElement('div');
    cadRight.style.display = 'flex';
    cadRight.style.gap = '6px';
    cadRight.style.flexWrap = 'wrap';

    var btnInserir     = mkBtn('btnInserir',     'btn btn-primary', 'Inserir',            doApplyFromList);
    var btnInserirAll  = mkBtn('btnInserirAll',  'btn btn-dark',    'Inserir em Tudo',    doApplyAll);

    var btnRemoverSrv  = mkBtn('btnRemoverSrv',  'btn btn-dark',    'Remover do Servidor', removeFromServer);
    var btnRemover     = mkBtn('btnRemover',     'btn btn-dark',    'Remover',             doRemoveFromList);
    var btnRemoverAll  = mkBtn('btnRemoverAll',  'btn btn-dark',    'Remover em Tudo',     doRemoveAll);

    var btnRefresh     = mkBtn('btnRefresh',     'btn btn-dark',    'Refresh',             refreshServer);
    var btnExport      = mkBtn('btnExport',      'btn btn-dark',    'Exportar',            exportCSV);
    var btnSalvar      = mkBtn('btnSalvar',      'btn btn-dark',    'Salvar no Servidor',  saveServer);

    [
      btnInserir, btnInserirAll,
      btnRemoverSrv, btnRemover, btnRemoverAll,
      btnRefresh, btnExport, btnSalvar
    ].forEach(function(b){ cadRight.appendChild(b); });

    actionToolbar.appendChild(cadLeft);
    actionToolbar.appendChild(cadRight);

    if (ApplyEl) ApplyEl.appendChild(actionToolbar);
  }

  function mkBtn(id, cls, label, handler){
    var b = document.createElement('button');
    b.id = id; b.className = cls; b.textContent = label; b.onclick = handler;
    return b;
  }

  function setToolbarVisibilityForTab(){
    var isSel = (TAB === 'selecionado');
    // Selecionado: sem inserir
    showEl('#btnInserir',      !isSel);
    showEl('#btnInserirAll',   !isSel);

    // demais sempre visíveis nas duas abas
    showEl('#btnRemoverSrv',   true);
    showEl('#btnRemover',      true);
    showEl('#btnRemoverAll',   true);
    showEl('#btnRefresh',      true);
    showEl('#btnExport',       true);
    showEl('#btnSalvar',       true);
  }

  function showEl(sel, on){
    var el = document.querySelector(sel);
    if (!el) return;
    el.style.display = on ? '' : 'none';
  }

  function showToolbar() {
    buildToolbarOnce();
    // BAR (só filtro) visível
    showIfExists(BarEl, '');
    if (QEl && cadLeft && QEl.parentElement !== cadLeft) {
      cadLeft.appendChild(QEl);
      QEl.style.marginRight = '0';
      QEl.style.flex = '1';
    }
    actionToolbar.style.display = 'flex';
    setToolbarVisibilityForTab();
    updateListTop();
  }

  function hideToolbar() {
    if (!actionToolbar) return;
    actionToolbar.style.display = 'none';
    hideIfExists(BarEl);
    if (QEl && originalQParent && QEl.parentElement !== originalQParent) {
      originalQParent.insertBefore(QEl, originalQParent.firstChild);
    }
    updateListTop();
  }

  // ---------- Tabs ----------
  window.setTab = function (tab) {
    TAB = tab;

    var nf = NovosForm || getEl('novosForm');
    var gr = Grid      || getEl('grid');

    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      var t = tabs[i];
      t.classList.toggle('active', t.dataset.tab === tab);
    }

    var isNovos = (tab === 'novos');
    if (isNovos) hideToolbar(); else showToolbar();

    if (nf) nf.style.display = isNovos ? 'block' : 'none';
    if (ListWrap) ListWrap.style.display = isNovos ? 'none' : 'block';
    if (gr) gr.style.display = isNovos ? 'none'  : 'table';

    render();
    updateListTop();
  };

  // ---------- Render ----------
  function render() {
    if (TAB === 'novos') return;
    var body = TBody || getEl('tbody');
    if (!body) return;

    setToolbarVisibilityForTab();

    var rows = DATA[TAB] || [];
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var nameEsc = escapeHtml(r.name || '');
      var descEsc = escapeHtml(r.desc || '');
      var needs = (TAB === 'selecionado' && (!r.desc || !r.desc.trim()));

      html += '<tr>'
        + '<td class="col-check"><input type="checkbox" class="ck"></td>'
        + '<td class="name col-attr"><code>' + nameEsc + '</code></td>'
        + '<td class="col-desc"><div class="descwrap"><textarea class="ta-desc" data-name="' + nameEsc + '"'
        + ' placeholder="Explique o que o atributo faz">' + descEsc
        + '</textarea><div class="hint-red" style="display:' + (needs ? 'block' : 'none') + ';">Preenchimento Necessário</div></div></td>'
        + '<td class="col-valor"><div class="descwrap"><textarea class="ta-valor" data-name="' + nameEsc + '"'
        + ' placeholder="ex.: =parent!a_dm ou =1+1"></textarea>'
        + '<div class="hint-red" style="display:none;">Preenchimento Necessário</div></div></td>'
        + '</tr>';
    }
    body.innerHTML = html;

    wireAutoGrow(body);
    applyFilter(); // aplica filtro atual (se houver texto)
  }

  // ---------- Filtro e seleção ----------
  window.applyFilter = function(){
    var body = TBody || getEl('tbody');
    if (!body) return;
    var q = (QEl && QEl.value) ? QEl.value.trim() : '';
    var re = null;
    if (q) {
      try{ re = new RegExp(q, 'i'); }catch(e){ re = null; }
    }
    var trs = body.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) {
      var tr = trs[i];
      if (!re) { tr.style.display = ''; continue; }
      var name = (tr.querySelector('.name') || {}).textContent || '';
      tr.style.display = re.test(name) ? '' : 'none';
    }
  };

  window.toggleAll = function(src){
    var body = TBody || getEl('tbody');
    if (!body) return;
    var on = !!(src && src.checked);
    var trs = body.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) {
      var tr = trs[i];
      if (tr.style.display === 'none') continue; // só os visíveis
      var ck = tr.querySelector('.ck');
      if (ck) ck.checked = on;
    }
  };

  // ---------- Coletas ----------
  function gatherVisibleRows(includeUnchecked) {
    includeUnchecked = !!includeUnchecked;
    var body = TBody || getEl('tbody');
    if (!body) return [];
    var out = [];
    var trs = body.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) {
      var tr = trs[i];
      if (tr.style.display === 'none') continue;

      var ck = tr.querySelector('.ck');
      if (!includeUnchecked && ck && !ck.checked) continue;

      var tas = tr.querySelectorAll('textarea[data-name]');
      var taDesc  = tas[0];
      var name    = taDesc ? taDesc.getAttribute('data-name') : '';
      var desc    = taDesc ? taDesc.value : '';

      out.push({ name: name, desc: desc, version: '', author: '', updated_at: '' });
    }
    return out;
  }

  function gatherCheckedNames() {
    return gatherVisibleRows(false).map(function (r) { return r.name; });
  }

  function gatherCheckedValuesMap() {
    var body = TBody || getEl('tbody');
    var map = {};
    if (!body) return map;
    var trs = body.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) {
      var tr = trs[i];
      if (tr.style.display === 'none') continue;
      var ck = tr.querySelector('.ck');
      if (!ck || !ck.checked) continue;

      var tas = tr.querySelectorAll('textarea[data-name]');
      if (!tas.length) continue;
      var taName = tas[0];
      var taVal  = tas[1];
      var name   = taName ? taName.getAttribute('data-name') : '';
      if (!name) continue;

      var raw = taVal ? (taVal.value || '') : '';
      var normalized = normalizeValueForDC(raw);
      if (normalized && normalized.charAt(0) === '=') continue;
      map[name] = normalized;
    }
    return map;
  }

  function gatherCheckedFormulasMap() {
    var body = TBody || getEl('tbody');
    var map = {};
    if (!body) return map;
    var trs = body.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) {
      var tr = trs[i];
      if (tr.style.display === 'none') continue;
      var ck = tr.querySelector('.ck');
      if (!ck || !ck.checked) continue;

      var tas = tr.querySelectorAll('textarea[data-name]');
      if (!tas.length) continue;
      var taDesc = tas[0];
      var taVal  = tas[1];
      var name   = taDesc ? taDesc.getAttribute('data-name') : '';
      if (!name) continue;

      var v = taVal ? (taVal.value || '').trim() : '';
      if (v && v.charAt(0) === '=') map[name] = v;
    }
    return map;
  }

  // ---------- Ações ----------
  window.exportCSV = function () {
    var payload = JSON.stringify(gatherVisibleRows(true));
    if (window.sketchup && window.sketchup.exportCSV) window.sketchup.exportCSV(payload);
    else alert('Bridge SketchUp não disponível.');
  };

  window.refreshServer = function () {
    if (window.sketchup && window.sketchup.refreshFromServer) window.sketchup.refreshFromServer('go');
  };

  window.saveServer = function () {
    var rows = gatherVisibleRows(false);
    if (!rows.length) { alert('Selecione ao menos um atributo.'); return; }

    var empty = [], filled = [];
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i].desc || rows[i].desc.trim() === '') empty.push(rows[i]);
      else filled.push(rows[i]);
    }

    var send = [];
    if (empty.length) {
      var ok = window.confirm('Salvar sem descrição para ' + empty.length + ' atributo(s)?');
      if (!ok) { if (!filled.length) return; }
      else {
        empty.forEach(function (r) { r.allow_empty = true; r.desc = ''; });
        send = send.concat(empty);
      }
    }
    send = send.concat(filled);
    if (!send.length) return;

    if (window.sketchup && window.sketchup.saveToServer) {
      window.sketchup.saveToServer(JSON.stringify(send));
    } else {
      alert('Bridge SketchUp não disponível.');
    }
  };

  function removeFromServer() {
    var names = gatherCheckedNames();
    if (!names.length) { alert('Selecione ao menos um atributo.'); return; }
    if (!confirm('Remover do servidor ' + names.length + ' atributo(s)?')) return;

    var entries = [];
    var toRemoveUI = new Set();
    names.forEach(function(n){
      entries.push({ name: n, remove: true });
      toRemoveUI.add(n);
      if (n === 'Component.Name') { entries.push({ name: 'Component_Name', remove: true }); toRemoveUI.add('Component_Name'); }
      if (n === 'Component_Name') { entries.push({ name: 'Component.Name', remove: true }); toRemoveUI.add('Component.Name'); }
    });

    window.onServerRemoved(Array.from(toRemoveUI)); // some já da lista

    if (window.sketchup && window.sketchup.saveToServer) {
      window.sketchup.saveToServer(JSON.stringify(entries));
    } else {
      alert('Bridge SketchUp não disponível.');
    }
  }
  window.removeFromServer = removeFromServer;

  function doApplyFromList() {
    var names = gatherCheckedNames();
    if (!names.length) { alert('Selecione ao menos um atributo.'); return; }

    var payload = {
      names: names,
      scope: 'selected',
      values: gatherCheckedValuesMap(),
      formulas: gatherCheckedFormulasMap(),
      only_selected: true
    };

    if (window.sketchup && window.sketchup.applyAttributes) {
      window.sketchup.applyAttributes(JSON.stringify(payload));
    } else {
      alert('Bridge SketchUp não disponível.');
    }
  }

  function doApplyAll() {
    var names = gatherCheckedNames();
    if (!names.length) { alert('Selecione ao menos um atributo.'); return; }

    var payload = {
      names: names,
      scope: 'all',
      values: gatherCheckedValuesMap(),
      formulas: gatherCheckedFormulasMap(),
      all_components: true
    };

    if (window.sketchup && window.sketchup.applyAttributes) {
      window.sketchup.applyAttributes(JSON.stringify(payload));
    } else {
      alert('Bridge SketchUp não disponível.');
    }
  }

  function doRemoveFromList() {
    var names = gatherCheckedNames();
    if (!names.length) { alert('Selecione ao menos um atributo.'); return; }

    var payload = { names: names, scope: 'selected', remove: true, only_selected: true };
    if (window.sketchup && window.sketchup.applyAttributes) {
      window.sketchup.applyAttributes(JSON.stringify(payload));
    } else {
      alert('Bridge SketchUp não disponível.');
    }
  }

  function doRemoveAll() {
    var names = gatherCheckedNames();
    if (!names.length) { alert('Selecione ao menos um atributo.'); return; }
    var payload = { names: names, scope: 'all', remove: true, all_components: true };
    if (window.sketchup && window.sketchup.applyAttributes) {
      window.sketchup.applyAttributes(JSON.stringify(payload));
    } else {
      alert('Bridge SketchUp não disponível.');
    }
  }

  // ---------- Recebimento Ruby ----------
  window.__initData = function (payload) {
    DATA.cadastrados = (payload && payload.cadastrados) || [];
    DATA.selecionado = (payload && payload.selecionado) || [];
    DATA.novos       = (payload && payload.novos) || [];
    window.setTab('cadastrados');
    render();
    updateListTop();
  };

  window.replaceCadastradosFull = function (list) {
    DATA.cadastrados = Array.isArray(list) ? list : [];
    if (TAB === 'cadastrados') render();
    updateListTop();
  };

  window.replaceSelecionado = function (rows) {
    DATA.selecionado = Array.isArray(rows) ? rows : [];
    if (TAB === 'selecionado') render();
    updateListTop();
  };

  window.applyServerDescriptions = function (map) {
    var body = TBody || getEl('tbody');
    if (!body) return;
    var tAreas = body.querySelectorAll('textarea[data-name]');
    for (var i = 0; i < tAreas.length; i++) {
      var t = tAreas[i];
      var key = t.getAttribute('data-name');
      if (!t.value) {
        var v = map ? map[key] : undefined;
        if (typeof v === 'string' && v.length) {
          t.value = v;
          t.classList.remove('needs-fill');
          var hint = t.parentElement.querySelector('.hint-red'); if (hint) hint.style.display = 'none';
          autoGrowTextarea(t);
        } else {
          t.classList.add('needs-fill');
          var hint2 = t.parentElement.querySelector('.hint-red'); if (hint2) hint2.style.display = 'block';
          if (!t.placeholder) t.placeholder = 'Preenchimento Necessário';
        }
      } else {
        t.classList.remove('needs-fill');
        var hint3 = t.parentElement.querySelector('.hint-red'); if (hint3) hint3.style.display = 'none';
      }
    }
  };

  // ---------- Boot ----------
  document.addEventListener('DOMContentLoaded', function () {
    TBody       = getEl('tbody');
    Grid        = getEl('grid');
    NovosForm   = getEl('novosForm');
    BarEl       = document.querySelector('.bar');
    ApplyEl     = document.querySelector('.apply');
    QEl         = getEl('q');
    ListWrap    = getEl('listWrap');
    originalQParent = QEl ? QEl.parentElement : null;

    if (window.sketchup && window.sketchup.ready) { window.sketchup.ready('go'); }

    updateListTop();
    window.addEventListener('resize', updateListTop);
  });

  // Remoção vinda do Ruby (e otimista local)
  window.onServerRemoved = function(names){
    if (!Array.isArray(names) || !names.length) return;
    var all = new Set(names);
    names.forEach(function(n){
      if (n === 'Component.Name') all.add('Component_Name');
      if (n === 'Component_Name') all.add('Component.Name');
    });
    var toRemove = Array.from(all);

    if (Array.isArray(DATA.cadastrados)) {
      DATA.cadastrados = DATA.cadastrados.filter(function(r){ return toRemove.indexOf(r.name) === -1; });
    }
    if (Array.isArray(DATA.selecionado)) {
      DATA.selecionado = DATA.selecionado.filter(function(r){ return toRemove.indexOf(r.name) === -1; });
    }
    if (typeof render === 'function') render();
  };

})();

// ---------- NOVOS: Inserir atributo ----------
window.doApplyNew = function () {
  var name = (document.getElementById('newName').value || '').trim();
  var desc = (document.getElementById('newDesc').value || '').trim();
  var content = (document.getElementById('newContent').value || '').trim();

  if (!name) { alert('Informe o nome do atributo.'); return; }

  // Mapas para a mesma API de inserção usada na lista
  var values = {}, formulas = {};
  if (content.startsWith('=')) formulas[name] = content;
  else                          values[name]  = content;

  var payload = {
    names: [name],
    values: values,
    formulas: formulas
  };

  // Escopo conforme checkboxes (todos opcionais/seguros)
  var elAll    = document.getElementById('chkAllComponents');
  var elLayer  = document.getElementById('chkLayerSelected'); // pode não existir
  var all      = !!(elAll && elAll.checked);
  var inLayer  = !!(elLayer && elLayer.checked);

  if (all) {
    payload.all_components = true;     // todos os componentes (todas camadas)
    payload.scope = 'all';
  } else if (inLayer) {
    payload.in_selected_layer = true;  // somente componentes na(s) camada(s) selecionada(s)
    payload.scope = 'layer';
  } else {
    payload.only_selected = true;      // apenas os componentes realmente selecionados
    payload.scope = 'selected';
  }

  if (window.sketchup && window.sketchup.applyAttributes) {
    window.sketchup.applyAttributes(JSON.stringify(payload));
  } else {
    alert('Bridge SketchUp não disponível.');
  }

  // Salvar no servidor e refletir em "Cadastrados"
  var elSave = document.getElementById('chkSaveServer');
  if (elSave && elSave.checked) {
    var entry = { name: name, desc: desc || '', allow_empty: !desc };
    if (window.sketchup && window.sketchup.saveToServer) {
      window.sketchup.saveToServer(JSON.stringify([entry]));
    }
  }
};
