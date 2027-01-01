# 镜头台验收与数据兼容

## 数据变动与验证

boot → Library.refreshData 一次渲染；恢复删除重复预刷新。配方编辑、置顶、收藏通过 recipesOnly 仅重读配方并更新依赖视图，合成测试观测图片游标 1 → 0。StudioStorage.exclusive 用 Web Locks 串行恢复与启动迁移，无锁环境依靠唯一日志键和写前比对。collections 的临时数组键 ['nai.restore',1] 与字符串文件夹隔离，保存两库写前与预期值，不导出。启动时只补偿未提交且未冲突的写入，冲突保留日志并阻止正常启动。IDB 四库提交时同事务移除日志。无需升库。未知较高备份版本拒绝。诊断入口只读。

六类记录增加可选 deletedAt 毫秒，缺省正常。StudioStorage.changeTrash 按原 ID 操作，不分离图片和外键。恢复按现有 ID，重名及父级缺失提示。永久删除只操作勾选的记录，每次两次确认，可能留下历史引用。原清除全部数据仍是独立危险操作。完整备份默认含回收站，旧版会显示已删除项，勿用旧版写入。范围与自选只导出活动项。六类合成资料经删除、重开、导出、独立配置导入、逐类恢复及原图字节核对通过。

潜在风险单列：设备配额、旧窗口竞争、超大单项、真实键盘与安装行为尚不能由源码确认。禁止通过清库测试或修复。

## 实现与使用边界

- 新增的 nai-trash.js 在 boot 前加载。删除与恢复走 StudioStorage，界面只读活动项。配方和文件夹移入回收站后，原图继续可见。Vibe 组合保留引用，永久移除仍有组合引用的素材会受阻。可按类型全选清空。没有定时清理，接近配额时要先备份。人物和散词仍受 localStorage 容量限制。
- Characters 管 forms 与 outfits，缺省空数组。各方案有 id、name、text，服装可带 formId。未指定形态时人物正文和旧字段拼接保持原样。SceneRoles 逐行记录 formId、outfitId、人物 id、text 和绑定，失效时显示提示并保留文本。保存配方可选携带 characterRows 和 roleBindings。原 Workbench 当前表单存储保留。
- Words 沿用 v2.32.13 的普通搜索，完整显示结果。多选可以批量改分类、加减标签或复制正文。
- Backup.readVolume 以 512 KiB 块读 UTF-8，将图片转成 Blob 后解析其余 JSON。导出分离原图与元数据，下载各卷前对范围重新比对。仍为 v9，原约 300 MiB 分卷策略不变，新增可选 backupSet.counts。每份独立校验和恢复，顺序不限，页面记录当前会话未导入卷号，关闭页面后不保留进度。旧 JSON、旧分卷、旧字段别名及独立词条数组可读。含 contentHash 的原图按可用的同类算法核对。没有全卷签名，核对数量不能发现所有文本错误。
- SW 保持完整性预缓存和浏览器原生等待策略，新增窗口数量查询，不接收提示词。pwa.js 在准备更新时检查任务、其他窗口、日志和当前输入保存结果。稍后只收起提醒。全部窗口关闭后按浏览器生命周期切换，不主动刷新其他页面。

## 重跑命令

在仓库根目录使用 Python 3.12、Node.js 22 或 24。测试自带临时配置、合成资料和网络拦截。已有兼容 Chromium 时可用 CHROMIUM_PATH 指向浏览器程序。CI 只读，分支保护需维护者在远端启用 Studio checks 的 studio 检查。

```sh
python -m pip install playwright==1.66.1
python -m playwright install chromium
python tools/check-release.py
python tools/test-studio.py
python tools/test-pwa.py
python tools/stress-backup.py 10 100 300 500
```

变更运行资源后先执行 python tools/pwa-shell.py，再执行 python tools/check-release.py --write 并审查差异。普通 CI 跑 10 MiB，正式发布前另跑四档。静态检查覆盖脚本语法、页面版本、变更记录、预缓存及 SHA256SUMS。受控失效测试使用临时损坏页面和错误图片哈希。

## 回退与数据保护

切换代码版本前请先关闭所有镜头台窗口，保留原有浏览器资料和升级前的备份。要查看上一版，可在独立浏览器配置中打开 v2.32.13 的单文件版，使用升级前的备份恢复。Git 只还原程序文件。旧版无法识别回收站标记，也无法编辑形态和服装，请避免用旧版直接写入新版档案。

## 实测范围

合成测试覆盖归档、下载、独立配置导入、分卷读取、人物快照、回收站、选词、参数映射和离线更新。生图响应由本地模拟。浏览器自动化仅模拟手机尺寸和触摸操作，真机的内存上限、输入法、系统后台行为及真实服务返回仍需另行验证。
