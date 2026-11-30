/* Nexus · 使用帮助内容数据
 *
 * 内容逐字来自旧版 Python 前端（src/dax_cli/gui/index.html page-help 区块），
 * 迁移时保留原文，不做改写。
 *
 * 每个可过滤元素都带 `text` 字段——它就是旧版的 `data-help-text`（搜索关键词堆）。
 * **不要删**：删了搜索命中率会明显下降。
 *
 * 结构约定：
 *   - steps：[{ title, body, text }]
 *   - tasks：[{ icon, title, body, page, text }]
 *   - keyGroups：[{ title, icon, text, rows: [{ desc, keys: [], text }] }]
 *   - mapRows：[{ icon, name, desc, page, text }]
 *   - faqs：[{ q, a, text }]
 */
(function (global) {
  'use strict';

  var CONTENT = {
    hero: {
      title: '使用帮助',
      subtitle: '快捷键速查、常用任务与各模块说明；输入关键词可过滤整页内容。',
      stats: [
        { value: '9', label: '个功能模块' },
        { value: '19', label: '组快捷键' },
        { value: '508', label: 'DAX 函数' },
        { value: '15', label: '个 AI 工具' },
      ],
    },

    searchPlaceholder: '搜索：快捷键、度量值、函数库、夜间模式、token、安装…',

    nav: [
      { key: 'help-start', label: '快速上手' },
      { key: 'help-tasks', label: '常用任务' },
      { key: 'help-keys', label: '快捷键' },
      { key: 'help-map', label: '功能地图' },
      { key: 'help-faq', label: '常见问题' },
    ],

    sections: {
      start: { title: '四步开始', hint: '第一次使用按这个顺序走一遍即可' },
      tasks: { title: '常用任务', hint: '点击卡片直接前往对应页面' },
      keys: { title: '快捷键速查', hint: '多数快捷键仅在对应页面 / 面板获得焦点时生效' },
      map: { title: '功能地图', hint: '每个模块一句话说明' },
      faq: { title: '常见问题', hint: '点击展开答案' },
    },

    steps: [
      {
        title: '连接一个模型',
        body: '打开 Power BI Desktop 并载入 pbix，Nexus 会自动连上本地模型；也可以直接打开一个 PBIP 目录离线编辑。',
        text: '连接 模型 Power BI Desktop dax.do 端口 PBIP 目录 打开',
      },
      {
        title: '找到对象',
        body: '在「模型视图」页的树里浏览表和度量值，支持搜索与右键操作；右侧属性面板显示 DAX、格式与依赖。',
        text: '选择 表 度量值 模型树 浏览 搜索',
      },
      {
        title: '写 DAX 或让 AI 写',
        body: '用 DAX 编辑器写度量值（带函数补全与格式化），或在「智能对话」里描述需求，让 AI 直接改模型。',
        text: '编写 DAX 度量值 编辑器 补全 格式化 AI 对话',
      },
      {
        title: '验证并保存',
        body: '执行查询确认结果正确，再保存；AI 的每次写操作也会先给出预览、经你确认后才落盘。',
        text: '验证 执行 execute_dax 保存 结果',
      },
    ],

    tasks: [
      {
        icon: '＋',
        title: '新增一个度量值',
        body: '模型视图按 Alt+1，或右键表 →「新增度量值」。',
        page: 'model',
        text: '新建 度量值 新增 Alt+1 模型视图',
      },
      {
        icon: '◫',
        title: '把度量值存成函数',
        body: '选中度量值 → 属性面板「封装为库函数」，引用会自动变成参数。',
        page: 'model',
        text: '封装 本地库 函数 度量值 复用',
      },
      {
        icon: '◈',
        title: '安装函数库',
        body: '函数市场里挑包 → 安装；也可导入导出的 .daxlib 包。',
        page: 'lib',
        text: '函数库 安装 本地库 在线库 daxlib 导入 导出',
      },
      {
        icon: '✦',
        title: '让 AI 改模型',
        body: '在对话里说明需求，用 @ 引用表、度量值或函数库函数。',
        page: 'chat',
        text: 'AI 对话 @ 引用 函数 提问 修改模型',
      },
      {
        icon: '◐',
        title: '切换夜间模式',
        body: '侧栏底部主题按钮循环切换，或在设置 →「外观循环」里选自动 / 白天 / 夜间。',
        page: 'settings',
        text: '夜间 深色 主题 自动 跟随系统 外观',
      },
      {
        icon: '◎',
        title: '查看 token 与压缩',
        body: '对话页顶部显示上下文占用；接近上限会自动压缩，阈值可在设置里调。',
        page: 'settings',
        text: 'token 上下文 压缩 用量 费用 统计',
      },
    ],

    keyGroups: [
      {
        title: '模型视图与度量值树',
        icon: '▦',
        text: '模型视图 度量值树 快捷键 Alt+1 Ctrl+S 删除 复制 重命名',
        rows: [
          { desc: '新增度量值（打开内联表单）', keys: ['Alt', '1'], text: '新增度量值 Alt 1' },
          { desc: '保存当前正在编辑的度量值', keys: ['Ctrl', 'S'], text: '保存正在编辑的度量值 Ctrl S' },
          { desc: '删除选中的表 / 度量值', keys: ['Delete'], text: '删除选中对象 Delete' },
          { desc: '复制选中对象', keys: ['Ctrl', 'C'], text: '复制选中对象 Ctrl C' },
          { desc: '重命名', keys: ['F2'], text: '重命名 F2' },
          { desc: '展开 / 折叠树节点', keys: ['←', '→'], text: '展开 折叠 树节点 方向键' },
        ],
      },
      {
        title: 'DAX 编辑器',
        icon: 'ƒ',
        text: 'DAX 编辑器 快捷键 补全 格式化 注释',
        rows: [
          { desc: '触发函数补全', keys: ['Ctrl', 'Space'], text: '触发 函数补全 Ctrl Space' },
          { desc: '选择补全项 / 确认', keys: ['↑', '↓', 'Enter'], text: '选择补全项 上 下 Enter Tab' },
          { desc: '关闭补全面板', keys: ['Esc'], text: '关闭补全 Esc' },
          { desc: '格式化 DAX', keys: ['Ctrl', 'Shift', 'F'], text: '格式化 DAX 代码 Ctrl Shift F' },
        ],
      },
      {
        title: '查询生成器',
        icon: '⌘',
        text: '查询生成器 快捷键 执行 Ctrl Enter',
        rows: [
          { desc: '执行查询', keys: ['Ctrl', 'Enter'], text: '执行查询 Ctrl Enter' },
          { desc: '换行', keys: ['Shift', 'Enter'], text: '换行 Enter Shift Enter' },
        ],
      },
      {
        title: '智能对话',
        icon: '✎',
        text: '智能对话 快捷键 发送 Enter @ 引用 / 命令',
        rows: [
          { desc: '发送消息', keys: ['Enter'], text: '发送消息 Enter' },
          { desc: '换行', keys: ['Shift', 'Enter'], text: '换行 Shift Enter' },
          { desc: '引用表 / 度量值 / 函数', keys: ['@'], text: '@ 引用 表 度量值 函数' },
          { desc: '命令面板（如 /compact）', keys: ['/'], text: '斜杠 命令 /compact /clear' },
        ],
      },
      {
        title: '通用',
        icon: '⚙',
        text: '通用 快捷键 搜索 Esc 帮助 F1',
        rows: [
          { desc: '聚焦本页搜索框', keys: ['/'], text: '聚焦搜索 / F1' },
          { desc: '关闭弹层 / 取消编辑', keys: ['Esc'], text: '关闭弹层 Esc' },
          { desc: '刷新当前列表', keys: ['F5'], text: '刷新 当前列表 F5' },
        ],
      },
    ],

    mapRows: [
      { icon: '▦', name: '模型视图', desc: '浏览表 / 度量值树与关系血缘，编辑 DAX、格式与显示文件夹。', page: 'model', text: '模型视图 血缘 表 度量值 属性 DAX' },
      { icon: '▤', name: '案例看板', desc: '按场景浏览指标看板与可复用的做法示例，快速找到参考实现。', page: 'dashboard', text: '案例看板 dashboard 卡片 指标 案例' },
      { icon: '◈', name: '函数市场', desc: '在线库 / 本地库切换、搜索包名与函数名、安装与导入导出 .daxlib。', page: 'lib', text: '函数市场 本地库 在线库 安装 daxlib 导入 导出' },
      { icon: 'ƒ', name: 'DAX 函数', desc: '函数参考与示例，支持按名称 / 分类检索，可直接复制到编辑器。', page: 'daxref', text: 'DAX 函数 参考 示例 文档 搜索 中文' },
      { icon: '✦', name: '智能对话', desc: '用自然语言改模型；@ 引用对象与函数库、工具调用需审批、自动压缩上下文。', page: 'chat', text: '智能对话 AI 修改模型 工具 审批 上下文 token' },
      { icon: '▣', name: '精选文章', desc: '版本更新与专题文章，未读会有标记，读完自动记录。', page: 'remote', text: '精选文章 更新 教程 阅读 已读' },
      { icon: 'ⓘ', name: '关于 Nexus', desc: '版本信息、更新检查与致谢名单。', page: 'about', text: '关于 版本 更新 检查' },
      { icon: '⚙', name: '系统设置', desc: '外观主题、网络与超时、对话上下文、模型与 API、环境自检。', page: 'settings', text: '系统设置 主题 超时 重试 上下文 模型 自检' },
    ],

    faqs: [
      {
        q: '连不上模型 / 读不到表怎么办？',
        a: '先在 Power BI Desktop 里打开目标 pbix（本地模型由本地端口提供，需要 Desktop 正在运行）；如果是 PBIP 项目，直接在设置里指定项目目录即可离线编辑。仍失败时点右上角自检，或连接失败时弹出的详情窗看具体哪一项不合格。',
        text: '连不上 模型 连接 失败 Power BI Desktop 打开 pbix 端口',
      },
      {
        q: '夜间模式在哪里切换？',
        a: '侧栏底部的主题按钮点一下循环切换（自动 → 白天 → 夜间），也可以从右上角的外观按钮切换。「自动」跟随 Windows 的深色 / 浅色设置。',
        text: '夜间 深色 主题 自动 跟随系统 白天',
      },
      {
        q: '怎么把我的度量值存成可复用的函数？',
        a: '在模型视图选中一个度量值，属性面板里点「封装为库函数」：它会自动把度量值引用和列引用提成参数，生成带文档注释的函数，存进你选择的本地库包。之后在函数市场 → 本地库可以继续编辑、导出或删除。',
        text: '函数库 本地库 新增 修改 删除 封装 度量值',
      },
      {
        q: '对话里怎么引用函数库里的函数？',
        a: '在输入框敲 @ 会弹出候选，输入关键词搜函数名（也可以用 f: 只看函数），回车插入。标着「未安装」的函数，可以让 AI 直接安装到当前模型。',
        text: '@ 引用 函数库 函数 未安装 安装 对话',
      },
      {
        q: 'token 用量怎么看？什么时候会自动压缩？',
        a: '对话页顶部有条用量条，显示当前上下文占用与阈值刻度。用量达到「模型窗口 × 阈值比例」（默认 80%）时会自动压缩：保留对话开头与最近若干轮、把中间过程折叠成摘要，并把你历史上的原话单独留存。阈值和窗口都能在设置里改。',
        text: 'token 用量 费用 上下文 压缩 阈值 窗口',
      },
      {
        q: '对话失败了，怎么重试不丢内容？',
        a: '失败时会生成一张错误卡片，里面带上原因和一个「重试」按钮，你刚才输入的文字与附件会自动回到输入框。直接点重试即可；如果连续失败，先看错误码（网络 / 超时 / 额度 / 模型不存在）再对症处理。',
        text: '错误 失败 重试 红色卡片 草稿 保留',
      },
      {
        q: '安装包和便携版有什么区别？升级会丢授权吗？',
        a: '安装包会写入「程序」目录并创建开始菜单项，适合日常使用；便携版解压即用，适合放 U 盘或受限环境。升级不会覆盖你的配置与授权数据（都在用户目录下），可以直接覆盖安装。',
        text: '安装包 便携版 portable 升级 授权 license 保留',
      },
      {
        q: '遇到异常，怎么快速定位？',
        a: '连接失败时会弹出可复制的错误详情窗，里面有错误原文、运行环境、修复建议和最近日志，点「复制全部」就能整段发给支持。也可以点「打开日志」直接看日志文件。',
        text: '日志 排错 自检 反馈 崩溃',
      },
    ],

    footer: 'Nexus 使用帮助 · 内容随版本更新',
    footerHint: '按 / 可随时回到搜索框',
    empty: '没有找到相关内容，换个关键词试试（例如「函数库」「token」「夜间」）。',
  };

  /* ------------------------------ 纯逻辑 ------------------------------ */

  /** 全部快捷键行数（Hero 统计用，避免手写数字与实际不符）。 */
  function countKeyRows(content) {
    var c = content || CONTENT;
    return (c.keyGroups || []).reduce(function (n, g) {
      return n + ((g.rows && g.rows.length) || 0);
    }, 0);
  }

  /**
   * 计算某元素是否命中关键词。
   * 与旧版一致：用「关键词堆 + 可见文字」做小写子串匹配；空查询一律命中。
   */
  function matches(text, haystack, query) {
    var q = String(query == null ? '' : query).trim().toLowerCase();
    if (!q) return true;
    var blob = (String(text == null ? '' : text) + ' ' + String(haystack == null ? '' : haystack)).toLowerCase();
    return blob.indexOf(q) !== -1;
  }

  /**
   * 过滤整页内容，返回每类命中的索引集合 + 是否全空。
   * 纯函数：不碰 DOM，供渲染层与测试共用。
   */
  function filterContent(content, query) {
    var c = content || CONTENT;
    var q = String(query == null ? '' : query);
    var steps = [];
    (c.steps || []).forEach(function (s, i) {
      if (matches(s.text, s.title + ' ' + s.body, q)) steps.push(i);
    });
    var tasks = [];
    (c.tasks || []).forEach(function (x, i) {
      if (matches(x.text, x.title + ' ' + x.body, q)) tasks.push(i);
    });
    var keyRows = {}; // groupIndex -> [rowIndex]
    var keyGroupsVisible = [];
    (c.keyGroups || []).forEach(function (g, gi) {
      var hitRows = [];
      (g.rows || []).forEach(function (r, ri) {
        if (matches(r.text, r.desc + ' ' + r.keys.join(' '), q)) hitRows.push(ri);
      });
      // 卡片标题本身命中时整组可见（所有行都显示），否则只看命中行
      if (matches(g.text, g.title, q)) {
        hitRows = (g.rows || []).map(function (_, ri) { return ri; });
      }
      keyRows[gi] = hitRows;
      if (hitRows.length) keyGroupsVisible.push(gi);
    });
    var mapRows = [];
    (c.mapRows || []).forEach(function (m, i) {
      if (matches(m.text, m.name + ' ' + m.desc, q)) mapRows.push(i);
    });
    var faqs = [];
    (c.faqs || []).forEach(function (f, i) {
      if (matches(f.text, f.q + ' ' + f.a, q)) faqs.push(i);
    });

    var total = steps.length + tasks.length + keyGroupsVisible.length + mapRows.length + faqs.length;
    return {
      query: q,
      steps: steps,
      tasks: tasks,
      keyRows: keyRows,
      keyGroups: keyGroupsVisible,
      mapRows: mapRows,
      faqs: faqs,
      total: total,
      empty: !!q.trim() && total === 0,
      // 有查询时用于控制 section 显隐
      activeSections: {
        start: steps.length > 0,
        tasks: tasks.length > 0,
        keys: keyGroupsVisible.length > 0,
        map: mapRows.length > 0,
        faq: faqs.length > 0,
      },
    };
  }

  global.NexusHelpContent = CONTENT;
  global.NexusHelpLogic = {
    content: CONTENT,
    countKeyRows: countKeyRows,
    matches: matches,
    filterContent: filterContent,
  };
})(typeof window !== 'undefined' ? window : globalThis);
