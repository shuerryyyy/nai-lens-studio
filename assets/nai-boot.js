'use strict';

/* Start only after every classic-script module and UI adapter has been loaded. */

function showUpdateTutorial() {
  const key = 'nai_studio_update_notice_v2_32_12';
  if (localStorage.getItem(key)) return;

  const dialog = document.createElement('dialog');
  dialog.id = 'updateTutorial';
  dialog.className = 'dialog';
  dialog.setAttribute('aria-labelledby', 'updateTutorialTitle');
  dialog.innerHTML = '<div class="dialog-inner">'
    + '<div class="dialog-head"><h2 id="updateTutorialTitle" tabindex="-1">是否进入新功能教程</h2></div>'
    + '<div id="updateTutorialContent" hidden></div>'
    + '<div class="dialog-actions"><button type="button" class="secondary" id="updateTutorialBack">否</button>'
    + '<button type="button" class="primary" id="updateTutorialNext">是</button></div></div>';
  document.body.append(dialog);

  const steps = [
    {
      title: '在画面里标记人物',
      content: '<p>在创作台的画面描述框里，选中要替换的文字，再点框左下角的'
        + icon('user') + '标记人物。选「男生」「女生」或填写自定义身份，然后点「确定」。</p>'
        + '<div class="tutorial-example">雪夜街头，<span class="tutorial-marker">＋ 女生</span>，站在路灯下。</div>'
        + '<p>也可以把光标放在合适的位置，直接插入标记。</p>'
    },
    {
      title: '选人、交换和预览',
      content: '<p>点正文里的彩色标签，为这个位置选人。两处都标成「女生」，也可以分别选两个人。</p>'
        + '<div class="tutorial-example">左边 <span class="tutorial-marker">女生 · 小雨</span><br>右边 <span class="tutorial-marker">女生 · 小雪</span></div>'
        + '<p>要对调两人的位置，点框左下角的' + icon('swap') + '交换人物。点'
        + icon('scan-line') + '查看完整提示词。</p>'
    },
    {
      title: '下次导入时保留标记',
      content: '<p>如果希望下次使用这条画面词时还能看到新增标记，可以在「外观与格式」里勾选「自动同步人物标记到散词库」。</p>'
        + '<p>同步只更新对应散词里的标记。人设和其他临时修改留在创作台。</p>'
        + '<p class="tutorial-note">新功能没怎么测，如有任何反馈或bug请私信至dc@ifyouloveforever</p>'
    }
  ];
  let step = -1;
  const title = $('updateTutorialTitle');
  const content = $('updateTutorialContent');
  const back = $('updateTutorialBack');
  const next = $('updateTutorialNext');

  function showStep() {
    title.textContent = steps[step].title;
    content.hidden = false;
    content.innerHTML = '<div class="tutorial-progress" aria-label="教程进度">' + (step + 1) + ' / ' + steps.length + '</div>'
      + steps[step].content;
    back.textContent = step === 0 ? '退出' : '上一步';
    next.textContent = step === steps.length - 1 ? '完成' : '下一步';
    dialog.scrollTop = 0;
    title.focus({ preventScroll: true });
  }
  back.onclick = () => {
    if (step <= 0) dialog.close();
    else { step--; showStep(); }
  };
  next.onclick = () => {
    if (step === steps.length - 1) dialog.close();
    else { step++; showStep(); }
  };
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
  StudioStorage.savePreference(key, '1');
}

(async () => {
  try {
    applyTheme(document.documentElement.dataset.theme || 'studio');
    NaiAdapters.init({ onChange: Workbench.saveSettings, getPresets: Settings.apiPresets });
    Settings.renderApiPresets();
    Workbench.loadSettings();
    Words.updateWordForm();
    switchView('create');
    Words.renderWords();
    Characters.renderCharacters();
    document.documentElement.dataset.stage = 'opening-db';
    await StudioStorage.openDB();
    await Vibes.initVibes();
    await Folders.initWorkbenchFeatures();
    document.documentElement.dataset.stage = 'migrating';
    await Library.migrateLegacyData();
    document.documentElement.dataset.stage = 'refreshing';
    await Library.refreshData();
    StudioStorage.updateStorageStatus();
    if (document.documentElement.dataset.scriptFailure) {
      document.documentElement.dataset.stage = 'degraded';
      return;
    }
    document.documentElement.dataset.stage = 'ready';
    try { showUpdateTutorial(); } catch { /* The update notice is optional at startup. */ }
  } catch (error) {
    $('dbState').textContent = '本地档案不可用';
    Generation.setStatus('无法打开本地档案', 'err', error.message);
  }
})();
