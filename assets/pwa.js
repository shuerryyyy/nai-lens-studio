(() => {
  'use strict';
  if (!['http:', 'https:'].includes(location.protocol)) return;

  const help = document.getElementById('pwaHelp');
  const mode = matchMedia('(display-mode: standalone)');
  function showMode() {
    const standalone = mode.matches || navigator.standalone === true;
    document.documentElement.toggleAttribute('data-standalone', standalone);
    document.getElementById('pwaMode').textContent = standalone ? '当前以独立应用模式运行。' : '安装后请从桌面图标打开镜头台。';
    document.getElementById('pwaInstructions').hidden = standalone;
  }
  help.hidden = false;
  showMode();
  mode.addEventListener?.('change', showMode);
  window.addEventListener('pageshow', showMode);

  const status = document.getElementById('pwaOffline');
  if (!isSecureContext || !('serviceWorker' in navigator)) {
    status.textContent = '此环境无法准备离线文件，可继续在线使用。';
    return;
  }
  const check = document.getElementById('checkUpdate');
  const apply = document.getElementById('applyUpdate');
  const later = document.getElementById('laterUpdate');
  const phase = (state, message) => {
    status.dataset.state = state;
    status.textContent = message;
    check.disabled = ['checking','downloading','preparing'].includes(state);
    apply.hidden = !['waiting','later','blocked','prepared'].includes(state);
    later.hidden = !['waiting','blocked'].includes(state);
  };
  const busy = () => document.documentElement.dataset.stage !== 'ready' ||
    Generation.active || Generation.waitingCount || Settings.clearing ||
    BackupRestore.restoring || Backup.reading || BackupExport.busy || BackupExport.pending ||
    ImageImport.active || document.querySelector('dialog[open]:not(#themeDialog)');
  function otherWindows(worker) {
    return new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = count => { clearTimeout(timer); channel.port1.close(); resolve(count); };
      const timer = setTimeout(() => finish(null), 2000);
      channel.port1.onmessage = event => finish(event.data);
      worker.postMessage('archive-window-count', [channel.port2]);
    });
  }
  phase('downloading', '正在准备离线文件…');
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(registration => {
    let notified;
    function updateStatus() {
      if (registration.waiting && registration.active) {
        if (registration.waiting !== notified) {
          notified = registration.waiting;
          toast('新版已就绪，请在外观与格式 → 安装与数据迁移中准备更新');
        }
        phase('waiting', '新版已就绪。准备更新前，请先保存编辑中的资料。');
      } else if (registration.installing) {
        phase('downloading','正在下载并校验离线文件…');
      } else if (registration.active?.state === 'activated') {
        phase('ready','离线文件已就绪。可离线使用本地档案，生图需要联网。');
      }
    }
    function observe(worker) {
      if (!worker) return;
      updateStatus();
      worker.addEventListener('statechange', () => {
        if (worker.state === 'redundant')
          phase('failed','离线文件下载或校验失败。已安装版本不受影响，请联网重试。');
        else updateStatus();
      });
    }
    check.onclick = async () => {
      phase('checking','正在检查更新…');
      try {
        if (!navigator.onLine) throw new Error();
        await registration.update();
        updateStatus();
      } catch { phase('failed','检查失败，请联网后重试。现有离线文件不会清除。'); }
    };
    later.onclick = () => phase('later','已暂缓提示。关闭全部窗口后，浏览器会自动启用已就绪的新版。');
    apply.onclick = async () => {
      const worker = registration.waiting;
      if (!worker) return updateStatus();
      const blocked = reason => phase('blocked', reason);
      const wait = '请先完成生成、导入、备份或其他编辑，再准备更新。';
      if (busy()) return blocked(wait);
      phase('preparing','正在检查其他窗口与本地保存状态…');
      try {
        const count = await otherWindows(worker);
        if (count === null) return blocked('无法确认其他窗口状态。请逐个保存工作并关闭其他窗口后重试。');
        if (count) return blocked('仍有 ' + count + ' 个镜头台窗口。请先在各窗口完成任务并关闭，再重试。');
        if (await StudioStorage.journal() || busy()) return blocked(wait);
        if (!Workbench.saveSettings()) return blocked('当前输入未能保存，请先备份并检查存储空间。');
        phase('prepared','当前输入已保存。请关闭此窗口后重新打开，浏览器会在所有旧窗口退出后启用新版。');
      } catch { blocked('无法确认安全更新条件，请检查存储状态并稍后重试。'); }
    };
    observe(registration.installing);
    observe(registration.active);
    registration.addEventListener('updatefound', () => observe(registration.installing));
    navigator.serviceWorker.ready.then(updateStatus);
    updateStatus();
  }).catch(() => {
    phase('failed','离线文件准备失败，请联网后重新打开。');
    check.disabled = true;
  });
})();
